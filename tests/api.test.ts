import { describe, expect, it } from "vitest";
import { fetchMe, fetchRoomMessages, fetchRooms } from "../src/api/chatwork.js";
import { parseStoredToken, parseUiRequest } from "../src/domain/parse.js";
import { BoundaryError, TOKEN_HEADER } from "../src/domain/types.js";
import { room } from "./fixtures.js";

describe("Chatwork API boundary", () => {
  it("sends the token only to api.chatwork.com and reads the rate-limit headers", async () => {
    const token = "cw-token-value";
    const seen: { url: string; method: string; token: string | null; redirect: string | undefined }[] = [];
    const fetchImpl: typeof fetch = (input, init) => {
      const headers = new Headers(init?.headers);
      seen.push({
        url: String(input),
        method: init?.method ?? "",
        token: headers.get(TOKEN_HEADER),
        redirect: init?.redirect,
      });
      return Promise.resolve(
        new Response(JSON.stringify([{ room_id: 4, name: "開発", type: "group", icon_path: "", last_update_time: 10 }]), {
          status: 200,
          headers: { "X-RateLimit-Remaining": "12", "X-RateLimit-Reset": "1700000200" },
        }),
      );
    };

    const listed = await fetchRooms(token, fetchImpl);
    expect(seen).toEqual([
      {
        url: "https://api.chatwork.com/v2/rooms",
        method: "GET",
        token,
        redirect: "manual",
      },
    ]);
    expect(String(seen[0]?.url)).not.toContain(token);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.data).toEqual([room(4, "開発", 10)]);
      expect(listed.rate).toEqual({ remaining: 12, resetAt: 1_700_000_200 });
    }
  });

  it("treats 204 as an empty diff and refuses a redirect", async () => {
    const dev = room(8, "開発", 10);
    const empty = await fetchRoomMessages("token", dev.roomId, 0, () => Promise.resolve(new Response(null, { status: 204 })));
    expect(empty).toMatchObject({ ok: true, data: [] });

    const redirected = await fetchRoomMessages("token", dev.roomId, 1, () =>
      Promise.resolve(new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } })),
    );
    expect(redirected.ok).toBe(false);
  });

  it("parses a message page and reports an invalid token", async () => {
    const dev = room(8, "開発", 10);
    const page = await fetchRoomMessages("token", dev.roomId, 1, () =>
      Promise.resolve(
        new Response(
          JSON.stringify([
            {
              message_id: "15",
              account: { account_id: 3, name: "山田", avatar_image_url: "https://example.test/a.png" },
              body: "見積",
              send_time: 20,
              update_time: 0,
            },
          ]),
          { status: 200 },
        ),
      ),
    );
    expect(page.ok).toBe(true);
    if (page.ok) {
      expect(page.data[0]?.body).toBe("見積");
      expect(page.data[0]?.account).toMatchObject({ name: "山田", avatarUrl: "https://example.test/a.png" });
    }

    const denied = await fetchMe("token", () => Promise.resolve(new Response("no", { status: 401 })));
    expect(denied).toMatchObject({ ok: false, status: 401 });
  });
});

describe("stored token and UI requests", () => {
  it("keeps only a non-empty token string", () => {
    expect(parseStoredToken("  abc  ")).toBe("abc");
    expect(parseStoredToken("")).toBeNull();
    expect(parseStoredToken(15)).toBeNull();
    expect(parseStoredToken(null)).toBeNull();
  });

  it("rejects a request that is not one of the extension commands", () => {
    expect(parseUiRequest({ kind: "search", query: "見積", roomId: null, accountId: 4 })).toMatchObject({
      kind: "search",
      query: "見積",
      accountId: 4,
    });
    expect(() => parseUiRequest({ kind: "sync:run", token: "secret" })).not.toThrow();
    expect(() => parseUiRequest({ kind: "post", path: "/rooms" })).toThrow(BoundaryError);
  });
});
