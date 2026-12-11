declare const roomIdBrand: unique symbol;
declare const accountIdBrand: unique symbol;
declare const messageIdBrand: unique symbol;
declare const unixSecondsBrand: unique symbol;

export type RoomId = number & { readonly [roomIdBrand]: "RoomId" };
export type AccountId = number & { readonly [accountIdBrand]: "AccountId" };
export type MessageId = string & { readonly [messageIdBrand]: "MessageId" };
export type UnixSeconds = number & { readonly [unixSecondsBrand]: "UnixSeconds" };

export type Room = {
  roomId: RoomId;
  name: string;
  type: string;
  iconPath: string;
  lastUpdateTime: UnixSeconds;
};

export type Account = {
  accountId: AccountId;
  name: string;
  avatarUrl: string;
};

export type IncomingMessage = {
  messageId: MessageId;
  account: Account;
  body: string;
  sendTime: UnixSeconds;
  updateTime: UnixSeconds;
};

export type StoredMessage = {
  roomId: RoomId;
  messageId: MessageId;
  accountId: AccountId;
  body: string;
  normalizedBody: string;
  sendTime: UnixSeconds;
  updateTime: UnixSeconds;
};

export type SyncState = {
  roomId: RoomId;
  lastSyncedUpdateTime: UnixSeconds;
  lastSyncedAt: UnixSeconds;
  hasGap: boolean;
};

export type RoomBatch = {
  roomId: RoomId;
  accounts: Account[];
  messages: StoredMessage[];
  sync: SyncState;
};

export type RateLimit = {
  remaining: number | null;
  resetAt: UnixSeconds | null;
};

export type FetchResult<T> =
  | { ok: true; data: T; rate: RateLimit }
  | { ok: false; status: number; rate: RateLimit };

export type SyncReport =
  | { kind: "completed"; at: UnixSeconds; roomsFetched: number; messagesWritten: number }
  | {
      kind: "paused";
      at: UnixSeconds;
      resetAt: UnixSeconds | null;
      roomsFetched: number;
      messagesWritten: number;
      roomsLeft: number;
    }
  | { kind: "no_token"; at: UnixSeconds }
  | { kind: "error"; at: UnixSeconds; message: string };

export type Span = { text: string; hit: boolean };

export type SearchHit = {
  roomId: RoomId;
  roomName: string;
  messageId: MessageId;
  accountId: AccountId;
  accountName: string;
  body: string;
  sendTime: UnixSeconds;
  spans: Span[];
};

export type SearchRequest = {
  query: string;
  roomId: RoomId | null;
  accountId: AccountId | null;
};

export type SearchResult = {
  hits: SearchHit[];
  elapsedMs: number;
};

export type ContextMessage = {
  messageId: MessageId;
  accountId: AccountId;
  accountName: string;
  body: string;
  sendTime: UnixSeconds;
  target: boolean;
};

export type ContextPage = {
  roomName: string;
  messages: ContextMessage[];
};

export type RoomChoice = {
  roomId: RoomId;
  name: string;
  hasGap: boolean;
};

export type AccountChoice = {
  accountId: AccountId;
  name: string;
};

export type SearchPlan = {
  terms: string[];
  ftsQuery: string | null;
  likePatterns: string[];
};

export interface ArchiveStore {
  replaceRooms(rooms: readonly Room[]): Promise<void>;
  cursors(): Promise<SyncState[]>;
  commit(batch: RoomBatch): Promise<number>;
}

export type UiRequest =
  | { kind: "me:check" }
  | { kind: "sync:run" }
  | { kind: "sync:status" }
  | { kind: "search"; query: string; roomId: RoomId | null; accountId: AccountId | null }
  | { kind: "context"; roomId: RoomId; messageId: MessageId }
  | { kind: "filters" }
  | { kind: "export" };

export type UiResponse =
  | { kind: "me"; accountId: AccountId; name: string }
  | { kind: "sync"; report: SyncReport | null }
  | { kind: "filters"; rooms: RoomChoice[]; accounts: AccountChoice[] }
  | { kind: "search"; result: SearchResult }
  | { kind: "context"; page: ContextPage }
  | { kind: "export"; base64: string }
  | { kind: "error"; message: string };

export type DbCommand =
  | { kind: "rooms:replace"; rooms: Room[] }
  | { kind: "cursors" }
  | { kind: "batch:commit"; batch: RoomBatch }
  | { kind: "search"; request: SearchRequest }
  | { kind: "context"; roomId: RoomId; messageId: MessageId }
  | { kind: "filters" }
  | { kind: "export" };

export type WorkerRequest = { id: number; command: DbCommand };

export type WorkerResponse =
  | { id: number; ok: true; payload: unknown }
  | { id: number; ok: false; message: string };

export const TOKEN_KEY = "chatworkToken";
export const LAST_SYNC_KEY = "lastSync";
export const CHATWORK_PAGE_MAX = 100;
export const LOW_REMAINING = 5;
export const TOKEN_HEADER = "x-chatworktoken";

export function isRoomId(value: unknown): value is RoomId {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isAccountId(value: unknown): value is AccountId {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function isMessageId(value: unknown): value is MessageId {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

export function isUnixSeconds(value: unknown): value is UnixSeconds {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export class BoundaryError extends Error {
  readonly code: "parse" | "api";

  constructor(code: "parse" | "api", message: string) {
    super(message);
    this.name = "BoundaryError";
    this.code = code;
  }
}
