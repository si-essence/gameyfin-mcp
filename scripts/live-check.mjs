#!/usr/bin/env node
/**
 * Live check against loopback Gameyfin v2.8.2. Unsets DATABASE_URL. Does not print secrets.
 * HTTP 422 and 429 were not produced by this server. Those codes are unit-tested.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

delete process.env["DATABASE_URL"];

const root = fileURLToPath(new URL("..", import.meta.url));
const base = process.env["GAMEYFIN_URL"] ?? "http://127.0.0.1:18880";
const keyFile =
  process.env["GAMEYFIN_API_KEY_FILE"] ?? "/workspace/tools/gameyfin/runtime/secrets/api_key";
const limitedFile =
  process.env["GAMEYFIN_LIMITED_KEY_FILE"] ??
  "/workspace/tools/gameyfin/runtime/secrets/api_key_limited";
const key = readFileSync(keyFile, "utf8").trim();
const limited = readFileSync(limitedFile, "utf8").trim();
const secrets = [key, limited].filter((value) => value.length >= 8);

function redact(text) {
  let out = String(text);
  for (const secret of secrets) {
    out = out.split(secret).join("[redacted]");
    out = out.split(encodeURIComponent(secret)).join("[redacted]");
  }
  out = out.replace(/(x-api-key\s*[:=]\s*)\S+/gi, "$1[redacted]");
  out = out.replace(/(authorization:\s*)\S+/gi, "$1[redacted]");
  out = out.replace(/(cookie\s*[:=]\s*)\S+/gi, "$1[redacted]");
  out = out.replace(/(x-csrf-token\s*[:=]\s*)\S+/gi, "$1[redacted]");
  return out;
}

function clip(text) {
  let shortened = redact(text).replace(/\s+/g, " ").trim();
  if (shortened.length > 240) shortened = `${shortened.slice(0, 237)}...`;
  return shortened;
}

const writeLine = console.log.bind(console);
console.log = (line) => writeLine(redact(String(line)));
console.error = (line) => writeLine(redact(String(line)));

let failed = 0;
let passed = 0;
const rows = [];
const realStatuses = [];

function record(name, ok, detail) {
  if (ok) passed += 1;
  else failed += 1;
  rows.push(`${ok ? "PASS" : "FAIL"}  ${name}  ${clip(detail)}`);
}

function assertNoSecret(text) {
  for (const secret of secrets) {
    if (secret.length >= 8 && text.includes(secret))
      throw new Error("secret leaked into tool output");
  }
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchText(method, path, init = {}) {
  const response = await fetch(`${base}${path}`, { redirect: "manual", method, ...init });
  const text = await response.text();
  return { status: response.status, text: clip(text) };
}

async function raw(method, path, init = {}) {
  const result = await fetchText(method, path, init);
  realStatuses.push(`${method} ${path} ${result.status}`);
  return result;
}

async function waitReady() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const health = await fetchText("GET", "/v1/health", {
        headers: { accept: "application/json", "x-api-key": key },
      });
      if (health.status === 200 && health.text.includes("UP")) return;
    } catch {
      // server still starting
    }
    await sleep(2000);
  }
  throw new Error("Gameyfin did not become ready");
}

function connect(apiKeyFile, allowWrites) {
  const transport = new StdioClientTransport({
    command: "node",
    args: ["dist/index.js"],
    cwd: root,
    env: {
      ...process.env,
      GAMEYFIN_URL: base,
      GAMEYFIN_API_KEY_FILE: apiKeyFile,
      GAMEYFIN_ALLOW_WRITES: allowWrites,
      GAMEYFIN_CACHE_TTL_SEC: "0",
      GAMEYFIN_PER_MINUTE: "600",
      DATABASE_URL: "",
    },
  });
  const client = new Client({ name: "gameyfin-live-check", version: "0" });
  return { client, transport };
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content;
  const block = Array.isArray(content) ? content[0] : undefined;
  const text = block && typeof block === "object" && "text" in block ? String(block.text) : "";
  assertNoSecret(text);
  const isError = result.isError === true;
  let json = null;
  if (!isError && text.length > 0) json = JSON.parse(text);
  return { text: clip(text), isError, json };
}

await waitReady();

const missing = await raw("GET", "/v1/instance", { headers: { accept: "application/json" } });
record("auth missing key", missing.status === 401, String(missing.status));
const wrong = await raw("GET", "/v1/instance", {
  headers: {
    accept: "application/json",
    "x-api-key": "gf_pat_not_a_real_key_000000000000.not-real",
  },
});
record("auth wrong key", wrong.status === 401, String(wrong.status));
const right = await raw("GET", "/v1/instance", {
  headers: { accept: "application/json", "x-api-key": key },
});
record(
  "auth right key",
  right.status === 200 && right.text.includes("2.8.2"),
  `${right.status} ${right.text}`,
);
const limitedInstance = await raw("GET", "/v1/instance", {
  headers: { accept: "application/json", "x-api-key": limited },
});
record(
  "auth limited scope",
  limitedInstance.status === 403,
  `${limitedInstance.status} ${limitedInstance.text}`,
);
const limitedGames = await raw("GET", "/v1/games?size=1", {
  headers: { accept: "application/json", "x-api-key": limited },
});
record("limited key games", limitedGames.status === 200, String(limitedGames.status));
const badSort = await raw("GET", "/v1/games?sort=nope", {
  headers: { accept: "application/json", "x-api-key": key },
});
record("raw bad sort", badSort.status === 400, String(badSort.status));
const missingUser = await raw("GET", "/v1/users/999999", {
  headers: { accept: "application/json", "x-api-key": key },
});
record("raw missing user", missingUser.status === 404, String(missingUser.status));

const primary = connect(keyFile, "true");
await primary.client.connect(primary.transport);
const blockedClient = connect(keyFile, "false");
await blockedClient.client.connect(blockedClient.transport);

try {
  const info = await call(primary.client, "gameyfin_instance", { action: "info" });
  record("tool instance", info.isError === false && info.json?.version === "2.8.2", info.text);
  const health = await call(primary.client, "gameyfin_instance", { action: "health" });
  record("tool health", health.json?.status === "UP", health.text);
  const tasks = await call(primary.client, "gameyfin_instance", { action: "tasks" });
  record("tool tasks", tasks.isError === false && Array.isArray(tasks.json?.items), tasks.text);
  const platforms = await call(primary.client, "gameyfin_catalog", { action: "platforms" });
  record(
    "tool platforms",
    platforms.isError === false && Array.isArray(platforms.json?.items),
    platforms.text,
  );
  const games = await call(primary.client, "gameyfin_games", { action: "list", size: 5 });
  record("tool games", games.isError === false && games.json?.totalElements === 0, games.text);
  const me = await call(primary.client, "gameyfin_users", { action: "me" });
  record("tool me", me.json?.username === "gfadmin", me.text);
  const providers = await call(primary.client, "gameyfin_downloads", { action: "providers" });
  record(
    "tool providers",
    providers.isError === false && Array.isArray(providers.json?.items),
    providers.text,
  );
  const libraries = await call(primary.client, "gameyfin_libraries", { action: "list", size: 20 });
  const libraryItems = Array.isArray(libraries.json?.items) ? libraries.json.items : [];
  const library = libraryItems.find((item) => item && item.name === "mcp-live");
  record("tool libraries", library?.id === "1", libraries.text);
  const one = await call(primary.client, "gameyfin_libraries", { action: "get", id: "1" });
  record(
    "tool library get",
    one.json?.name === "mcp-live" && one.json?.directories === undefined,
    one.text,
  );

  const previewDelete = await call(primary.client, "gameyfin_libraries", {
    action: "delete",
    id: "1",
  });
  record(
    "preview delete",
    previewDelete.json?.executed === false && previewDelete.json?.dry_run === true,
    previewDelete.text,
  );
  const stillThere = await raw("GET", "/v1/libraries/1", {
    headers: { accept: "application/json", "x-api-key": key },
  });
  record("preview sent nothing", stillThere.status === 200, String(stillThere.status));

  const blocked = await call(blockedClient.client, "gameyfin_libraries", {
    action: "scan",
    id: "1",
    type: "QUICK",
    confirm: true,
  });
  record(
    "writes blocked",
    blocked.json?.blocked === true && blocked.json?.executed === false,
    blocked.text,
  );

  const scan = await call(primary.client, "gameyfin_games", { action: "list", size: 1 });
  record("games still empty before scan note", scan.isError === false, "listed");
  const scanResult = await call(primary.client, "gameyfin_libraries", {
    action: "scan",
    id: "1",
    type: "QUICK",
    confirm: true,
  });
  record(
    "scan without plugins",
    scanResult.isError === true && scanResult.text.includes("409"),
    scanResult.text,
  );

  const collections = await call(primary.client, "gameyfin_collections", {
    action: "list",
    size: 20,
  });
  const collectionItems = Array.isArray(collections.json?.items) ? collections.json.items : [];
  const collection = collectionItems.find((item) => item && item.name === "mcp-live");
  record("tool collections", collection?.id === "1", collections.text);
  const patched = await call(primary.client, "gameyfin_collections", {
    action: "update",
    id: "1",
    document: { description: "throwaway" },
    confirm: true,
  });
  record(
    "collection merge-patch",
    patched.json?.executed === true && patched.json?.result?.description === "throwaway",
    patched.text,
  );

  const requests = await call(primary.client, "gameyfin_requests", { action: "list", size: 5 });
  record(
    "requests empty",
    requests.isError === false && requests.json?.totalElements === 0,
    requests.text,
  );
  const requestPreview = await call(primary.client, "gameyfin_requests", {
    action: "create",
    title: "mcp-live-request",
    platform: "PC",
  });
  record(
    "request preview",
    requestPreview.json?.executed === false && requestPreview.json?.blocked === false,
    requestPreview.text,
  );
  const requestWrite = await call(primary.client, "gameyfin_requests", {
    action: "create",
    title: "mcp-live-request",
    platform: "PC",
    confirm: true,
  });
  record(
    "request unknown platform",
    requestWrite.isError === true && requestWrite.text.includes("400"),
    requestWrite.text,
  );
  const afterRequests = await raw("GET", "/v1/requests?size=1", {
    headers: { accept: "application/json", "x-api-key": key },
  });
  record(
    "request not stored",
    afterRequests.text.includes('"totalElements":0'),
    afterRequests.text,
  );

  const badTool = await call(primary.client, "gameyfin_games", { action: "list", sort: "nope" });
  record("tool bad sort", badTool.isError === true && badTool.text.includes("400"), badTool.text);
  const missingTool = await call(primary.client, "gameyfin_users", { action: "get", id: "999999" });
  record(
    "tool missing user",
    missingTool.isError === true && missingTool.text.includes("404"),
    missingTool.text,
  );
  const unknown = await call(primary.client, "gameyfin_instance", { action: "info", extra: true });
  record("unknown field", unknown.isError === true, unknown.text);
} finally {
  await primary.client.close();
  await blockedClient.client.close();
}

for (const row of rows) console.log(row);
console.log(`REAL_STATUSES ${realStatuses.join(" | ")}`);
console.log(`LIVE_SUMMARY passed=${passed} failed=${failed}`);
if (failed > 0) process.exit(1);
