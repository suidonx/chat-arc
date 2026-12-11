import { describe, expect, it } from "vitest";
import { normalize } from "../src/domain/normalize.js";
import { planQuery } from "../src/domain/search.js";
import type { AccountId, IncomingMessage, RoomId, SearchRequest } from "../src/domain/types.js";
import { commitRoomBatch, loadContext, replaceRooms, searchMessages } from "../src/db/ops.js";
import type { SqlDb } from "../src/db/sql.js";
import { message, room, unix } from "./fixtures.js";
import { openMemory } from "./memory.js";

describe("search plan", () => {
  it("sends 3-character terms to trigram and keeps shorter terms for LIKE", () => {
    const short = planQuery("見積");
    expect(short.ftsQuery).toBeNull();
    expect(short.likePatterns).toHaveLength(1);

    const long = planQuery("見積書");
    expect(long.likePatterns).toEqual([]);
    expect(long.ftsQuery).toContain("見積書");

    const both = planQuery("見積 見積書");
    expect(both.ftsQuery).toContain("見積書");
    expect(both.likePatterns).toHaveLength(1);
    expect(planQuery("  見積   見積 ")).toEqual(short);
  });
});

describe("search hits", () => {
  it("finds normalized text, combines terms, and honors room and sender filters", () => {
    const db = openMemory();
    const dev = room(1, "開発", 10);
    const sales = room(2, "営業", 10);
    replaceRooms(db, [dev, sales]);
    const yamada = account(10);
    const sato = account(11);
    save(db, dev.roomId, [
      message("1", 10, "山田", "これは見積です", 100, 1),
      message("2", 10, "山田", "見積書を送付済", 101, 1),
      message("3", 11, "佐藤", "アイウエオ", 102, 1),
      message("4", 11, "佐藤", "ＡＢＣ製品", 103, 1),
      message("5", 10, "山田", "a_b only", 104, 1),
      message("6", 10, "山田", "aXb only", 105, 1),
      message("7", 10, "山田", '引用 ab"c です', 106, 1),
    ]);
    save(db, sales.roomId, [message("1", 10, "山田", "別室の見積です", 200, 1)]);

    expect(db.all(`SELECT normalized_body FROM messages_fts WHERE messages_fts MATCH ?`, ['"見積"'])).toEqual([]);

    const estimate = searchMessages(db, ask("見積"));
    expect(estimate.hits.map((hit) => hit.body).sort()).toEqual(["これは見積です", "別室の見積です", "見積書を送付済"]);
    expect(hitText(estimate, "これは見積です")).toBe(true);
    expect(estimate.elapsedMs).toBeGreaterThanOrEqual(0);

    expect(bodies(searchMessages(db, ask("見積書")))).toEqual(["見積書を送付済"]);
    expect(bodies(searchMessages(db, ask("見積 送付済")))).toEqual(["見積書を送付済"]);
    expect(searchMessages(db, ask("見積 欠品")).hits).toEqual([]);

    const kana = searchMessages(db, ask("あい"));
    expect(bodies(kana)).toEqual(["アイウエオ"]);
    expect(kana.hits[0]?.spans.some((span) => span.hit && span.text === "アイ")).toBe(true);

    const width = searchMessages(db, ask("abc"));
    expect(bodies(width)).toEqual(["ＡＢＣ製品"]);
    expect(width.hits[0]?.spans.some((span) => span.hit && span.text === "ＡＢＣ")).toBe(true);

    expect(bodies(searchMessages(db, ask('ab"c')))).toEqual(['引用 ab"c です']);
    expect(bodies(searchMessages(db, ask("a_")))).toEqual(["a_b only"]);

    const inDev = searchMessages(db, { query: "見積", roomId: dev.roomId, accountId: null });
    expect(inDev.hits.every((hit) => hit.roomName === "開発")).toBe(true);
    expect(inDev.hits.map((hit) => hit.body)).not.toContain("別室の見積です");

    const bySato = searchMessages(db, { query: "", roomId: dev.roomId, accountId: sato });
    expect(bySato.hits.every((hit) => hit.accountId === sato)).toBe(true);
    expect(bySato.hits).toHaveLength(2);
    expect(searchMessages(db, { query: "見積", roomId: null, accountId: yamada }).hits.every((hit) => hit.accountName === "山田")).toBe(true);
    expect(searchMessages(db, ask("")).hits).toEqual([]);
  });

  it("returns the surrounding messages from the same room", () => {
    const db = openMemory();
    const dev = room(1, "開発", 10);
    replaceRooms(db, [dev]);
    const opened = message("2", 10, "山田", "中央", 2, 1);
    save(db, dev.roomId, [message("1", 10, "山田", "前", 1, 1), opened, message("3", 10, "山田", "後", 3, 1)]);
    const page = loadContext(db, dev.roomId, opened.messageId);
    expect(page.roomName).toBe("開発");
    expect(page.messages.map((item) => item.body)).toEqual(["前", "中央", "後"]);
    expect(page.messages.filter((item) => item.target).map((item) => item.body)).toEqual(["中央"]);
  });

  it("returns a 3-character hit from 10000 messages in well under a second", () => {
    const db = openMemory();
    const dev = room(1, "開発", 10);
    replaceRooms(db, [dev]);
    const messages: IncomingMessage[] = [];
    for (let index = 0; index < 10_000; index += 1) {
      const body = index === 7777 ? "案件の見積書です" : `ログ${index}`;
      messages.push(message(String(index + 1), 7, "佐藤", body, 1_700_000_000 + index, 1));
    }
    save(db, dev.roomId, messages);
    const started = performance.now();
    const result = searchMessages(db, ask("見積書"));
    expect(result.hits.map((hit) => hit.messageId)).toEqual(["7778"]);
    expect(performance.now() - started).toBeLessThan(500);
  }, 20_000);
});

function ask(text: string): SearchRequest {
  return { query: text, roomId: null, accountId: null };
}

function account(id: number): AccountId {
  return message("brand", id, "名前", "本文", 1).account.accountId;
}

function bodies(result: { hits: { body: string }[] }): string[] {
  return result.hits.map((hit) => hit.body);
}

function hitText(result: { hits: { body: string; spans: { text: string; hit: boolean }[] }[] }, body: string): boolean {
  return result.hits.some((hit) => hit.body === body && hit.spans.some((span) => span.hit && span.text === "見積"));
}

function save(db: SqlDb, roomId: RoomId, messages: IncomingMessage[]): void {
  const accounts = new Map(messages.map((item) => [item.account.accountId, item.account]));
  commitRoomBatch(db, {
    roomId,
    accounts: [...accounts.values()],
    messages: messages.map((item) => ({
      roomId,
      messageId: item.messageId,
      accountId: item.account.accountId,
      body: item.body,
      normalizedBody: normalize(item.body),
      sendTime: item.sendTime,
      updateTime: item.updateTime,
    })),
    sync: { roomId, lastSyncedUpdateTime: unix(10), lastSyncedAt: unix(10), hasGap: false },
  });
}
