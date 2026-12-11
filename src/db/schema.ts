export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS rooms (
  room_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  icon_path TEXT NOT NULL,
  last_update_time INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  account_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  avatar_url TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  room_id INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  account_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  normalized_body TEXT NOT NULL,
  send_time INTEGER NOT NULL,
  update_time INTEGER NOT NULL,
  PRIMARY KEY (room_id, message_id)
);

CREATE INDEX IF NOT EXISTS messages_room_send_time ON messages (room_id, send_time);
CREATE INDEX IF NOT EXISTS messages_account_id ON messages (account_id);

CREATE TABLE IF NOT EXISTS sync_state (
  room_id INTEGER PRIMARY KEY,
  last_synced_update_time INTEGER NOT NULL,
  last_synced_at INTEGER NOT NULL,
  has_gap INTEGER NOT NULL DEFAULT 0
);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  normalized_body,
  content='messages',
  content_rowid='rowid',
  tokenize='trigram'
);

CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, normalized_body) VALUES (new.rowid, new.normalized_body);
END;

CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, normalized_body) VALUES ('delete', old.rowid, old.normalized_body);
END;

CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, normalized_body) VALUES ('delete', old.rowid, old.normalized_body);
  INSERT INTO messages_fts(rowid, normalized_body) VALUES (new.rowid, new.normalized_body);
END;
`;

export const UPSERT_MESSAGE_SQL = `
INSERT INTO messages (room_id, message_id, account_id, body, normalized_body, send_time, update_time)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (room_id, message_id) DO UPDATE SET
  body = excluded.body,
  normalized_body = excluded.normalized_body,
  update_time = excluded.update_time
WHERE excluded.update_time > messages.update_time
`;
