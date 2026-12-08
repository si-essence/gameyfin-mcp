import { z, type core } from "zod";
import { confirmField } from "./confirm.js";
import { OPERATIONS } from "./operations.js";
import { fixedError } from "./zod-messages.js";

export { confirmField };

const actionError = fixedError("action must be a published Gameyfin operation for this tool");
const idError = fixedError("id must be 1 to 64 characters");
const nameError = fixedError("name must be 1 to 255 characters");
const titleError = fixedError("title must be 1 to 255 characters");
const textError = fixedError("text must be at most 4000 characters");
const qError = fixedError("q must be at most 255 characters");
const pageError = fixedError("page must be an integer from 0 to 1000000");
const sizeError = fixedError("size must be an integer from 1 to 200");
const sortError = fixedError("sort must be 1 to 64 characters");
const shortError = fixedError("value must be 1 to 64 characters");
const pathError = fixedError("path must be 1 to 1024 characters");

export function actionField(actions: [string, ...string[]]): z.ZodType<string> {
  return z.enum(actions, { error: actionError }).describe("Gameyfin operation to call.");
}

function inputKeysFor(tool: string, action: string): ReadonlySet<string> | undefined {
  const operation = OPERATIONS.find((item) => item.tool === tool && item.action === action);
  if (operation === undefined) return undefined;
  const keys = new Set<string>(["action"]);
  for (const field of operation.fields) keys.add(field.name);
  for (const field of operation.bodyFields) keys.add(field.name);
  if (operation.write) keys.add("confirm");
  return keys;
}

function rejectForeignFields(tool: string) {
  return (value: { action: string }, ctx: core.$RefinementCtx): void => {
    const allowed = inputKeysFor(tool, value.action);
    if (allowed === undefined) return;
    for (const key of Object.keys(value)) {
      if (allowed.has(key)) continue;
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: `${key} is not valid for ${value.action}`,
      });
    }
  };
}

const optionalId = z
  .string()
  .trim()
  .min(1, { error: idError })
  .max(64, { error: idError })
  .optional();
const optionalName = z
  .string()
  .trim()
  .min(1, { error: nameError })
  .max(255, { error: nameError })
  .optional();
const optionalTitle = z
  .string()
  .trim()
  .min(1, { error: titleError })
  .max(255, { error: titleError })
  .optional();
const optionalText = z.string().max(4000, { error: textError }).optional();
const optionalQ = z.string().max(255, { error: qError }).optional();
const optionalShort = z
  .string()
  .trim()
  .min(1, { error: shortError })
  .max(64, { error: shortError })
  .optional();
const optionalSort = z
  .string()
  .trim()
  .min(1, { error: sortError })
  .max(64, { error: sortError })
  .optional();
const optionalPage = z
  .number()
  .int()
  .min(0, { error: pageError })
  .max(1_000_000, { error: pageError })
  .optional();
const optionalSize = z
  .number()
  .int()
  .min(1, { error: sizeError })
  .max(200, { error: sizeError })
  .optional();
const optionalBool = z.boolean().optional();
const optionalRelease = z.string().trim().min(1).max(32).optional();
const optionalStatus = z.enum(["PENDING", "APPROVED", "REJECTED", "FULFILLED"]).optional();
const optionalScan = z.enum(["QUICK", "FULL"]).optional();
const optionalPlatforms = z.array(z.string().trim().min(1).max(64)).max(32).optional();
const directorySchema = z
  .object({
    internalPath: z.string().trim().min(1, { error: pathError }).max(1024, { error: pathError }),
    externalPath: z
      .string()
      .trim()
      .min(1, { error: pathError })
      .max(1024, { error: pathError })
      .optional(),
  })
  .strict();
const optionalDirectories = z.array(directorySchema).min(1).max(100).optional();
const optionalDocument = z.record(z.string(), z.unknown()).optional();

export const instanceInput = z
  .object({
    action: actionField(["info", "health", "tasks", "task_runs", "task_run"]),
    id: optionalId,
    taskId: optionalShort,
    page: optionalPage,
    size: optionalSize,
    sort: optionalSort,
  })
  .strict()
  .superRefine(rejectForeignFields("gameyfin_instance"));

export const catalogInput = z
  .object({
    action: actionField(["platforms", "metadata_options"]),
  })
  .strict()
  .superRefine(rejectForeignFields("gameyfin_catalog"));

export const gamesInput = z
  .object({
    action: actionField(["list", "index", "get", "update", "delete"]),
    id: optionalId,
    q: optionalQ,
    libraryId: optionalId,
    collectionId: optionalId,
    platform: optionalShort,
    externalProvider: optionalShort,
    externalId: optionalShort,
    page: optionalPage,
    size: optionalSize,
    sort: optionalSort,
    document: optionalDocument,
    confirm: confirmField,
  })
  .strict()
  .superRefine(rejectForeignFields("gameyfin_games"));

export const librariesInput = z
  .object({
    action: actionField(["list", "get", "create", "update", "delete", "scan"]),
    id: optionalId,
    page: optionalPage,
    size: optionalSize,
    sort: optionalSort,
    name: optionalName,
    directories: optionalDirectories,
    platforms: optionalPlatforms,
    scanAfterCreation: optionalBool,
    document: optionalDocument,
    type: optionalScan,
    confirm: confirmField,
  })
  .strict()
  .superRefine(rejectForeignFields("gameyfin_libraries"));

export const collectionsInput = z
  .object({
    action: actionField([
      "list",
      "get",
      "games",
      "create",
      "update",
      "delete",
      "add_game",
      "remove_game",
    ]),
    id: optionalId,
    gameId: optionalId,
    page: optionalPage,
    size: optionalSize,
    sort: optionalSort,
    name: optionalName,
    description: optionalText,
    document: optionalDocument,
    confirm: confirmField,
  })
  .strict()
  .superRefine(rejectForeignFields("gameyfin_collections"));

export const requestsInput = z
  .object({
    action: actionField([
      "list",
      "get",
      "create",
      "set_status",
      "approve",
      "reject",
      "delete",
      "vote",
      "unvote",
    ]),
    id: optionalId,
    page: optionalPage,
    size: optionalSize,
    sort: optionalSort,
    title: optionalTitle,
    platform: optionalShort,
    release: optionalRelease,
    status: optionalStatus,
    confirm: confirmField,
  })
  .strict()
  .superRefine(rejectForeignFields("gameyfin_requests"));

export const downloadsInput = z
  .object({
    action: actionField(["providers"]),
  })
  .strict()
  .superRefine(rejectForeignFields("gameyfin_downloads"));

export const usersInput = z
  .object({
    action: actionField(["me", "list", "get", "by_username"]),
    id: optionalId,
    username: optionalShort,
    page: optionalPage,
    size: optionalSize,
    sort: optionalSort,
  })
  .strict()
  .superRefine(rejectForeignFields("gameyfin_users"));

export type InstanceInput = z.infer<typeof instanceInput>;
export type CatalogInput = z.infer<typeof catalogInput>;
export type GamesInput = z.infer<typeof gamesInput>;
export type LibrariesInput = z.infer<typeof librariesInput>;
export type CollectionsInput = z.infer<typeof collectionsInput>;
export type RequestsInput = z.infer<typeof requestsInput>;
export type DownloadsInput = z.infer<typeof downloadsInput>;
export type UsersInput = z.infer<typeof usersInput>;
