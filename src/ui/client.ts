import { BoundaryError } from "../domain/types.js";
import { parseUiResponse } from "../domain/parse.js";
import type { UiRequest, UiResponse } from "../domain/types.js";

export async function call(request: UiRequest): Promise<UiResponse> {
  try {
    const response: unknown = await chrome.runtime.sendMessage(request);
    return parseUiResponse(response);
  } catch (error) {
    if (error instanceof BoundaryError) return { kind: "error", message: "応答を解釈できませんでした。" };
    return { kind: "error", message: "拡張機能と通信できませんでした。" };
  }
}
