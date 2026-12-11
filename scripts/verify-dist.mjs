import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = "dist";
const files = walk(root);
const manifestPath = join(root, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const permissions = ["alarms", "storage", "offscreen", "unlimitedStorage"];

assert(manifest.manifest_version === 3, "manifest_version");
assert(same(manifest.permissions, permissions), `permissions ${JSON.stringify(manifest.permissions)}`);
assert(same(manifest.host_permissions, ["https://api.chatwork.com/*"]), "host_permissions");
assert(manifest.background?.service_worker === "sw.js", "service_worker");
assert(manifest.background?.type === "module", "service worker module");
assert(String(manifest.content_security_policy?.extension_pages).includes("wasm-unsafe-eval"), "csp");
assert(manifest.content_scripts === undefined, "no content scripts");
assert(files.includes("dist/sw.js"), "sw.js");
assert(files.includes("dist/offscreen.html"), "offscreen.html");
assert(files.includes("dist/app.html"), "app.html");
assert(files.some((file) => file.endsWith(".wasm")), "sqlite wasm");
assert(files.includes("dist/sqlite3.wasm"), "sqlite3.wasm at extension root");

const sources = files.filter((file) => file.endsWith(".js")).map((file) => readFileSync(file, "utf8"));
assert(sources.some((source) => source.includes("installOpfsSAHPoolVfs")), "opfs sahpool owner");
assert(sources.some((source) => source.includes("x-chatworktoken")), "chatwork token header");
assert(readFileSync("dist/sw.js", "utf8").includes("alarms"), "alarm registration");
assert(readFileSync("dist/offscreen.html", "utf8").includes("script"), "offscreen script");

console.log(`dist ok: ${files.length} files, wasm ${files.filter((file) => file.endsWith(".wasm")).join(", ")}`);

function walk(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...walk(path));
    else found.push(path);
  }
  return found;
}

function same(left, right) {
  return Array.isArray(left) && left.length === right.length && right.every((item) => left.includes(item));
}

function assert(condition, label) {
  if (!condition) throw new Error(`dist check failed: ${label}`);
}
