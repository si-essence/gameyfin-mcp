import { describe, expect, it } from "vitest";
import { REDACTED, createSecretScope, redact, redactUnknown } from "../src/redact.js";
import { API_KEY } from "./harness.js";

describe("redaction", () => {
  it("masks the key, its encodings, userinfo, cookies, and csrf fields", () => {
    const scope = createSecretScope([API_KEY]);
    const encoded = encodeURIComponent(API_KEY);
    const escaped = JSON.stringify(API_KEY).slice(1, -1);
    const text = [
      `exact ${API_KEY}`,
      `percent ${encoded}`,
      `json ${escaped}`,
      `user https://user:${API_KEY}@gameyfin.example/v1`,
      `header X-API-Key: ${API_KEY}`,
      `cookie Cookie: JSESSIONID=abc`,
      `csrf X-CSRF-TOKEN: csrfvalue0123456789`,
    ].join("\n");
    const shown = redact(text, scope.maskable);
    expect(shown).not.toContain(API_KEY);
    expect(shown).not.toContain(encoded);
    expect(shown).toContain(REDACTED);
    expect(shown).not.toMatch(/https:\/\/user:[^@]+@/);
    const payload = redactUnknown(
      {
        title: API_KEY,
        password: "hunter2hunter2",
        cookie: "JSESSIONID=session-token-0123456789",
        _csrf: "csrf-token-value-0123456789",
        nested: { note: `see ${encoded}` },
      },
      scope,
    );
    const dumped = JSON.stringify(payload);
    expect(dumped).not.toContain(API_KEY);
    expect(dumped).not.toContain(encoded);
    expect(dumped).not.toContain("hunter2hunter2");
    expect(dumped).not.toContain("session-token-0123456789");
    expect(dumped).not.toContain("csrf-token-value-0123456789");
  });
});
