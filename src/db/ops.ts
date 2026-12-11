import { parseAccountChoiceRow, parseContextRow, parseCursorRow, parseRoomChoiceRow, parseSearchRow } from "../domain/parse.js";
import { planQuery, snippet } from "../domain/search.js";
import type {
  AccountChoice,
  ArchiveStore,
  ContextPage,
  MessageId,
  Room,
  RoomBatch,
  RoomChoice,
  RoomId,
  SearchHit,
  SearchRequest,
  SearchResult,
  SyncState,
} from "../domain/types.js";
import { SCHEMA_SQL, UPSERT_MESSAGE_SQL } from "./schema.js";
import { withTransaction, type SqlDb, type SqlParam } from "./sql.js";

const SEARCH_LIMIT = 50;
const LIKE_SQL = "m.normalized_body LIKE ? ESCAPE '\\'";

export function applySchema(db: SqlDb): void {
  db.exec(SCHEMA_SQL);
}

export function archiveStore(db: SqlDb): ArchiveStore {
  return {
    replaceRooms(rooms) {
      replaceRooms(db, rooms);
      return Promise.resolve();
    },
    cursors() {
      return Promise.resolve(loadCursors(db));
    },
    commit(batch) {
      return Promise.resolve(commitRoomBatch(db, batch));
    },
  };
}

export function replaceRooms(db: SqlDb, rooms: readonly Room[]): void {
  withTransaction(db, () => {
    for (const room of rooms) {
      db.run(
        `INSERT INTO rooms (room_id, name, type, icon_path, last_update_time)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(room_id) DO UPDATE SET
           name = excluded.name,
           type = excluded.type,
           icon_path = excluded.icon_path,
           last_update_time = excluded.last_update_time`,
        [room.roomId, room.name, room.type, room.iconPath, room.lastUpdateTime],
      );
    }
  });
}

export function loadCursors(db: SqlDb): SyncState[] {
  return db
    .all(`SELECT room_id, last_synced_update_time, last_synced_at, has_gap FROM sync_state`, [])
    .map((row) => parseCursorRow(row));
}

export function commitRoomBatch(db: SqlDb, batch: RoomBatch): number {
  return withTransaction(db, () => {
    for (const account of batch.accounts) {
      db.run(
        `INSERT INTO accounts (account_id, name, avatar_url)
         VALUES (?, ?, ?)
         ON CONFLICT(account_id) DO UPDATE SET
           name = excluded.name,
           avatar_url = excluded.avatar_url`,
        [account.accountId, account.name, account.avatarUrl],
      );
    }
    let written = 0;
    for (const message of batch.messages) {
      written += db.run(UPSERT_MESSAGE_SQL, [
        message.roomId,
        message.messageId,
        message.accountId,
        message.body,
        message.normalizedBody,
        message.sendTime,
        message.updateTime,
      ]);
    }
    db.run(
      `INSERT INTO sync_state (room_id, last_synced_update_time, last_synced_at, has_gap)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(room_id) DO UPDATE SET
         last_synced_update_time = excluded.last_synced_update_time,
         last_synced_at = excluded.last_synced_at,
         has_gap = MAX(sync_state.has_gap, excluded.has_gap)`,
      [batch.sync.roomId, batch.sync.lastSyncedUpdateTime, batch.sync.lastSyncedAt, batch.sync.hasGap ? 1 : 0],
    );
    return written;
  });
}

export function searchMessages(db: SqlDb, request: SearchRequest): SearchResult {
  const plan = planQuery(request.query);
  if (plan.terms.length === 0 && request.roomId === null && request.accountId === null) {
    return { hits: [], elapsedMs: 0 };
  }
  const started = performance.now();
  const params: SqlParam[] = [];
  const where: string[] = [];
  let from = `FROM messages m
    JOIN accounts a ON a.account_id = m.account_id
    JOIN rooms r ON r.room_id = m.room_id`;
  if (plan.ftsQuery !== null) {
    from += ` JOIN messages_fts ON messages_fts.rowid = m.rowid`;
    where.push("messages_fts MATCH ?");
    params.push(plan.ftsQuery);
  }
  for (const pattern of plan.likePatterns) {
    where.push(LIKE_SQL);
    params.push(pattern);
  }
  if (request.roomId !== null) {
    where.push("m.room_id = ?");
    params.push(request.roomId);
  }
  if (request.accountId !== null) {
    where.push("m.account_id = ?");
    params.push(request.accountId);
  }
  const sql = `SELECT m.room_id, r.name AS room_name, m.message_id, m.account_id,
      a.name AS account_name, m.body, m.normalized_body, m.send_time
    ${from}
    ${where.length === 0 ? "" : `WHERE ${where.join(" AND ")}`}
    ORDER BY m.send_time DESC, m.message_id DESC
    LIMIT ${SEARCH_LIMIT}`;
  const hits = db.all(sql, params).map((row) => toHit(row, plan.terms));
  return { hits, elapsedMs: Math.round(performance.now() - started) };
}

export function loadContext(db: SqlDb, roomId: RoomId, messageId: MessageId): ContextPage {
  const names = db.all(`SELECT name FROM rooms WHERE room_id = ?`, [roomId]);
  const roomName = names[0] === undefined ? "" : stringField(names[0], "name");
  const target = db.all(`SELECT send_time FROM messages WHERE room_id = ? AND message_id = ?`, [roomId, messageId]);
  if (target[0] === undefined) return { roomName, messages: [] };
  const sendTime = numberField(target[0], "send_time");
  const select = `SELECT m.message_id, m.account_id, a.name AS account_name, m.body, m.send_time
    FROM messages m JOIN accounts a ON a.account_id = m.account_id`;
  const before = db.all(
    `${select}
     WHERE m.room_id = ? AND (m.send_time < ? OR (m.send_time = ? AND m.message_id < ?))
     ORDER BY m.send_time DESC, m.message_id DESC LIMIT 12`,
    [roomId, sendTime, sendTime, messageId],
  );
  const current = db.all(`${select} WHERE m.room_id = ? AND m.message_id = ?`, [roomId, messageId]);
  const after = db.all(
    `${select}
     WHERE m.room_id = ? AND (m.send_time > ? OR (m.send_time = ? AND m.message_id > ?))
     ORDER BY m.send_time ASC, m.message_id ASC LIMIT 12`,
    [roomId, sendTime, sendTime, messageId],
  );
  return {
    roomName,
    messages: [...before].reverse().concat(current, after).map((row) => parseContextRow(row, messageId)),
  };
}

export function listFilters(db: SqlDb): { rooms: RoomChoice[]; accounts: AccountChoice[] } {
  return {
    rooms: db
      .all(
        `SELECT r.room_id, r.name, COALESCE(s.has_gap, 0) AS has_gap
         FROM rooms r LEFT JOIN sync_state s ON s.room_id = r.room_id
         ORDER BY r.name`,
        [],
      )
      .map((row) => parseRoomChoiceRow(row)),
    accounts: db
      .all(`SELECT account_id, name FROM accounts ORDER BY name`, [])
      .map((row) => parseAccountChoiceRow(row)),
  };
}

function toHit(row: unknown, terms: readonly string[]): SearchHit {
  const parsed = parseSearchRow(row);
  return {
    roomId: parsed.roomId,
    roomName: parsed.roomName,
    messageId: parsed.messageId,
    accountId: parsed.accountId,
    accountName: parsed.accountName,
    body: parsed.body,
    sendTime: parsed.sendTime,
    spans: snippet(parsed.body, parsed.normalizedBody, terms),
  };
}

function stringField(row: unknown, key: string): string {
  const value = field(row, key);
  return typeof value === "string" ? value : "";
}

function numberField(row: unknown, key: string): number {
  const value = field(row, key);
  return typeof value === "number" ? value : 0;
}

function field(row: unknown, key: string): unknown {
  if (typeof row !== "object" || row === null) return undefined;
  const record: Record<string, unknown> = {};
  for (const [entryKey, entry] of Object.entries(row)) record[entryKey] = entry;
  return record[key];
}
