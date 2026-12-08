import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ConnectorError } from "../src/errors.js";
import { API_KEY, jsonResponse, requestUrl, runtimeFor } from "./harness.js";

describe("HttpClient", () => {
  it("sends X-API-Key and never puts the key in the URL", async () => {
    const fetchImpl = vi.fn<typeof fetch>((input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("x-api-key")).toBe(API_KEY);
      expect(headers.get("authorization")).toBeNull();
      expect(requestUrl(input)).not.toContain(API_KEY);
      expect(requestUrl(input)).not.toContain(encodeURIComponent(API_KEY));
      expect(init?.redirect).toBe("manual");
      return Promise.resolve(jsonResponse({ version: "2.8.2" }));
    });
    const runtime = runtimeFor(fetchImpl);
    const body = await runtime.client.getJson(
      { path: "v1/instance", query: undefined, ttlSec: 0 },
      z.object({ version: z.string() }),
    );
    expect(body.version).toBe("2.8.2");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("lets a merge-patch content type replace application/json", async () => {
    const fetchImpl = vi.fn<typeof fetch>((_input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("content-type")).toBe("application/merge-patch+json");
      return Promise.resolve(jsonResponse({ id: "1" }));
    });
    const runtime = runtimeFor(fetchImpl);
    await runtime.client.patchJson(
      {
        path: "v1/games/1",
        query: undefined,
        body: { title: "Demo" },
        headers: { "content-type": "application/merge-patch+json" },
      },
      z.object({ id: z.string() }),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("maps 400, 401, 403, 404, 422, and 429 once and does not retry", async () => {
    const encoded = encodeURIComponent(API_KEY);
    const cases: { status: number; body: unknown; code: string }[] = [
      { status: 400, body: { status: 400, detail: "SIMULATED bad" }, code: "input" },
      {
        status: 401,
        body: { status: 401, detail: `SIMULATED unauthorized ${API_KEY}` },
        code: "unauthorized",
      },
      {
        status: 403,
        body: { status: 403, detail: `SIMULATED forbidden ${encoded}` },
        code: "forbidden",
      },
      { status: 404, body: { status: 404, detail: "SIMULATED missing" }, code: "not_found" },
      { status: 422, body: { status: 422, detail: "SIMULATED unprocessable" }, code: "input" },
      { status: 429, body: { status: 429, detail: "SIMULATED slow down" }, code: "rate_limit" },
    ];
    for (const item of cases) {
      const fetchImpl = vi.fn<typeof fetch>(() =>
        Promise.resolve(
          jsonResponse(item.body, item.status, item.status === 429 ? { "retry-after": "3" } : {}),
        ),
      );
      const runtime = runtimeFor(fetchImpl);
      try {
        await runtime.client.getJson(
          { path: "v1/health", query: undefined, ttlSec: 0 },
          z.unknown(),
        );
        throw new Error(`expected HTTP ${item.status}`);
      } catch (error) {
        expect(error).toBeInstanceOf(ConnectorError);
        if (!(error instanceof ConnectorError)) throw error;
        expect(error.code).toBe(item.code);
        expect(error.message).toContain(String(item.status));
        expect(error.message).not.toContain(API_KEY);
        expect(error.message).not.toContain(encoded);
        if (item.status === 429) expect(error.retryAfterSeconds).toBe(3);
      }
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it("refuses redirects", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 302, headers: { location: "https://evil" } })),
    );
    const runtime = runtimeFor(fetchImpl);
    await expect(
      runtime.client.getJson({ path: "v1/instance", query: undefined, ttlSec: 0 }, z.unknown()),
    ).rejects.toThrow(/redirect/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
