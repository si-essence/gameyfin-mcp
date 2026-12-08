import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  EXCLUSIONS,
  OPERATIONS,
  SOURCE_COMMIT,
  SOURCE_TAG,
  SOURCE_VERSION,
} from "../src/operations.js";

interface InventoryRoute {
  method: string;
  path: string;
  summary: string;
  exclude?: boolean;
  tool?: string;
  action?: string;
}

interface Inventory {
  project: string;
  version: string;
  license: string;
  commit: string;
  tag: string;
  routes: InventoryRoute[];
}

function loadInventory(): Inventory {
  return JSON.parse(
    readFileSync(new URL("../spec/api-inventory.json", import.meta.url), "utf8"),
  ) as Inventory;
}

describe("Gameyfin inventory", () => {
  const inventory = loadInventory();

  it("pins gameyfin/gameyfin v2.8.2 and 43 /v1 routes", () => {
    expect(inventory.project).toBe("gameyfin/gameyfin");
    expect(inventory.version).toBe("2.8.2");
    expect(inventory.license).toBe("AGPL-3.0");
    expect(inventory.commit).toBe("e1d827a543706b6f40f7256e1faa9c4890d74fec");
    expect(inventory.tag).toBe("v2.8.2");
    expect(SOURCE_VERSION).toBe("2.8.2");
    expect(SOURCE_COMMIT).toBe(inventory.commit);
    expect(SOURCE_TAG).toBe("v2.8.2");
    expect(inventory.routes).toHaveLength(43);
    expect(OPERATIONS.filter((row) => !row.alias)).toHaveLength(38);
    expect(OPERATIONS.filter((row) => row.alias)).toHaveLength(2);
    expect(EXCLUSIONS).toHaveLength(5);
  });

  it("maps or excludes every inventory route exactly once", () => {
    const mapped = new Set(
      OPERATIONS.filter((row) => !row.alias).map((row) => `${row.method} ${row.path}`),
    );
    const excluded = new Set(EXCLUSIONS.map((row) => `${row.method} ${row.path}`));
    expect(mapped.size + excluded.size).toBe(inventory.routes.length);
    for (const route of inventory.routes) {
      const key = `${route.method} ${route.path}`;
      expect(mapped.has(key) !== excluded.has(key)).toBe(true);
      if (route.exclude === true) expect(excluded.has(key)).toBe(true);
      else expect(mapped.has(key)).toBe(true);
    }
  });

  it("keeps our summaries and does not vendor an OpenAPI document", () => {
    const raw = readFileSync(new URL("../spec/api-inventory.json", import.meta.url), "utf8");
    expect(raw).not.toContain("openapi");
    expect(raw).not.toContain("operationId");
    for (const route of inventory.routes) {
      expect(route.summary.length).toBeGreaterThan(20);
      const row = OPERATIONS.find(
        (item) => !item.alias && item.method === route.method && item.path === route.path,
      );
      if (route.exclude === true) expect(row).toBeUndefined();
      else expect(row?.summary).toBe(route.summary);
    }
  });
});
