const worker = new Worker(new URL("../db/worker.ts", import.meta.url), { type: "module" });

let port: chrome.runtime.Port | null = null;

function connect(): void {
  if (port !== null) return;
  port = chrome.runtime.connect({ name: "db" });
  port.onMessage.addListener((message) => {
    worker.postMessage(message);
  });
  port.onDisconnect.addListener(() => {
    port = null;
    try {
      connect();
    } catch {
      return;
    }
  });
}

worker.onmessage = (event: MessageEvent<unknown>) => {
  port?.postMessage(event.data);
};

connect();
