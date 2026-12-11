import { createSignal, For, Show } from "solid-js";
import { optionalAccountId, optionalRoomId } from "../domain/parse.js";
import type { AccountChoice, ContextPage, RoomChoice, SearchHit, SearchResult, UnixSeconds } from "../domain/types.js";
import { call } from "./client.js";

export function Search() {
  const [query, setQuery] = createSignal("");
  const [roomValue, setRoomValue] = createSignal("");
  const [accountValue, setAccountValue] = createSignal("");
  const [rooms, setRooms] = createSignal<RoomChoice[]>([]);
  const [accounts, setAccounts] = createSignal<AccountChoice[]>([]);
  const [result, setResult] = createSignal<SearchResult | null>(null);
  const [context, setContext] = createSignal<ContextPage | null>(null);
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);

  void call({ kind: "filters" }).then((response) => {
    if (response.kind !== "filters") return;
    setRooms(response.rooms);
    setAccounts(response.accounts);
  });

  async function onSubmit(event: SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setContext(null);
    try {
      const response = await call({
        kind: "search",
        query: query(),
        roomId: optionalRoomId(roomValue() === "" ? null : Number(roomValue())),
        accountId: optionalAccountId(accountValue() === "" ? null : Number(accountValue())),
      });
      if (response.kind === "search") setResult(response.result);
      else setError(response.kind === "error" ? response.message : "検索結果を取得できませんでした。");
    } catch (error) {
      setError(error instanceof Error ? error.message : "検索できませんでした。");
    } finally {
      setBusy(false);
    }
  }

  async function openHit(hit: SearchHit) {
    const response = await call({ kind: "context", roomId: hit.roomId, messageId: hit.messageId });
    if (response.kind === "context") setContext(response.page);
    else setError(response.kind === "error" ? response.message : "前後のメッセージを取得できませんでした。");
  }

  return (
    <main>
      <form class="filters" onSubmit={(event) => void onSubmit(event)}>
        <label>
          キーワード
          <input value={query()} onInput={(event) => setQuery(inputValue(event))} placeholder="見積 送付" />
        </label>
        <label>
          ルーム
          <select value={roomValue()} onChange={(event) => setRoomValue(selectValue(event))}>
            <option value="">すべてのルーム</option>
            <For each={rooms()}>{(room) => <option value={String(room.roomId)}>{room.hasGap ? `${room.name}（未取得あり）` : room.name}</option>}</For>
          </select>
        </label>
        <label>
          送信者
          <select value={accountValue()} onChange={(event) => setAccountValue(selectValue(event))}>
            <option value="">すべての送信者</option>
            <For each={accounts()}>{(account) => <option value={String(account.accountId)}>{account.name}</option>}</For>
          </select>
        </label>
        <button type="submit" disabled={busy()}>
          検索
        </button>
      </form>
      <Show when={error() !== ""}>
        <p class="error">{error()}</p>
      </Show>
      <Show when={result()} keyed>
        {(current) => (
          <section>
            <p class="meta">
              {current.hits.length} 件 / {current.elapsedMs} ms
            </p>
            <Show when={current.hits.length === 0}>
              <p>該当するメッセージはありません。</p>
            </Show>
            <ul class="hits">
              <For each={current.hits}>
                {(hit) => (
                  <li>
                    <button type="button" class="hit" onClick={() => void openHit(hit)}>
                      <span class="who">
                        {hit.roomName} / {hit.accountName} / {formatTime(hit.sendTime)}
                      </span>
                      <span class="snippet">
                        <For each={hit.spans}>{(span) => <Show when={span.hit} fallback={span.text}><mark>{span.text}</mark></Show>}</For>
                      </span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </section>
        )}
      </Show>
      <Show when={context()} keyed>
        {(page) => (
          <section class="context">
            <header>
              <h2>{page.roomName} の前後</h2>
              <button type="button" onClick={() => setContext(null)}>
                閉じる
              </button>
            </header>
            <For each={page.messages}>
              {(item) => (
                <article class={item.target ? "target" : ""}>
                  <p class="who">
                    {item.accountName} / {formatTime(item.sendTime)}
                  </p>
                  <p class="body">{item.body}</p>
                </article>
              )}
            </For>
          </section>
        )}
      </Show>
    </main>
  );
}

function inputValue(event: InputEvent): string {
  const target = event.currentTarget;
  return target instanceof HTMLInputElement ? target.value : "";
}

function selectValue(event: Event): string {
  const target = event.currentTarget;
  return target instanceof HTMLSelectElement ? target.value : "";
}

function formatTime(seconds: UnixSeconds): string {
  return new Date(seconds * 1000).toLocaleString("ja-JP", { hour12: false });
}
