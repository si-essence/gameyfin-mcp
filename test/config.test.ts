import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { API_KEY } from "./harness.js";

const base = { GAMEYFIN_URL: "http://127.0.0.1:18880", GAMEYFIN_API_KEY: API_KEY };

describe("loadConfig", () => {
  it("requires the origin and an API key sent as X-API-Key", () => {
    expect(() => loadConfig({}, [])).toThrow(/GAMEYFIN_URL/);
    expect(() => loadConfig({ GAMEYFIN_URL: base.GAMEYFIN_URL }, [])).toThrow(/GAMEYFIN_API_KEY/);
    const config = loadConfig(base, []);
    expect(config.apiKey).toBe(API_KEY);
    expect(config.allowWrites).toBe(false);
    expect(config.baseUrl).toBe("http://127.0.0.1:18880");
    expect(config.redactSecrets).toContain(API_KEY);
  });

  it("rejects userinfo, query, hash, and the /v1 prefix", () => {
    expect(() =>
      loadConfig({ ...base, GAMEYFIN_URL: "http://user:pass@127.0.0.1:18880" }, []),
    ).toThrow(/userinfo/);
    expect(() => loadConfig({ ...base, GAMEYFIN_URL: "http://127.0.0.1:18880/?x=1" }, [])).toThrow(
      /query_or_hash/,
    );
    expect(() => loadConfig({ ...base, GAMEYFIN_URL: "http://127.0.0.1:18880/#frag" }, [])).toThrow(
      /query_or_hash/,
    );
    expect(() => loadConfig({ ...base, GAMEYFIN_URL: "http://127.0.0.1:18880/v1" }, [])).toThrow(
      /api_prefix/,
    );
  });

  it("keeps a reverse-proxy base path and only enables writes for exact true", () => {
    const config = loadConfig({ ...base, GAMEYFIN_URL: "http://127.0.0.1:18880/gf/" }, []);
    expect(config.baseUrl).toBe("http://127.0.0.1:18880/gf");
    expect(loadConfig({ ...base, GAMEYFIN_ALLOW_WRITES: "TRUE" }, []).allowWrites).toBe(false);
    expect(loadConfig({ ...base, GAMEYFIN_ALLOW_WRITES: "1" }, []).allowWrites).toBe(false);
    expect(loadConfig({ ...base, GAMEYFIN_ALLOW_WRITES: "true" }, []).allowWrites).toBe(true);
  });

  it("prefers GAMEYFIN_API_KEY_FILE and still redacts the unused inline key", () => {
    const dir = mkdtempSync(join(tmpdir(), "gameyfin-key-"));
    const file = join(dir, "key");
    writeFileSync(file, "file_api_key_value_0099\n", { mode: 0o600 });
    const config = loadConfig({ ...base, GAMEYFIN_API_KEY_FILE: file }, []);
    expect(config.apiKey).toBe("file_api_key_value_0099");
    expect(config.redactSecrets).toContain("file_api_key_value_0099");
    expect(config.redactSecrets).toContain(API_KEY);
  });
});
