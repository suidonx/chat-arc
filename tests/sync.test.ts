import { describe, expect, it } from "vitest";
import { CHATWORK_PAGE_MAX } from "../src/domain/types.js";
import type { IncomingMessage, RateLimit, Room, RoomId, SyncState } from "../src/domain/types.js";
import { readRateLimit, runSync, type SyncDeps } from "../src/domain/sync.js";
import { archiveStore, commitRoomBatch, loadCursors, replaceRooms, searchMessages } from "../src/db/ops.js";
import type { SqlDb } from "../src/db/sql.js";
import { message, room, unix } from "./fixtures.js";
import { openMemory } from "./memory.js";
import { normalize } from "../src/domain/normalize.js";

describe("rate limit headers", () => {
  it("reads remaining and reset from the response headers", () => {
    const headers = new Headers({
      "X-RateLimit-Remaining": "4",
      "X-RateLimit-Reset": "1700000100",
    });
    expect(readRateLimit(headers)).toEqual({ remaining: 4, resetAt: unix(1_700_000_100) });
    expect(readRateLimit(new Headers())).toEqual({ remaining: null, resetAt: null });
    expect(readRateLimit(new Headers({ "x-ratelimit-remaining": "soon" }))).toEqual({ remaining: null, resetAt: null });
  });
});

describe("sync", () => {
  it("upserts only a newer edit and advances sync state once the write commits", () => {
    const db = openMemory();
    const dev = room(1, "開発", 50);
    replaceRooms(db, [dev]);
    const first = save(db, dev, [message("9", 3, "山田", "古い見積", 20, 1)]);
    expect(first).toBe(1);
    expect(bodies(db, "見積")).toEqual(["古い見積"]);

    expect(save(db, dev, [message("9", 3, "山田", "書き換えた見積", 20, 1)])).toBe(0);
    expect(bodies(db, "見積")).toEqual(["古い見積"]);

    expect(save(db, dev, [message("9", 3, "山田", "新しい見積書", 20, 2)])).toBe(1);
    expect(bodies(db, "見積書")).toEqual(["新しい見積書"]);
    expect(bodies(db, "古い")).toEqual([]);

    expect(save(db, dev, [message("9", 3, "山田", "戻した見積", 20, 1)])).toBe(0);
    expect(bodies(db, "見積書")).toEqual(["新しい見積書"]);
    expect(loadCursors(db)[0]).toMatchObject({
      roomId: dev.roomId,
      lastSyncedUpdateTime: dev.lastUpdateTime,
      hasGap: false,
    });
  });

  it("rolls back the message and the sync cursor together when the write fails", () => {
    const db = openMemory();
    const dev = room(1, "開発", 50);
    replaceRooms(db, [dev]);
    db.exec(`CREATE TRIGGER sync_state_fail BEFORE INSERT ON sync_state BEGIN SELECT RAISE(ABORT, 'fail'); END`);
    expect(() => save(db, dev, [message("1", 3, "山田", "見積", 20, 1)])).toThrow(/fail/);
    expect(loadCursors(db)).toEqual([]);
    expect(bodies(db, "見積")).toEqual([]);
  });

  it("uses force on the first fetch, then the diff, and skips a room whose update time is unchanged", async () => {
    const dev = room(1, "開発", 50);
    const sales = room(2, "営業", 60);
    const script = scripted([dev, sales], {
      1: [message("1", 3, "山田", "開発の見積", 20, 1)],
      2: [message("2", 4, "佐藤", "営業の連絡", 21, 1)],
    });
    const first = await runSync(script.deps);
    expect(first).toMatchObject({ kind: "completed", roomsFetched: 2, messagesWritten: 2 });
    expect(script.calls).toEqual([
      { roomId: dev.roomId, force: 1 },
      { roomId: sales.roomId, force: 1 },
    ]);

    script.calls.length = 0;
    const skipped = await runSync(script.deps);
    expect(skipped).toMatchObject({ kind: "completed", roomsFetched: 0, messagesWritten: 0 });
    expect(script.calls).toEqual([]);
    expect(bodies(script.db, "見積")).toEqual(["開発の見積"]);

    script.rooms[0] = room(1, "開発", 70);
    script.messages[1] = [message("3", 3, "山田", "追記の見積", 30, 1)];
    const diff = await runSync(script.deps);
    expect(diff).toMatchObject({ kind: "completed", roomsFetched: 1, messagesWritten: 1 });
    expect(script.calls).toEqual([{ roomId: dev.roomId, force: 0 }]);
    expect(bodies(script.db, "追記")).toEqual(["追記の見積"]);
  });

  it("flags a 100-message page as a gap and keeps that flag after a later short diff", async () => {
    const dev = room(1, "開発", 50);
    const page = Array.from({ length: CHATWORK_PAGE_MAX }, (_unused, index) =>
      message(String(index + 1), 3, "山田", `本文${index}`, index + 1, 1),
    );
    const script = scripted([dev], { 1: page });
    await runSync(script.deps);
    expect(loadCursors(script.db)).toEqual([cursor(dev, true)]);

    script.rooms[0] = room(1, "開発", 80);
    script.messages[1] = [message("101", 3, "山田", "続き", 200, 1)];
    await runSync(script.deps);
    expect(loadCursors(script.db)[0]?.hasGap).toBe(true);
    expect(bodies(script.db, "続き")).toEqual(["続き"]);
  });

  it("pauses before the remaining rooms when the budget is low, then resumes on the next run", async () => {
    const rooms = [room(1, "一", 10), room(2, "二", 10), room(3, "三", 10)];
    const script = scripted(rooms, {
      1: [message("1", 3, "山田", "いち", 1, 1)],
      2: [message("2", 3, "山田", "に", 2, 1)],
      3: [message("3", 3, "山田", "さん", 3, 1)],
    }, 7);
    const paused = await runSync(script.deps);
    expect(paused).toMatchObject({ kind: "paused", roomsFetched: 1, roomsLeft: 2 });
    expect(script.calls.map((call) => call.roomId)).toEqual([rooms[0]?.roomId]);
    expect(loadCursors(script.db).map((state) => state.roomId)).toEqual([rooms[0]?.roomId]);

    script.remaining = 20;
    script.calls.length = 0;
    const resumed = await runSync(script.deps);
    expect(resumed).toMatchObject({ kind: "completed", roomsFetched: 2 });
    expect(script.calls.map((call) => call.force)).toEqual([1, 1]);
    expect(loadCursors(script.db)).toHaveLength(3);
  });

  it("does not mark a room synced when Chatwork returns 429", async () => {
    const rooms = [room(1, "一", 10), room(2, "二", 10), room(3, "三", 10)];
    const script = scripted(rooms, {
      1: [message("1", 3, "山田", "いち", 1, 1)],
      2: [message("2", 3, "山田", "に", 2, 1)],
      3: [message("3", 3, "山田", "さん", 3, 1)],
    });
    script.statusFor = (call) => (call === 2 ? 429 : 200);
    const paused = await runSync(script.deps);
    expect(paused).toMatchObject({ kind: "paused", roomsFetched: 1, roomsLeft: 2, resetAt: unix(1_800_000_000) });
    expect(loadCursors(script.db).map((state) => state.roomId)).toEqual([rooms[0]?.roomId]);
    expect(bodies(script.db, "に")).toEqual([]);

    script.statusFor = () => 200;
    script.calls.length = 0;
    const resumed = await runSync(script.deps);
    expect(resumed.kind).toBe("completed");
    expect(script.calls.map((call) => call.roomId)).toEqual([rooms[1]?.roomId, rooms[2]?.roomId]);
    expect(bodies(script.db, "に")).toEqual(["に"]);
  });

  it("does nothing when the token is missing", async () => {
    let called = false;
    const report = await runSync({
      hasToken: false,
      now: () => unix(10),
      store: archiveStore(openMemory()),
      fetchRooms() {
        called = true;
        return Promise.resolve({ ok: true, data: [], rate: { remaining: null, resetAt: null } });
      },
      fetchMessages() {
        called = true;
        return Promise.resolve({ ok: true, data: [], rate: { remaining: null, resetAt: null } });
      },
    });
    expect(report).toEqual({ kind: "no_token", at: unix(10) });
    expect(called).toBe(false);
  });

  it("stores an empty diff and then skips that room", async () => {
    const dev = room(1, "開発", 50);
    const script = scripted([dev], { 1: [] });
    await runSync(script.deps);
    expect(loadCursors(script.db)).toEqual([cursor(dev, false)]);
    script.calls.length = 0;
    await runSync(script.deps);
    expect(script.calls).toEqual([]);
  });
});

function save(db: SqlDb, dev: Room, messages: IncomingMessage[]): number {
  return commitRoomBatch(db, {
    roomId: dev.roomId,
    accounts: messages.map((item) => item.account),
    messages: messages.map((item) => ({
      roomId: dev.roomId,
      messageId: item.messageId,
      accountId: item.account.accountId,
      body: item.body,
      normalizedBody: normalize(item.body),
      sendTime: item.sendTime,
      updateTime: item.updateTime,
    })),
    sync: { roomId: dev.roomId, lastSyncedUpdateTime: dev.lastUpdateTime, lastSyncedAt: unix(90), hasGap: false },
  });
}

function bodies(db: SqlDb, text: string): string[] {
  return searchMessages(db, { query: text, roomId: null, accountId: null }).hits.map((hit) => hit.body);
}

function cursor(dev: Room, hasGap: boolean): SyncState {
  return {
    roomId: dev.roomId,
    lastSyncedUpdateTime: dev.lastUpdateTime,
    lastSyncedAt: unix(1_700_000_000),
    hasGap,
  };
}

function scripted(initialRooms: Room[], messages: Record<number, IncomingMessage[]>, budget = 100) {
  const db = openMemory();
  const calls: { roomId: RoomId; force: 0 | 1 }[] = [];
  const box = { rooms: initialRooms, messages, remaining: budget, statusFor: (_call: number) => 200 };
  const take = (): RateLimit => {
    box.remaining -= 1;
    return { remaining: box.remaining, resetAt: unix(1_800_000_000) };
  };
  const deps: SyncDeps = {
    hasToken: true,
    now: () => unix(1_700_000_000),
    store: archiveStore(db),
    async fetchRooms() {
      return { ok: true, data: box.rooms, rate: take() };
    },
    async fetchMessages(roomId, force) {
      calls.push({ roomId, force });
      const status = box.statusFor(calls.length);
      const rate = take();
      if (status !== 200) return { ok: false, status, rate };
      return { ok: true, data: box.messages[roomId] ?? [], rate };
    },
  };
  return {
    db,
    deps,
    calls,
    get rooms() {
      return box.rooms;
    },
    get messages() {
      return box.messages;
    },
    set remaining(value: number) {
      box.remaining = value;
    },
    set statusFor(value: (call: number) => number) {
      box.statusFor = value;
    },
  };
}
