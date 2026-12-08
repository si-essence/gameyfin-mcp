import { ConnectorError } from "./errors.js";
import type {
  CatalogInput,
  CollectionsInput,
  DownloadsInput,
  GamesInput,
  InstanceInput,
  LibrariesInput,
  RequestsInput,
  UsersInput,
} from "./fields.js";
import { definedBody, definedQuery, fillPath } from "./json.js";
import type { QueryMap, QueryValue } from "./http.js";
import { jsonValueSchema } from "./schemas.js";
import { requireOp, type HttpMethod, type Operation } from "./operations.js";
import { currentSecretScope, type SecretScope } from "./redact.js";
import type { Runtime } from "./runtime.js";
import { sanitizePayload } from "./sanitize.js";
import { withWrite, type WritePlan } from "./write-gate.js";

type ToolArgs =
  | InstanceInput
  | CatalogInput
  | GamesInput
  | LibrariesInput
  | CollectionsInput
  | RequestsInput
  | DownloadsInput
  | UsersInput;

function confirmOf(args: ToolArgs): boolean | undefined {
  if (!("confirm" in args)) return undefined;
  return args.confirm;
}

function asArgs(value: ToolArgs): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) out[key] = entry;
  return out;
}

function requirePresent(value: unknown, label: string): unknown {
  if (value === undefined) {
    throw new ConnectorError("input", `${label} is required for this action.`);
  }
  return value;
}

function pathParamsOf(operation: Operation, args: Record<string, unknown>): Record<string, string> {
  const params: Record<string, string> = {};
  for (const name of operation.pathParams) {
    const value = requirePresent(args[name], name);
    if (typeof value !== "string" || value.length === 0) {
      throw new ConnectorError("input", `${name} is required for this action.`);
    }
    params[name] = value;
  }
  return params;
}

function queryOf(operation: Operation, args: Record<string, unknown>): QueryMap | undefined {
  const record: Record<string, QueryValue | undefined> = {};
  for (const field of operation.fields) {
    if (field.in !== "query") continue;
    const value = args[field.name];
    if (field.required) requirePresent(value, field.name);
    if (value === undefined) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      record[field.name] = value;
      continue;
    }
    throw new ConnectorError("input", `${field.name} must be a string, number, or boolean.`);
  }
  return definedQuery(record);
}

function bodyOf(operation: Operation, args: Record<string, unknown>): unknown {
  if (operation.preset !== null) return { ...operation.preset };
  if (operation.bodyFields.length === 0) return undefined;
  const documentField = operation.bodyFields.find((field) => field.name === "document");
  if (documentField !== undefined) {
    const document = args["document"];
    if (documentField.required) requirePresent(document, "document");
    return document;
  }
  const record: Record<string, unknown> = {};
  for (const field of operation.bodyFields) {
    const value = args[field.name];
    if (field.required) requirePresent(value, field.name);
    if (value === undefined) continue;
    record[field.name] = value;
  }
  return definedBody(record);
}

function headersFor(operation: Operation): Record<string, string> | undefined {
  if (operation.contentType !== "merge-patch") return undefined;
  return { "content-type": "application/merge-patch+json" };
}

function planFor(
  operation: Operation,
  path: string,
  body: unknown,
  query: QueryMap | undefined,
): WritePlan {
  if (operation.method === "GET" || operation.method === "HEAD") {
    throw new ConnectorError("config", "Write plan cannot use GET.");
  }
  return {
    method: operation.method,
    path,
    query,
    body,
    headers: headersFor(operation),
    summary: operation.summary,
    warnings: operation.warnings,
  };
}

async function send(
  runtime: Runtime,
  method: HttpMethod,
  path: string,
  query: QueryMap | undefined,
  body: unknown,
  headers: Readonly<Record<string, string>> | undefined,
): Promise<unknown> {
  if (method === "GET") {
    return runtime.client.getJson({ path, query, ttlSec: runtime.cacheTtlSec }, jsonValueSchema);
  }
  if (method === "HEAD") {
    throw new ConnectorError("input", "HEAD is not a Gameyfin tool.");
  }
  const request = { path, query, body, headers };
  if (method === "POST") return runtime.client.postJson(request, jsonValueSchema);
  if (method === "PUT") return runtime.client.putJson(request, jsonValueSchema);
  if (method === "PATCH") return runtime.client.patchJson(request, jsonValueSchema);
  return runtime.client.deleteJson(request, jsonValueSchema);
}

function present(
  operation: Operation,
  payload: unknown,
  scope: SecretScope,
): Record<string, unknown> {
  return sanitizePayload(payload, scope, operation.write ? [] : operation.warnings);
}

export async function dispatch(
  runtime: Runtime,
  tool: string,
  args: ToolArgs,
): Promise<Record<string, unknown>> {
  const record = asArgs(args);
  const action = record["action"];
  if (typeof action !== "string") {
    throw new ConnectorError("input", "action is required.");
  }
  const operation = requireOp(tool, action);
  const path = fillPath(operation.path, pathParamsOf(operation, record));
  const query = queryOf(operation, record);
  const body = bodyOf(operation, record);
  const scope = currentSecretScope(runtime.scope);
  if (operation.write) {
    const plan = planFor(operation, path, body, query);
    return withWrite(runtime, confirmOf(args), plan, async () => {
      const result = await send(runtime, operation.method, plan.path, query, body, plan.headers);
      return present(operation, result, scope);
    });
  }
  const result = await send(runtime, operation.method, path, query, body, headersFor(operation));
  return present(operation, result, scope);
}

export async function handleInstance(
  runtime: Runtime,
  args: InstanceInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "gameyfin_instance", args);
}

export async function handleCatalog(
  runtime: Runtime,
  args: CatalogInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "gameyfin_catalog", args);
}

export async function handleGames(
  runtime: Runtime,
  args: GamesInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "gameyfin_games", args);
}

export async function handleLibraries(
  runtime: Runtime,
  args: LibrariesInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "gameyfin_libraries", args);
}

export async function handleCollections(
  runtime: Runtime,
  args: CollectionsInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "gameyfin_collections", args);
}

export async function handleRequests(
  runtime: Runtime,
  args: RequestsInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "gameyfin_requests", args);
}

export async function handleDownloads(
  runtime: Runtime,
  args: DownloadsInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "gameyfin_downloads", args);
}

export async function handleUsers(
  runtime: Runtime,
  args: UsersInput,
): Promise<Record<string, unknown>> {
  return dispatch(runtime, "gameyfin_users", args);
}
