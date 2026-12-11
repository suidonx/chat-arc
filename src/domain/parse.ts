import {
  BoundaryError,
  isAccountId,
  isMessageId,
  isRoomId,
  isUnixSeconds,
  type Account,
  type AccountChoice,
  type AccountId,
  type ContextMessage,
  type ContextPage,
  type DbCommand,
  type IncomingMessage,
  type MessageId,
  type Room,
  type RoomBatch,
  type RoomChoice,
  type RoomId,
  type SearchHit,
  type SearchRequest,
  type SearchResult,
  type Span,
  type StoredMessage,
  type SyncReport,
  type SyncState,
  type UiRequest,
  type UiResponse,
  type UnixSeconds,
  type WorkerRequest,
} from "./types.js";

export function parseStoredToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value.trim();
  return token.length === 0 ? null : token;
}

export function parseRooms(value: unknown): Room[] {
  if (!Array.isArray(value)) throw new BoundaryError("parse", "rooms");
  return value.map((item) => parseRoom(item));
}

export function parseRoom(value: unknown): Room {
  const record = recordOf(value);
  return {
    roomId: roomIdOf(record.room_id),
    name: stringOf(record.name),
    type: stringOf(record.type),
    iconPath: stringOrEmpty(record.icon_path),
    lastUpdateTime: unixOf(record.last_update_time),
  };
}

export function parseMessages(value: unknown): IncomingMessage[] {
  if (!Array.isArray(value)) throw new BoundaryError("parse", "messages");
  return value.map((item) => parseMessage(item));
}

export function parseMessage(value: unknown): IncomingMessage {
  const record = recordOf(value);
  return {
    messageId: messageIdOf(record.message_id),
    account: parseAccount(record.account),
    body: stringOf(record.body),
    sendTime: unixOf(record.send_time),
    updateTime: unixOf(record.update_time),
  };
}

export function parseMe(value: unknown): { accountId: AccountId; name: string } {
  const record = recordOf(value);
  return { accountId: accountIdOf(record.account_id), name: stringOf(record.name) };
}

export function parseUiRequest(value: unknown): UiRequest {
  const record = recordOf(value);
  switch (stringOf(record.kind)) {
    case "me:check":
      return { kind: "me:check" };
    case "sync:run":
      return { kind: "sync:run" };
    case "sync:status":
      return { kind: "sync:status" };
    case "search":
      return {
        kind: "search",
        query: stringOf(record.query),
        roomId: optionalId(record.roomId, roomIdOf),
        accountId: optionalId(record.accountId, accountIdOf),
      };
    case "context":
      return { kind: "context", roomId: roomIdOf(record.roomId), messageId: messageIdOf(record.messageId) };
    case "filters":
      return { kind: "filters" };
    case "export":
      return { kind: "export" };
    default:
      throw new BoundaryError("parse", "request");
  }
}

export function parseUiResponse(value: unknown): UiResponse {
  const record = recordOf(value);
  switch (stringOf(record.kind)) {
    case "me":
      return { kind: "me", accountId: accountIdOf(record.accountId), name: stringOf(record.name) };
    case "sync":
      return { kind: "sync", report: record.report === null ? null : parseSyncReport(record.report) };
    case "filters":
      return { kind: "filters", rooms: arrayOf(record.rooms, parseRoomChoice), accounts: arrayOf(record.accounts, parseAccountChoice) };
    case "search":
      return { kind: "search", result: parseSearchResult(record.result) };
    case "context":
      return { kind: "context", page: parseContextPage(record.page) };
    case "export":
      return { kind: "export", base64: stringOf(record.base64) };
    case "error":
      return { kind: "error", message: stringOf(record.message) };
    default:
      throw new BoundaryError("parse", "response");
  }
}

export function parseWorkerRequest(value: unknown): WorkerRequest {
  const record = recordOf(value);
  return { id: positiveInt(record.id), command: parseDbCommand(record.command) };
}

export function parseWorkerResponse(value: unknown): { id: number; ok: true; payload: unknown } | { id: number; ok: false; message: string } {
  const record = recordOf(value);
  const id = positiveInt(record.id);
  if (record.ok === true) return { id, ok: true, payload: record.payload };
  if (record.ok === false) return { id, ok: false, message: stringOf(record.message) };
  throw new BoundaryError("parse", "worker");
}

export function parseSyncStates(value: unknown): SyncState[] {
  return arrayOf(value, parseSyncState);
}

export function parseWritten(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new BoundaryError("parse", "written");
  return value;
}

export function parseFiltersPayload(value: unknown): { rooms: RoomChoice[]; accounts: AccountChoice[] } {
  const record = recordOf(value);
  return { rooms: arrayOf(record.rooms, parseRoomChoice), accounts: arrayOf(record.accounts, parseAccountChoice) };
}

export function parseExportPayload(value: unknown): string {
  return stringOf(recordOf(value).base64);
}

export function parseSearchResult(value: unknown): SearchResult {
  const record = recordOf(value);
  return { hits: arrayOf(record.hits, parseSearchHit), elapsedMs: nonNegative(record.elapsedMs) };
}

export function parseCursorRow(value: unknown): SyncState {
  const record = recordOf(value);
  return {
    roomId: roomIdOf(record.room_id),
    lastSyncedUpdateTime: unixOf(record.last_synced_update_time),
    lastSyncedAt: unixOf(record.last_synced_at),
    hasGap: bitOf(record.has_gap),
  };
}

export function parseSearchRow(value: unknown): Omit<SearchHit, "spans"> & { normalizedBody: string } {
  const record = recordOf(value);
  return {
    roomId: roomIdOf(record.room_id),
    roomName: stringOf(record.room_name),
    messageId: messageIdOf(record.message_id),
    accountId: accountIdOf(record.account_id),
    accountName: stringOf(record.account_name),
    body: stringOf(record.body),
    normalizedBody: stringOf(record.normalized_body),
    sendTime: unixOf(record.send_time),
  };
}

export function parseContextRow(value: unknown, target: MessageId): ContextMessage {
  const record = recordOf(value);
  const messageId = messageIdOf(record.message_id);
  return {
    messageId,
    accountId: accountIdOf(record.account_id),
    accountName: stringOf(record.account_name),
    body: stringOf(record.body),
    sendTime: unixOf(record.send_time),
    target: messageId === target,
  };
}

export function parseRoomChoiceRow(value: unknown): RoomChoice {
  const record = recordOf(value);
  return { roomId: roomIdOf(record.room_id), name: stringOf(record.name), hasGap: bitOf(record.has_gap) };
}

export function parseAccountChoiceRow(value: unknown): AccountChoice {
  const record = recordOf(value);
  return { accountId: accountIdOf(record.account_id), name: stringOf(record.name) };
}

export function optionalRoomId(value: unknown): RoomId | null {
  return optionalId(value, roomIdOf);
}

export function optionalAccountId(value: unknown): AccountId | null {
  return optionalId(value, accountIdOf);
}

function parseDbCommand(value: unknown): DbCommand {
  const record = recordOf(value);
  switch (stringOf(record.kind)) {
    case "rooms:replace":
      return { kind: "rooms:replace", rooms: arrayOf(record.rooms, parseRoomRecord) };
    case "cursors":
      return { kind: "cursors" };
    case "batch:commit":
      return { kind: "batch:commit", batch: parseRoomBatch(record.batch) };
    case "search":
      return { kind: "search", request: parseSearchRequest(record.request) };
    case "context":
      return { kind: "context", roomId: roomIdOf(record.roomId), messageId: messageIdOf(record.messageId) };
    case "filters":
      return { kind: "filters" };
    case "export":
      return { kind: "export" };
    default:
      throw new BoundaryError("parse", "command");
  }
}

function parseRoomRecord(value: unknown): Room {
  const record = recordOf(value);
  return {
    roomId: roomIdOf(record.roomId),
    name: stringOf(record.name),
    type: stringOf(record.type),
    iconPath: stringOf(record.iconPath),
    lastUpdateTime: unixOf(record.lastUpdateTime),
  };
}

function parseAccountRecord(value: unknown): Account {
  const record = recordOf(value);
  return {
    accountId: accountIdOf(record.accountId),
    name: stringOf(record.name),
    avatarUrl: stringOf(record.avatarUrl),
  };
}

function parseStoredMessage(value: unknown): StoredMessage {
  const record = recordOf(value);
  return {
    roomId: roomIdOf(record.roomId),
    messageId: messageIdOf(record.messageId),
    accountId: accountIdOf(record.accountId),
    body: stringOf(record.body),
    normalizedBody: stringOf(record.normalizedBody),
    sendTime: unixOf(record.sendTime),
    updateTime: unixOf(record.updateTime),
  };
}

function parseSyncState(value: unknown): SyncState {
  const record = recordOf(value);
  if ("room_id" in record) return parseCursorRow(record);
  return {
    roomId: roomIdOf(record.roomId),
    lastSyncedUpdateTime: unixOf(record.lastSyncedUpdateTime),
    lastSyncedAt: unixOf(record.lastSyncedAt),
    hasGap: record.hasGap === true,
  };
}

function parseRoomBatch(value: unknown): RoomBatch {
  const record = recordOf(value);
  return {
    roomId: roomIdOf(record.roomId),
    accounts: arrayOf(record.accounts, parseAccountRecord),
    messages: arrayOf(record.messages, parseStoredMessage),
    sync: parseSyncState(record.sync),
  };
}

function parseSearchRequest(value: unknown): SearchRequest {
  const record = recordOf(value);
  return {
    query: stringOf(record.query),
    roomId: optionalId(record.roomId, roomIdOf),
    accountId: optionalId(record.accountId, accountIdOf),
  };
}

function parseSearchHit(value: unknown): SearchHit {
  const record = recordOf(value);
  return {
    roomId: roomIdOf(record.roomId),
    roomName: stringOf(record.roomName),
    messageId: messageIdOf(record.messageId),
    accountId: accountIdOf(record.accountId),
    accountName: stringOf(record.accountName),
    body: stringOf(record.body),
    sendTime: unixOf(record.sendTime),
    spans: arrayOf(record.spans, parseSpan),
  };
}

function parseSpan(value: unknown): Span {
  const record = recordOf(value);
  if (typeof record.hit !== "boolean") throw new BoundaryError("parse", "span");
  return { text: stringOf(record.text), hit: record.hit };
}

export function parseContextPage(value: unknown): ContextPage {
  const record = recordOf(value);
  return { roomName: stringOf(record.roomName), messages: arrayOf(record.messages, parseContextMessage) };
}

function parseContextMessage(value: unknown): ContextMessage {
  const record = recordOf(value);
  if (typeof record.target !== "boolean") throw new BoundaryError("parse", "target");
  return {
    messageId: messageIdOf(record.messageId),
    accountId: accountIdOf(record.accountId),
    accountName: stringOf(record.accountName),
    body: stringOf(record.body),
    sendTime: unixOf(record.sendTime),
    target: record.target,
  };
}

function parseRoomChoice(value: unknown): RoomChoice {
  const record = recordOf(value);
  if (typeof record.hasGap !== "boolean") throw new BoundaryError("parse", "hasGap");
  return { roomId: roomIdOf(record.roomId), name: stringOf(record.name), hasGap: record.hasGap };
}

function parseAccountChoice(value: unknown): AccountChoice {
  const record = recordOf(value);
  return { accountId: accountIdOf(record.accountId), name: stringOf(record.name) };
}

export function parseSyncReport(value: unknown): SyncReport {
  const record = recordOf(value);
  const at = unixOf(record.at);
  switch (stringOf(record.kind)) {
    case "completed":
      return { kind: "completed", at, roomsFetched: nonNegative(record.roomsFetched), messagesWritten: nonNegative(record.messagesWritten) };
    case "paused":
      return {
        kind: "paused",
        at,
        resetAt: record.resetAt === null ? null : unixOf(record.resetAt),
        roomsFetched: nonNegative(record.roomsFetched),
        messagesWritten: nonNegative(record.messagesWritten),
        roomsLeft: nonNegative(record.roomsLeft),
      };
    case "no_token":
      return { kind: "no_token", at };
    case "error":
      return { kind: "error", at, message: stringOf(record.message) };
    default:
      throw new BoundaryError("parse", "report");
  }
}

function parseAccount(value: unknown): Account {
  const record = recordOf(value);
  return {
    accountId: accountIdOf(record.account_id),
    name: stringOf(record.name),
    avatarUrl: stringOrEmpty(record.avatar_image_url),
  };
}

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new BoundaryError("parse", "object");
  const record: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) record[key] = entry;
  return record;
}

function arrayOf<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new BoundaryError("parse", "array");
  return value.map((item) => parse(item));
}

function optionalId<T>(value: unknown, parse: (item: unknown) => T): T | null {
  if (value === null) return null;
  return parse(value);
}

function roomIdOf(value: unknown): RoomId {
  if (!isRoomId(value)) throw new BoundaryError("parse", "room_id");
  return value;
}

function accountIdOf(value: unknown): AccountId {
  if (!isAccountId(value)) throw new BoundaryError("parse", "account_id");
  return value;
}

function messageIdOf(value: unknown): MessageId {
  if (isMessageId(value)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    const text = String(value);
    if (isMessageId(text)) return text;
  }
  throw new BoundaryError("parse", "message_id");
}

function unixOf(value: unknown): UnixSeconds {
  if (!isUnixSeconds(value)) throw new BoundaryError("parse", "time");
  return value;
}

function stringOf(value: unknown): string {
  if (typeof value !== "string") throw new BoundaryError("parse", "string");
  return value;
}

function stringOrEmpty(value: unknown): string {
  if (value === undefined || value === null) return "";
  return stringOf(value);
}

function bitOf(value: unknown): boolean {
  if (value === 0 || value === false) return false;
  if (value === 1 || value === true) return true;
  throw new BoundaryError("parse", "bit");
}

function nonNegative(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new BoundaryError("parse", "count");
  return value;
}

function positiveInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw new BoundaryError("parse", "id");
  return value;
}
