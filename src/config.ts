import { readFileSync } from "node:fs";
import { z } from "zod";
import { brandBaseUrl, brandSecret, type BaseUrl, type Secret } from "./brand.js";
import { CONNECTOR_NAME, CONNECTOR_VERSION } from "./constants.js";
import { ConnectorError } from "./errors.js";
import { MIN_CONFIG_SECRET } from "./redact.js";
import { fixedError } from "./zod-messages.js";

const invalid = fixedError("invalid");

const secretField = z
  .string({ error: invalid })
  .min(MIN_CONFIG_SECRET, { error: invalid })
  .max(4096, { error: invalid });

const EnvSchema = z.object({
  GAMEYFIN_URL: z.url({ error: invalid }),
  GAMEYFIN_API_KEY: secretField,
  GAMEYFIN_ALLOW_WRITES: z.string({ error: invalid }).optional(),
  GAMEYFIN_PER_MINUTE: z
    .string({ error: invalid })
    .regex(/^[0-9]+$/, { error: invalid })
    .optional(),
  GAMEYFIN_TIMEOUT_MS: z
    .string({ error: invalid })
    .regex(/^[0-9]+$/, { error: invalid })
    .optional(),
  GAMEYFIN_CONTACT: z
    .string({ error: invalid })
    .trim()
    .min(1, { error: invalid })
    .max(120, { error: invalid })
    .optional(),
  MCP_TRANSPORT: z.enum(["stdio", "http"], { error: invalid }).optional(),
  PORT: z
    .string({ error: invalid })
    .regex(/^[0-9]+$/, { error: invalid })
    .optional(),
  GAMEYFIN_CACHE_TTL_SEC: z
    .string({ error: invalid })
    .regex(/^[0-9]+$/, { error: invalid })
    .optional(),
});

export interface Config {
  secret: Secret;
  extraSecrets: readonly string[];
  redactSecrets: readonly string[];
  baseUrl: BaseUrl;
  apiKey: string;
  allowWrites: boolean;
  perMinute: number;
  timeoutMs: number;
  contact: string;
  transport: "stdio" | "http";
  port: number;
  cacheTtlSec: number;
  userAgent: string;
}

function hasControlChar(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

function blank(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function read(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return blank(env[name]);
}

function issueSummary(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path =
        issue.path.length === 0 ? "(root)" : issue.path.map((part) => String(part)).join(".");
      return `${path} (${issue.code})`;
    })
    .join("; ");
}

function boundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  field: string,
): number {
  if (raw === undefined) return fallback;
  const parsed = z.number().int().min(min).max(max).safeParse(Number(raw));
  if (!parsed.success) {
    throw new ConnectorError("config", `Invalid environment: ${field} (out_of_range).`);
  }
  return parsed.data;
}

function userAgentFor(contact: string): string {
  const clean = contact
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 120);
  return `${CONNECTOR_NAME}/${CONNECTOR_VERSION} (${clean.length > 0 ? clean : "contact@example.com"})`;
}

function normalizeBaseUrl(value: string): BaseUrl {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConnectorError("config", "Invalid environment: GAMEYFIN_URL (invalid_url).");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConnectorError("config", "Invalid environment: GAMEYFIN_URL (invalid_url).");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConnectorError("config", "Invalid environment: GAMEYFIN_URL (userinfo).");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new ConnectorError("config", "Invalid environment: GAMEYFIN_URL (query_or_hash).");
  }
  const path = url.pathname.replace(/\/+$/, "");
  const blocked = ["/v1", "/connect", "/setup", "/login"];
  if (blocked.some((item) => path === item || path.endsWith(item))) {
    throw new ConnectorError(
      "config",
      "Invalid environment: GAMEYFIN_URL (api_prefix). Pass the instance origin. The client adds /v1.",
    );
  }
  const prefix = path === "" || path === "/" ? "" : path;
  return brandBaseUrl(`${url.origin}${prefix}`);
}

function readSecretFile(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const filePath = read(env, name);
  if (filePath === undefined) return undefined;
  try {
    const text = readFileSync(filePath, "utf8").trim();
    if (text.length === 0) {
      throw new ConnectorError("config", `Invalid environment: ${name} (empty).`);
    }
    return text;
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    throw new ConnectorError("config", `Invalid environment: ${name} (unreadable).`);
  }
}

/** FILE wins when both are set. The unused inline value is still redacted. */
function readPreferred(
  env: NodeJS.ProcessEnv,
  name: string,
): { value: string | undefined; extras: string[] } {
  const fromFile = readSecretFile(env, `${name}_FILE`);
  const inline = read(env, name);
  if (fromFile !== undefined) {
    return {
      value: fromFile,
      extras: inline !== undefined && inline !== fromFile ? [inline] : [],
    };
  }
  return { value: inline, extras: [] };
}

function assertControl(value: string, field: string): void {
  if (hasControlChar(value)) {
    throw new ConnectorError("config", `Invalid environment: ${field} (control_character).`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv, argv: readonly string[]): Config {
  const urlRaw = read(env, "GAMEYFIN_URL");
  if (urlRaw === undefined) {
    throw new ConnectorError(
      "config",
      "Invalid environment: GAMEYFIN_URL (required). Set it to the Gameyfin origin, for example http://127.0.0.1:18880.",
    );
  }
  const apiKey = readPreferred(env, "GAMEYFIN_API_KEY");
  if (apiKey.value === undefined) {
    throw new ConnectorError(
      "config",
      "Invalid environment: GAMEYFIN_API_KEY (required). Prefer GAMEYFIN_API_KEY_FILE. The key is sent as the X-API-Key header.",
    );
  }

  const parsed = EnvSchema.safeParse({
    GAMEYFIN_URL: urlRaw,
    GAMEYFIN_API_KEY: apiKey.value,
    GAMEYFIN_ALLOW_WRITES: read(env, "GAMEYFIN_ALLOW_WRITES"),
    GAMEYFIN_PER_MINUTE: read(env, "GAMEYFIN_PER_MINUTE"),
    GAMEYFIN_TIMEOUT_MS: read(env, "GAMEYFIN_TIMEOUT_MS"),
    GAMEYFIN_CONTACT: read(env, "GAMEYFIN_CONTACT"),
    MCP_TRANSPORT: read(env, "MCP_TRANSPORT"),
    PORT: read(env, "PORT"),
    GAMEYFIN_CACHE_TTL_SEC: read(env, "GAMEYFIN_CACHE_TTL_SEC"),
  });
  if (!parsed.success) {
    throw new ConnectorError("config", `Invalid environment: ${issueSummary(parsed.error)}.`);
  }

  const data = parsed.data;
  assertControl(data.GAMEYFIN_API_KEY, "GAMEYFIN_API_KEY");
  const redactSecrets = [data.GAMEYFIN_API_KEY];
  for (const extra of apiKey.extras) {
    assertControl(extra, "GAMEYFIN_API_KEY");
    if (!redactSecrets.includes(extra)) redactSecrets.push(extra);
  }

  const baseUrl = normalizeBaseUrl(data.GAMEYFIN_URL);
  const contact = data.GAMEYFIN_CONTACT ?? "contact@example.com";
  if (hasControlChar(contact)) {
    throw new ConnectorError(
      "config",
      "Invalid environment: GAMEYFIN_CONTACT (control_character).",
    );
  }
  const userAgent = userAgentFor(contact);
  for (const value of redactSecrets) {
    if (baseUrl.includes(value)) {
      throw new ConnectorError("config", "Invalid environment: GAMEYFIN_URL (contains_secret).");
    }
    if (contact.includes(value) || userAgent.includes(value)) {
      throw new ConnectorError(
        "config",
        "Invalid environment: GAMEYFIN_CONTACT (contains_secret).",
      );
    }
  }

  const envTransport = data.MCP_TRANSPORT ?? "stdio";
  const transport = argv.includes("--http") ? "http" : envTransport;

  return {
    secret: brandSecret(data.GAMEYFIN_API_KEY),
    extraSecrets: apiKey.extras,
    redactSecrets,
    baseUrl,
    apiKey: data.GAMEYFIN_API_KEY,
    allowWrites: data.GAMEYFIN_ALLOW_WRITES === "true",
    perMinute: boundedInt(data.GAMEYFIN_PER_MINUTE, 60, 1, 10_000, "GAMEYFIN_PER_MINUTE"),
    timeoutMs: boundedInt(data.GAMEYFIN_TIMEOUT_MS, 20_000, 100, 120_000, "GAMEYFIN_TIMEOUT_MS"),
    contact,
    transport,
    port: boundedInt(data.PORT, 3000, 1, 65_535, "PORT"),
    cacheTtlSec: boundedInt(data.GAMEYFIN_CACHE_TTL_SEC, 30, 0, 86_400, "GAMEYFIN_CACHE_TTL_SEC"),
    userAgent,
  };
}
