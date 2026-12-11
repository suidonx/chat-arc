import { createSignal, Show } from "solid-js";
import { Search } from "./search.js";
import { Settings } from "./settings.js";

export function App() {
  const [page, setPage] = createSignal<"search" | "settings">("search");
  return (
    <div class="app">
      <header class="top">
        <h1>Chatwork Archive</h1>
        <nav>
          <button type="button" class={page() === "search" ? "active" : ""} onClick={() => setPage("search")}>
            検索
          </button>
          <button type="button" class={page() === "settings" ? "active" : ""} onClick={() => setPage("settings")}>
            設定
          </button>
        </nav>
      </header>
      <Show when={page() === "search"} fallback={<Settings />}>
        <Search />
      </Show>
    </div>
  );
}
