import { fetchMe, fetchRoomMessages, fetchRooms } from "../api/chatwork.js";
import {
  parseContextPage,
  parseExportPayload,
  parseFiltersPayload,
  parseSearchResult,
  parseStoredToken,
  parseSyncReport,
  parseSyncStates,
  parseUiRequest,
  parseWorkerResponse,
  parseWritten,
} from "../domain/parse.js";
import { failureMessage, runSync } from "../domain/sync.js";
import {
  BoundaryError,
  LAST_SYNC_KEY,
  TOKEN_KEY,
  isUnixSeconds,
  type ArchiveStore,
  type DbCommand,
  type SyncReport,
  type UiRequest,
  type UiResponse,
  type UnixSeconds,
} from "../domain/types.js";

const SYNC_ALARM = "sync";
const DB_PORT = "db";

let dbPort: chrome.runtime.Port | null = null;
let opening: Promise<chrome.runtime.Port> | null = null;
const portWait: Array<(port: chrome.runtime.Port) => void> = [];
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
let nextId = 1;
let inFlight: Promise<SyncReport> | null = null;

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== DB_PORT) return;
  dbPort = port;
  port.onMessage.addListener((message) => {
    deliver(message);
  });
  port.onDisconnect.addListener(() => {
    if (dbPort === port) dbPort = null;
    rejectPending(new Error("データベース接続が切れました。"));
  });
  const waiters = portWait.splice(0);
  for (const waiter of waiters) waiter(port);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  let request: UiRequest;
  try {
    request = parseUiRequest(message);
  } catch {
    return;
  }
  void handle(request).then((response) => {
    sendResponse(response);
  });
  return true;
});

chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: chrome.runtime.getURL("app.html") });
});

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== SYNC_ALARM) return;
  void sync();
});

function ensureAlarm(): void {
  void chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 5 });
}

function sync(): Promise<SyncReport> {
  if (inFlight) return inFlight;
  inFlight = runAndStore().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function runAndStore(): Promise<SyncReport> {
  const token = await readToken();
  const report: SyncReport =
    token === null
      ? { kind: "no_token", at: unixNow() }
      : await runSync({
          hasToken: true,
          now: unixNow,
          store: remoteStore(),
          fetchRooms: () => fetchRooms(token),
          fetchMessages: (roomId, force) => fetchRoomMessages(token, roomId, force),
        });
  await chrome.storage.local.set({ [LAST_SYNC_KEY]: report });
  return report;
}

function remoteStore(): ArchiveStore {
  return {
    async replaceRooms(rooms) {
      await command({ kind: "rooms:replace", rooms: [...rooms] });
    },
    async cursors() {
      return parseSyncStates(await command({ kind: "cursors" }));
    },
    async commit(batch) {
      return parseWritten(await command({ kind: "batch:commit", batch }));
    },
  };
}

async function handle(request: UiRequest): Promise<UiResponse> {
  try {
    switch (request.kind) {
      case "me:check":
        return checkMe();
      case "sync:run":
        return { kind: "sync", report: await sync() };
      case "sync:status":
        return { kind: "sync", report: await readReport() };
      case "search":
        return {
          kind: "search",
          result: parseSearchResult(
            await command({
              kind: "search",
              request: { query: request.query, roomId: request.roomId, accountId: request.accountId },
            }),
          ),
        };
      case "context":
        return {
          kind: "context",
          page: parseContextPage(await command({ kind: "context", roomId: request.roomId, messageId: request.messageId })),
        };
      case "filters":
        return { kind: "filters", ...parseFiltersPayload(await command({ kind: "filters" })) };
      case "export":
        return { kind: "export", base64: parseExportPayload(await command({ kind: "export" })) };
      default: {
        const unreachable: never = request;
        return unreachable;
      }
    }
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : "処理に失敗しました。" };
  }
}

async function checkMe(): Promise<UiResponse> {
  const token = await readToken();
  if (token === null) return { kind: "error", message: "APIトークンが未設定です。" };
  const result = await fetchMe(token);
  if (!result.ok) return { kind: "error", message: failureMessage(result.status) };
  return { kind: "me", accountId: result.data.accountId, name: result.data.name };
}

async function readToken(): Promise<string | null> {
  const stored = await chrome.storage.local.get(TOKEN_KEY);
  return parseStoredToken(stored[TOKEN_KEY]);
}

async function readReport(): Promise<SyncReport | null> {
  const stored = await chrome.storage.local.get(LAST_SYNC_KEY);
  const value = stored[LAST_SYNC_KEY];
  if (value === undefined) return null;
  try {
    return parseSyncReport(value);
  } catch (error) {
    if (error instanceof BoundaryError) return null;
    throw error;
  }
}

function command(dbCommand: DbCommand): Promise<unknown> {
  const id = nextId;
  nextId += 1;
  return ensurePort().then(
    (port) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("データベースの応答がタイムアウトしました。"));
        }, 60_000);
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        port.postMessage({ id, command: dbCommand });
      }),
  );
}

function deliver(message: unknown): void {
  let response: ReturnType<typeof parseWorkerResponse>;
  try {
    response = parseWorkerResponse(message);
  } catch {
    return;
  }
  const waiter = pending.get(response.id);
  if (waiter === undefined) return;
  pending.delete(response.id);
  if (response.ok) waiter.resolve(response.payload);
  else waiter.reject(new Error(response.message));
}

function ensurePort(): Promise<chrome.runtime.Port> {
  if (dbPort) return Promise.resolve(dbPort);
  if (opening) return opening;
  opening = openPort().finally(() => {
    opening = null;
  });
  return opening;
}

async function openPort(): Promise<chrome.runtime.Port> {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (contexts.length === 0) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["WORKERS"],
      justification: "SQLite WASM を専用 Worker で動かし、アーカイブを OPFS に保存する",
    });
  }
  if (dbPort) return dbPort;
  return waitForPort();
}

function waitForPort(): Promise<chrome.runtime.Port> {
  if (dbPort) return Promise.resolve(dbPort);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const index = portWait.indexOf(finish);
      if (index >= 0) portWait.splice(index, 1);
      reject(new Error("データベースの起動がタイムアウトしました。"));
    }, 10_000);
    const finish = (port: chrome.runtime.Port) => {
      clearTimeout(timer);
      resolve(port);
    };
    portWait.push(finish);
  });
}

function rejectPending(error: Error): void {
  for (const waiter of pending.values()) waiter.reject(error);
  pending.clear();
}

function unixNow(): UnixSeconds {
  const value = Math.floor(Date.now() / 1000);
  if (!isUnixSeconds(value)) throw new BoundaryError("parse", "clock");
  return value;
}
