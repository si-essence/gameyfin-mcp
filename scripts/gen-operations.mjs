#!/usr/bin/env node
/**
 * Generate src/operations.ts and gameyfin.routes.json from spec/api-inventory.json.
 * The inventory is hand-written route facts (method, path, our summary). No upstream text.
 *
 *   node scripts/gen-operations.mjs
 *   node scripts/gen-operations.mjs --check
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const specPath = join(root, "spec", "api-inventory.json");
const routesPath = join(root, "gameyfin.routes.json");
const outPath = join(root, "src", "operations.ts");
const check = process.argv.includes("--check");

const PINNED_VERSION = "2.8.2";
const PINNED_TAG = "v2.8.2";
const PINNED_COMMIT = "e1d827a543706b6f40f7256e1faa9c4890d74fec";
const PINNED_LICENSE = "AGPL-3.0";
const WRITE_GATE =
  "Requires confirm true and GAMEYFIN_ALLOW_WRITES=true. Otherwise this is a dry-run preview and nothing is sent.";

function fail(message) {
  console.error(message);
  process.exit(1);
}

function prettier(filename, text) {
  const result = spawnSync("npx", ["prettier", "--stdin-filepath", filename], {
    cwd: root,
    input: text,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    fail(result.stderr || result.stdout || "prettier failed");
  }
  return result.stdout;
}

function tsString(value) {
  return JSON.stringify(value);
}

function emitObjectList(items, indent) {
  if (items.length === 0) return "[]";
  const inner = `${indent}  `;
  return `[\n${items.map((item) => `${inner}${item}`).join(",\n")},\n${indent}]`;
}

function emitFields(fields, withIn, indent) {
  const items = fields.map((field) => {
    const loc = withIn && field.in !== undefined ? `, in: ${tsString(field.in)}` : "";
    return `{ name: ${tsString(field.name)}, type: ${tsString(field.type)}, required: ${field.required}${loc} }`;
  });
  return emitObjectList(items, indent);
}

function pathParamsOf(path) {
  return [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
}

function field(spec, where) {
  return {
    name: spec.name,
    type: spec.type,
    required: spec.required === true,
    ...(where === undefined ? {} : { in: where }),
  };
}

function buildRow(route) {
  const pathParams = pathParamsOf(route.path);
  const query = (route.query ?? []).map((item) => field(item, "query"));
  const body = (route.body ?? []).map((item) => field(item));
  const fields = [
    ...pathParams.map((name) => ({ name, type: "string", required: true, in: "path" })),
    ...query,
  ];
  const warnings = [];
  if (route.write === true) warnings.push(`${route.summary} ${WRITE_GATE}`);
  if (typeof route.warning === "string" && route.warning.length > 0) warnings.push(route.warning);
  return {
    method: route.method,
    path: route.path,
    tool: route.tool,
    action: route.action,
    routeId: `${route.method} ${route.path}`,
    operationId: `${route.method} ${route.path}`,
    write: route.write === true,
    destructive: route.destructive === true,
    kind: "json",
    reveal: false,
    summary: route.summary,
    pathParams,
    queryParams: query.map((item) => item.name),
    fields,
    bodyFields: body,
    warnings,
    contentType: route.contentType === "merge-patch" ? "merge-patch" : "json",
    preset: null,
    alias: false,
  };
}

function aliasRow(source, action, preset, summary) {
  return {
    ...source,
    action,
    routeId: `${source.routeId}#${action}`,
    operationId: `${source.operationId}#${action}`,
    summary,
    bodyFields: [],
    warnings: [
      `${summary} ${WRITE_GATE}`,
      ...source.warnings.filter((item) => !item.includes(WRITE_GATE)),
    ],
    preset,
    alias: true,
    destructive: false,
    write: true,
  };
}

function emitPreset(preset) {
  if (preset === null) return "null";
  return tsString(preset);
}

function emitRow(row) {
  const warningItems = row.warnings.map((item) => tsString(item));
  const warnings =
    warningItems.length === 0
      ? "[]"
      : emitObjectList(warningItems, "    ").replaceAll("\n    ", "\n      ");
  return `  row(${tsString(row.method)}, ${tsString(row.path)}, ${tsString(row.tool)}, {
    action: ${tsString(row.action)},
    routeId: ${tsString(row.routeId)},
    operationId: ${tsString(row.operationId)},
    write: ${row.write},
    destructive: ${row.destructive},
    kind: ${tsString(row.kind)},
    reveal: ${row.reveal},
    summary: ${tsString(row.summary)},
    pathParams: [${row.pathParams.map((name) => tsString(name)).join(", ")}],
    queryParams: [${row.queryParams.map((name) => tsString(name)).join(", ")}],
    fields: ${emitFields(row.fields, true, "    ")},
    bodyFields: ${emitFields(row.bodyFields, false, "    ")},
    warnings: ${warnings},
    contentType: ${tsString(row.contentType)},
    preset: ${emitPreset(row.preset)},
    alias: ${row.alias},
  })`;
}

function emitOperations(rows, exclusions) {
  const exclusionText =
    exclusions.length === 0
      ? "[]"
      : `[\n${exclusions
          .map(
            (row) => `  {
    method: ${tsString(row.method)},
    path: ${tsString(row.path)},
    routeId: ${tsString(row.routeId)},
    operationId: ${tsString(row.operationId)},
    reason: ${tsString(row.reason)},
  }`,
          )
          .join(",\n")}\n]`;
  return `/** Generated by scripts/gen-operations.mjs from spec/api-inventory.json. Do not edit by hand. */

import { ConnectorError } from "./errors.js";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
export type ResponseKind = "json" | "empty" | "text";
export type ContentType = "json" | "merge-patch";

export interface FieldSchema {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly in?: "path" | "query";
}

export interface Operation {
  readonly method: HttpMethod;
  readonly path: string;
  readonly routeId: string;
  readonly tool: string;
  readonly action: string;
  readonly operationId: string;
  readonly write: boolean;
  readonly destructive: boolean;
  readonly kind: ResponseKind;
  readonly reveal: boolean;
  readonly summary: string;
  readonly pathParams: readonly string[];
  readonly queryParams: readonly string[];
  readonly fields: readonly FieldSchema[];
  readonly bodyFields: readonly FieldSchema[];
  readonly warnings: readonly string[];
  readonly contentType: ContentType;
  readonly preset: Readonly<Record<string, string>> | null;
  readonly alias: boolean;
}

export interface ExcludedOperation {
  readonly method: HttpMethod;
  readonly path: string;
  readonly routeId: string;
  readonly operationId: string;
  readonly reason: string;
}

function row(
  method: HttpMethod,
  path: string,
  tool: string,
  options: {
    action: string;
    routeId: string;
    operationId: string;
    write: boolean;
    destructive: boolean;
    kind: ResponseKind;
    reveal: boolean;
    summary: string;
    pathParams: readonly string[];
    queryParams: readonly string[];
    fields: readonly FieldSchema[];
    bodyFields: readonly FieldSchema[];
    warnings: readonly string[];
    contentType: ContentType;
    preset: Readonly<Record<string, string>> | null;
    alias: boolean;
  },
): Operation {
  return {
    method,
    path,
    tool,
    action: options.action,
    routeId: options.routeId,
    operationId: options.operationId,
    write: options.write,
    destructive: options.destructive,
    kind: options.kind,
    reveal: options.reveal,
    summary: options.summary,
    pathParams: options.pathParams,
    queryParams: options.queryParams,
    fields: options.fields,
    bodyFields: options.bodyFields,
    warnings: options.warnings,
    contentType: options.contentType,
    preset: options.preset,
    alias: options.alias,
  };
}

export const SOURCE_VERSION = ${tsString(PINNED_VERSION)};
export const SOURCE_TAG = ${tsString(PINNED_TAG)};
export const SOURCE_COMMIT = ${tsString(PINNED_COMMIT)};

export const OPERATIONS: readonly Operation[] = [
${rows.map((item) => emitRow(item)).join(",\n")},
];

export const EXCLUSIONS: readonly ExcludedOperation[] = ${exclusionText};

export function toolNames(): string[] {
  return [...new Set(OPERATIONS.map((operation) => operation.tool))].sort();
}

export function operationsForTool(name: string): Operation[] {
  return OPERATIONS.filter((operation) => operation.tool === name);
}

export function requireOp(tool: string, action: string): Operation {
  const found = OPERATIONS.find(
    (operation) => operation.tool === tool && operation.action === action,
  );
  if (found === undefined) {
    throw new ConnectorError("input", \`Unknown Gameyfin operation \${tool} \${action}.\`);
  }
  return found;
}
`;
}

function assertInventory(inventory) {
  if (inventory.project !== "gameyfin/gameyfin") fail("unexpected project");
  if (inventory.version !== PINNED_VERSION) fail("unexpected version");
  if (inventory.tag !== PINNED_TAG) fail("unexpected tag");
  if (inventory.commit !== PINNED_COMMIT) fail("unexpected commit");
  if (inventory.license !== PINNED_LICENSE) fail("unexpected license");
  if (!Array.isArray(inventory.routes) || inventory.routes.length !== 43) {
    fail(`expected 43 /v1 routes, found ${inventory.routes?.length}`);
  }
  const seen = new Set();
  for (const route of inventory.routes) {
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) fail(`duplicate route ${key}`);
    seen.add(key);
    if (typeof route.summary !== "string" || route.summary.trim().length < 20) {
      fail(`summary too short for ${key}`);
    }
    if (route.exclude === true) {
      if (typeof route.reason !== "string" || route.reason.length < 20) {
        fail(`exclusion reason too short for ${key}`);
      }
      continue;
    }
    if (!/^gameyfin_[a-z_]+$/.test(route.tool)) fail(`bad tool for ${key}`);
    if (!/^[a-z][a-z0-9_]*$/.test(route.action)) fail(`bad action for ${key}`);
    if (typeof route.write !== "boolean") fail(`write flag missing for ${key}`);
  }
}

function plan(inventory) {
  assertInventory(inventory);
  const rows = [];
  const exclusions = [];
  const pairs = new Set();
  for (const route of inventory.routes) {
    if (route.exclude === true) {
      exclusions.push({
        method: route.method,
        path: route.path,
        routeId: `${route.method} ${route.path}`,
        operationId: `${route.method} ${route.path}`,
        reason: route.reason,
      });
      continue;
    }
    const pair = `${route.tool}:${route.action}`;
    if (pairs.has(pair)) fail(`duplicate tool action ${pair}`);
    pairs.add(pair);
    rows.push(buildRow(route));
  }
  const status = rows.find(
    (row) => row.action === "set_status" && row.tool === "gameyfin_requests",
  );
  if (status === undefined) fail("missing set_status");
  for (const [action, preset, summary] of [
    ["approve", { status: "APPROVED" }, "Set a request status to APPROVED."],
    ["reject", { status: "REJECTED" }, "Set a request status to REJECTED."],
  ]) {
    const pair = `gameyfin_requests:${action}`;
    if (pairs.has(pair)) fail(`duplicate tool action ${pair}`);
    pairs.add(pair);
    rows.push(aliasRow(status, action, preset, summary));
  }
  if (rows.length !== 40) fail(`expected 40 operations, found ${rows.length}`);
  if (exclusions.length !== 5) fail(`expected 5 exclusions, found ${exclusions.length}`);
  return { rows, exclusions };
}

function catalog(inventory, planned) {
  return {
    source: {
      project: inventory.project,
      version: inventory.version,
      tag: inventory.tag,
      commit: inventory.commit,
      imageCommit: inventory.imageCommit,
      license: inventory.license,
    },
    mapped: planned.rows.filter((row) => !row.alias).length,
    excluded: planned.exclusions.length,
    aliases: planned.rows.filter((row) => row.alias).map((row) => row.action),
    operations: planned.rows.map((row) => ({
      method: row.method,
      path: row.path,
      tool: row.tool,
      action: row.action,
      write: row.write,
      alias: row.alias,
    })),
    exclusions: planned.exclusions.map((row) => ({
      method: row.method,
      path: row.path,
      reason: row.reason,
    })),
  };
}

const inventory = JSON.parse(readFileSync(specPath, "utf8"));
const planned = plan(inventory);
const operationsText = prettier(
  "src/operations.ts",
  emitOperations(planned.rows, planned.exclusions),
);
const routesText = prettier(
  "gameyfin.routes.json",
  `${JSON.stringify(catalog(inventory, planned), null, 2)}\n`,
);

if (check) {
  const currentOps = readFileSync(outPath, "utf8");
  const currentRoutes = readFileSync(routesPath, "utf8");
  if (currentOps !== operationsText || currentRoutes !== routesText) {
    fail("generated operations are stale; run node scripts/gen-operations.mjs");
  }
} else {
  writeFileSync(outPath, operationsText);
  writeFileSync(routesPath, routesText);
}
