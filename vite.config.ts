import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import solidPlugin from "@solidjs/vite-plugin";
import { defineConfig, type Plugin } from "vite";

function sqliteWasm(): Plugin {
  const wasmPath = fileURLToPath(import.meta.resolve("@sqlite.org/sqlite-wasm/sqlite3.wasm"));
  return {
    name: "sqlite-wasm",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "sqlite3.wasm",
        source: readFileSync(wasmPath),
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [solidPlugin(), sqliteWasm()],
  worker: { format: "es" },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    modulePreload: false,
    target: "es2022",
    rollupOptions: {
      input: {
        app: fileURLToPath(new URL("./app.html", import.meta.url)),
        offscreen: fileURLToPath(new URL("./offscreen.html", import.meta.url)),
        sw: fileURLToPath(new URL("./src/background/sw.ts", import.meta.url)),
      },
      output: {
        entryFileNames(chunk) {
          return chunk.name === "sw" ? "sw.js" : "assets/[name]-[hash].js";
        },
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames(asset) {
          if (asset.names.includes("sqlite3.wasm")) return "sqlite3.wasm";
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
});
