import { parseMessage, parseRoom } from "../src/domain/parse.js";
import { isUnixSeconds, type IncomingMessage, type Room, type UnixSeconds } from "../src/domain/types.js";

export function unix(value: number): UnixSeconds {
  if (!isUnixSeconds(value)) throw new Error(`not a timestamp: ${value}`);
  return value;
}

export function room(id: number, name: string, lastUpdateTime: number): Room {
  return parseRoom({
    room_id: id,
    name,
    type: "group",
    icon_path: "",
    last_update_time: lastUpdateTime,
  });
}

export function message(
  id: string,
  accountId: number,
  name: string,
  body: string,
  sendTime: number,
  updateTime = 0,
): IncomingMessage {
  return parseMessage({
    message_id: id,
    account: { account_id: accountId, name, avatar_image_url: "" },
    body,
    send_time: sendTime,
    update_time: updateTime,
  });
}
