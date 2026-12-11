import { normalize } from "./normalize.js";
import type {
  ArchiveStore,
  FetchResult,
  IncomingMessage,
  RateLimit,
  Room,
  RoomBatch,
  RoomId,
  SyncReport,
  SyncState,
  UnixSeconds,
} from "./types.js";
import { CHATWORK_PAGE_MAX, LOW_REMAINING, isUnixSeconds } from "./types.js";

export type SyncDeps = {
  hasToken: boolean;
  now: () => UnixSeconds;
  store: ArchiveStore;
  fetchRooms: () => Promise<FetchResult<Room[]>>;
  fetchMessages: (roomId: RoomId, force: 0 | 1) => Promise<FetchResult<IncomingMessage[]>>;
};

export function readRateLimit(headers: { get(name: string): string | null }): RateLimit {
  return {
    remaining: headerInt(headers.get("x-ratelimit-remaining")),
    resetAt: headerUnix(headers.get("x-ratelimit-reset")),
  };
}

export function remainingIsLow(rate: RateLimit): boolean {
  return rate.remaining !== null && rate.remaining <= LOW_REMAINING;
}

export async function runSync(deps: SyncDeps): Promise<SyncReport> {
  const at = deps.now();
  if (!deps.hasToken) return { kind: "no_token", at };

  const listed = await deps.fetchRooms();
  if (!listed.ok) {
    if (listed.status === 429) return pause(at, listed.rate, 0, 0, 0);
    return { kind: "error", at, message: failureMessage(listed.status) };
  }

  await deps.store.replaceRooms(listed.data);
  const cursors = await deps.store.cursors();
  const known = new Map(cursors.map((cursor) => [cursor.roomId, cursor]));
  const pending = listed.data.filter((room) => !unchanged(room, known.get(room.roomId)));
  if (remainingIsLow(listed.rate)) return pause(at, listed.rate, 0, 0, pending.length);

  let roomsFetched = 0;
  let messagesWritten = 0;
  for (let index = 0; index < pending.length; index += 1) {
    const room = pending[index];
    if (room === undefined) continue;
    const force: 0 | 1 = known.has(room.roomId) ? 0 : 1;
    const fetched = await deps.fetchMessages(room.roomId, force);
    if (!fetched.ok) {
      if (fetched.status === 429) return pause(at, fetched.rate, roomsFetched, messagesWritten, pending.length - index);
      return { kind: "error", at, message: failureMessage(fetched.status) };
    }
    messagesWritten += await deps.store.commit(batchFor(room, fetched.data, at));
    roomsFetched += 1;
    if (remainingIsLow(fetched.rate)) {
      return pause(at, fetched.rate, roomsFetched, messagesWritten, pending.length - index - 1);
    }
  }
  return { kind: "completed", at, roomsFetched, messagesWritten };
}

export function failureMessage(status: number): string {
  if (status === 401) return "APIトークンが無効です。";
  return `Chatwork API が HTTP ${status} を返しました。`;
}

function unchanged(room: Room, cursor: SyncState | undefined): boolean {
  return cursor !== undefined && cursor.lastSyncedUpdateTime === room.lastUpdateTime;
}

function batchFor(room: Room, messages: readonly IncomingMessage[], at: UnixSeconds): RoomBatch {
  const accounts = new Map(messages.map((message) => [message.account.accountId, message.account]));
  return {
    roomId: room.roomId,
    accounts: [...accounts.values()],
    messages: messages.map((message) => ({
      roomId: room.roomId,
      messageId: message.messageId,
      accountId: message.account.accountId,
      body: message.body,
      normalizedBody: normalize(message.body),
      sendTime: message.sendTime,
      updateTime: message.updateTime,
    })),
    sync: {
      roomId: room.roomId,
      lastSyncedUpdateTime: room.lastUpdateTime,
      lastSyncedAt: at,
      hasGap: messages.length >= CHATWORK_PAGE_MAX,
    },
  };
}

function pause(at: UnixSeconds, rate: RateLimit, roomsFetched: number, messagesWritten: number, roomsLeft: number): SyncReport {
  return { kind: "paused", at, resetAt: rate.resetAt, roomsFetched, messagesWritten, roomsLeft };
}

function headerInt(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function headerUnix(value: string | null): UnixSeconds | null {
  const number = headerInt(value);
  return number !== null && isUnixSeconds(number) ? number : null;
}
