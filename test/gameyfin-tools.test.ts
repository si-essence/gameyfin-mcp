import { describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { OPERATIONS, type Operation } from "../src/operations.js";
import { WRITES_DISABLED } from "../src/write-gate.js";
import { API_KEY, jsonFetch, jsonResponse, runtimeFor } from "./harness.js";
import { connectServer } from "./mcp.js";
import { readToolText } from "./result.js";

const TOOL_NAMES = [
  "gameyfin_catalog",
  "gameyfin_collections",
  "gameyfin_downloads",
  "gameyfin_games",
  "gameyfin_instance",
  "gameyfin_libraries",
  "gameyfin_requests",
  "gameyfin_users",
];
const WRITE_TOOLS = new Set(
  OPERATIONS.filter((operation) => operation.write).map((operation) => operation.tool),
);
const WRITES = OPERATIONS.filter((operation) => operation.write);

function sample(field: { name: string; type: string }): unknown {
  if (field.name === "page") return 0;
  if (field.name === "size") return 1;
  if (field.name === "gameId") return "2";
  if (field.name === "username") return "gfadmin";
  if (field.type === "int") return 1;
  if (field.type === "bool") return false;
  if (field.type === "string_list") return ["PC"];
  if (field.type === "directories") return [{ internalPath: "/library/demo" }];
  if (field.type === "document") return { title: "Demo" };
  if (field.type === "status") return "PENDING";
  if (field.type === "scan_type") return "QUICK";
  if (field.name === "platform") return "PC";
  if (field.name === "title" || field.name === "name") return "Demo Title";
  return "1";
}

function requiredArgs(operation: Operation): Record<string, unknown> {
  const args: Record<string, unknown> = { action: operation.action };
  for (const field of [...operation.fields, ...operation.bodyFields]) {
    if (!field.required) continue;
    args[field.name] = sample(field);
  }
  return args;
}

async function withClient(
  fetchImpl: typeof fetch,
  extra: NodeJS.ProcessEnv,
  run: (client: Client) => Promise<void>,
): Promise<void> {
  const runtime = runtimeFor(fetchImpl, extra);
  const connected = await connectServer(runtime);
  try {
    await run(connected.client);
  } finally {
    await connected.close();
  }
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean; json: Record<string, unknown> | null }> {
  const result = readToolText(await client.callTool({ name, arguments: args }));
  expect(result.text).not.toContain(API_KEY);
  expect(result.text).not.toContain(encodeURIComponent(API_KEY));
  if (result.isError) return { ...result, json: null };
  return { ...result, json: JSON.parse(result.text) as Record<string, unknown> };
}

describe("gameyfin tools", () => {
  it("publishes every tool with confirm only on tools that write", async () => {
    const { fetchImpl } = jsonFetch(() => jsonResponse({ ok: true }));
    await withClient(fetchImpl, {}, async (client) => {
      const listed = await client.listTools();
      const names = listed.tools.map((tool) => tool.name).sort();
      expect(names).toEqual(TOOL_NAMES);
      for (const tool of listed.tools) {
        expect((tool.description ?? "").trim().length).toBeGreaterThan(40);
        const schema = JSON.stringify(tool.inputSchema);
        expect(schema).toContain("action");
        if (WRITE_TOOLS.has(tool.name)) expect(schema).toContain("confirm");
        else expect(schema).not.toContain("confirm");
      }
    });
  });

  it("reads instance info with X-API-Key and no request body", async () => {
    const { fetchImpl, calls } = jsonFetch((captured) => {
      expect(captured.apiKey).toBe(API_KEY);
      expect(captured.redirect).toBe("manual");
      expect(captured.url).toBe("https://gameyfin.test/v1/instance");
      return jsonResponse({ version: "2.8.2" });
    });
    await withClient(fetchImpl, {}, async (client) => {
      const info = await call(client, "gameyfin_instance", { action: "info" });
      expect(info.json).toMatchObject({ version: "2.8.2" });
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("GET");
  });

  it("rejects unknown fields, the string true, and fields from another action", async () => {
    const { fetchImpl, calls } = jsonFetch(() => jsonResponse({ ok: true }));
    await withClient(fetchImpl, {}, async (client) => {
      const unknown = await call(client, "gameyfin_instance", { action: "info", extra: 1 });
      expect(unknown.isError).toBe(true);
      expect(unknown.text.toLowerCase()).toMatch(/input|extra/);
      const foreign = await call(client, "gameyfin_games", { action: "list", document: { a: 1 } });
      expect(foreign.isError).toBe(true);
      const confirm = await call(client, "gameyfin_games", {
        action: "delete",
        id: "1",
        confirm: "true",
      });
      expect(confirm.isError).toBe(true);
    });
    expect(calls).toHaveLength(0);
  });

  it("runs the full write gate matrix with zero HTTP on previews", async () => {
    const { fetchImpl, calls } = jsonFetch((captured) => {
      expect(captured.apiKey).toBe(API_KEY);
      if (captured.method === "PATCH" && captured.url.includes("/v1/games/")) {
        expect(captured.contentType).toBe("application/merge-patch+json");
      }
      if (captured.url.endsWith("/v1/requests/1/status") && captured.body !== undefined) {
        const body = captured.body as { status?: string };
        expect(["PENDING", "APPROVED", "REJECTED"]).toContain(body.status);
      }
      return jsonResponse({ ok: true, status: 200 });
    });
    await withClient(fetchImpl, { GAMEYFIN_ALLOW_WRITES: "false" }, async (client) => {
      for (const operation of WRITES) {
        const args = requiredArgs(operation);
        const preview = await call(client, operation.tool, args);
        expect(preview.isError).toBe(false);
        expect(preview.json).toMatchObject({ executed: false, dry_run: true, blocked: false });
        const blocked = await call(client, operation.tool, { ...args, confirm: true });
        expect(blocked.json).toMatchObject({
          executed: false,
          dry_run: true,
          blocked: true,
          reason: WRITES_DISABLED,
        });
      }
    });
    expect(calls).toHaveLength(0);
    await withClient(fetchImpl, {}, async (client) => {
      for (const operation of WRITES) {
        const confirmed = await call(client, operation.tool, {
          ...requiredArgs(operation),
          confirm: true,
        });
        expect(confirmed.isError).toBe(false);
        expect(confirmed.json).toMatchObject({ executed: true, dry_run: false, blocked: false });
      }
    });
    expect(calls).toHaveLength(WRITES.length);
  });

  it("redacts the key, a password, a cookie, and a csrf token", async () => {
    const csrf = "csrf-token-value-0123456789";
    const cookie = "JSESSIONID=session-token-0123456789";
    const { fetchImpl } = jsonFetch(() =>
      jsonResponse({
        title: API_KEY,
        password: "hunter2hunter2",
        cookie,
        _csrf: csrf,
      }),
    );
    await withClient(fetchImpl, {}, async (client) => {
      const preview = await call(client, "gameyfin_games", {
        action: "update",
        id: "1",
        document: { comment: API_KEY, password: "hunter2hunter2", cookie, _csrf: csrf },
      });
      expect(preview.json?.["executed"]).toBe(false);
      expect(preview.text).not.toContain("hunter2hunter2");
      expect(preview.text).not.toContain(cookie);
      expect(preview.text).not.toContain(csrf);
      const game = await call(client, "gameyfin_games", { action: "get", id: "1" });
      expect(game.text).not.toContain("hunter2hunter2");
      expect(game.text).not.toContain(cookie);
      expect(game.text).not.toContain(csrf);
      expect(game.text).toContain("[redacted]");
    });
  });

  it("surfaces simulated 400 and 404 from the tool", async () => {
    const { fetchImpl } = jsonFetch((captured) => {
      if (captured.url.includes("sort=nope")) {
        return jsonResponse(
          { status: 400, detail: "Unsupported sort", code: "invalid_request" },
          400,
        );
      }
      return jsonResponse({ status: 404, detail: "User not found", code: "not_found" }, 404);
    });
    await withClient(fetchImpl, {}, async (client) => {
      const bad = await call(client, "gameyfin_games", { action: "list", sort: "nope" });
      expect(bad.isError).toBe(true);
      expect(bad.text).toContain("400");
      expect(bad.text).toContain("[input]");
      const missing = await call(client, "gameyfin_users", { action: "get", id: "999999" });
      expect(missing.isError).toBe(true);
      expect(missing.text).toContain("404");
      expect(missing.text).toContain("[not-found]");
    });
  });
});
