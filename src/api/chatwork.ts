import { parseMe, parseMessages, parseRooms } from "../domain/parse.js";
import { readRateLimit } from "../domain/sync.js";
import { BoundaryError, TOKEN_HEADER, type AccountId, type FetchResult, type IncomingMessage, type RateLimit, type Room, type RoomId } from "../domain/types.js";

const ROOMS_URL = "https://api.chatwork.com/v2/rooms";
const ME_URL = "https://api.chatwork.com/v2/me";

export async function fetchMe(token: string, fetchImpl: typeof fetch = fetch): Promise<FetchResult<{ accountId: AccountId; name: string }>> {
  const http = await getJson(token, ME_URL, fetchImpl);
  if (http.status !== 200) return { ok: false, status: http.status, rate: http.rate };
  return { ok: true, data: parseMe(http.body), rate: http.rate };
}

export async function fetchRooms(token: string, fetchImpl: typeof fetch = fetch): Promise<FetchResult<Room[]>> {
  const http = await getJson(token, ROOMS_URL, fetchImpl);
  if (http.status !== 200) return { ok: false, status: http.status, rate: http.rate };
  return { ok: true, data: parseRooms(http.body), rate: http.rate };
}

export async function fetchRoomMessages(
  token: string,
  roomId: RoomId,
  force: 0 | 1,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchResult<IncomingMessage[]>> {
  const http = await getJson(token, messagesUrl(roomId, force), fetchImpl);
  if (http.status === 204) return { ok: true, data: [], rate: http.rate };
  if (http.status !== 200) return { ok: false, status: http.status, rate: http.rate };
  return { ok: true, data: parseMessages(http.body), rate: http.rate };
}

function messagesUrl(roomId: RoomId, force: 0 | 1): string {
  return `https://api.chatwork.com/v2/rooms/${roomId}/messages?force=${force}`;
}

async function getJson(token: string, url: string, fetchImpl: typeof fetch): Promise<{ status: number; rate: RateLimit; body: unknown }> {
  const parsed = new URL(url);
  if (parsed.origin !== "https://api.chatwork.com" || !parsed.pathname.startsWith("/v2/")) {
    throw new BoundaryError("api", "url");
  }
  const response = await fetchImpl(url, {
    method: "GET",
    redirect: "manual",
    headers: { [TOKEN_HEADER]: token },
  });
  const rate = readRateLimit(response.headers);
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    return { status: response.status === 0 ? 302 : response.status, rate, body: null };
  }
  if (response.status === 204) return { status: 204, rate, body: null };
  const text = await response.text();
  if (response.status !== 200) return { status: response.status, rate, body: null };
  try {
    const body: unknown = JSON.parse(text);
    return { status: 200, rate, body };
  } catch {
    throw new BoundaryError("parse", "json");
  }
}
