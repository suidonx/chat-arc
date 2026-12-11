import { createSignal, Show } from "solid-js";
import { decodeBase64 } from "../domain/bytes.js";
import { parseStoredToken } from "../domain/parse.js";
import { TOKEN_KEY, type SyncReport, type UnixSeconds } from "../domain/types.js";
import { call } from "./client.js";

export function Settings() {
  const [token, setToken] = createSignal("");
  const [saved, setSaved] = createSignal(false);
  const [note, setNote] = createSignal("");
  const [report, setReport] = createSignal<SyncReport | null>(null);
  const [busy, setBusy] = createSignal(false);

  void chrome.storage.local.get(TOKEN_KEY).then((stored) => {
    setSaved(parseStoredToken(stored[TOKEN_KEY]) !== null);
  });
  void call({ kind: "sync:status" }).then((response) => {
    if (response.kind === "sync") setReport(response.report);
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    const value = token().trim();
    if (value.length === 0) {
      setNote("トークンを入力してください。");
      return;
    }
    await chrome.storage.local.set({ [TOKEN_KEY]: value });
    setToken("");
    setSaved(true);
    setNote("トークンをこのブラウザに保存しました。");
  }

  async function clearToken() {
    await chrome.storage.local.remove(TOKEN_KEY);
    setSaved(false);
    setToken("");
    setNote("トークンを削除しました。");
  }

  async function testConnection() {
    setBusy(true);
    const response = await call({ kind: "me:check" });
    setBusy(false);
    setNote(response.kind === "me" ? `${response.name} として接続できました。` : response.kind === "error" ? response.message : "接続できませんでした。");
  }

  async function syncNow() {
    setBusy(true);
    const response = await call({ kind: "sync:run" });
    setBusy(false);
    if (response.kind === "sync") {
      setReport(response.report);
      setNote("");
      return;
    }
    setNote(response.kind === "error" ? response.message : "同期できませんでした。");
  }

  async function exportDb() {
    setBusy(true);
    const response = await call({ kind: "export" });
    setBusy(false);
    if (response.kind !== "export") {
      setNote(response.kind === "error" ? response.message : "書き出せませんでした。");
      return;
    }
    const bytes = decodeBase64(response.base64);
    const copy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(copy).set(bytes);
    const blob = new Blob([copy], { type: "application/vnd.sqlite3" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "chatwork-archive.sqlite";
    link.click();
    URL.revokeObjectURL(url);
    setNote("chatwork-archive.sqlite をダウンロードしました。");
  }

  return (
    <main class="settings">
      <form onSubmit={(event) => void save(event)}>
        <label>
          APIトークン
          <input
            type="password"
            autocomplete="off"
            value={token()}
            onInput={(event) => setToken(inputValue(event))}
            placeholder={saved() ? "保存済み。差し替えるときだけ入力" : "Chatwork の API トークン"}
          />
        </label>
        <div class="actions">
          <button type="submit">保存</button>
          <button type="button" onClick={() => void clearToken()}>
            削除
          </button>
          <button type="button" disabled={busy()} onClick={() => void testConnection()}>
            接続テスト
          </button>
        </div>
      </form>
      <p class="hint">
        トークンは Chatwork のサービス連携で発行します。このブラウザの chrome.storage.local にだけ保存し、api.chatwork.com への GET 以外には送りません。
      </p>
      <section>
        <h2>同期</h2>
        <p>{reportText(report())}</p>
        <div class="actions">
          <button type="button" disabled={busy()} onClick={() => void syncNow()}>
            今すぐ同期
          </button>
          <button type="button" disabled={busy()} onClick={() => void exportDb()}>
            バックアップを書き出す
          </button>
        </div>
        <p class="hint">5 分ごとに自動で同期します。拡張機能を削除すると保存したメッセージも消えるので、残したい履歴は .sqlite ファイルを書き出してください。</p>
      </section>
      <Show when={note() !== ""}>
        <p class="note">{note()}</p>
      </Show>
    </main>
  );
}

function inputValue(event: InputEvent): string {
  const target = event.currentTarget;
  return target instanceof HTMLInputElement ? target.value : "";
}

function reportText(report: SyncReport | null): string {
  if (report === null) return "まだ同期していません。";
  const when = formatTime(report.at);
  switch (report.kind) {
    case "completed":
      return `${when} に同期しました。${report.roomsFetched} ルームから ${report.messagesWritten} 件を保存しました。`;
    case "paused":
      return `${when} にレート制限で中断しました。残り ${report.roomsLeft} ルームは次の同期で続きます。${report.resetAt === null ? "" : ` リセット見込みは ${formatTime(report.resetAt)} です。`}`;
    case "no_token":
      return "APIトークンが未設定です。";
    case "error":
      return `${when} の同期でエラーになりました。${report.message}`;
    default: {
      const unreachable: never = report;
      return unreachable;
    }
  }
}

function formatTime(seconds: UnixSeconds): string {
  return new Date(seconds * 1000).toLocaleString("ja-JP", { hour12: false });
}
