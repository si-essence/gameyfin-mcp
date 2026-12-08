import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { toolDescription, toolName } from "./brand.js";
import { CONNECTOR_NAME, CONNECTOR_TITLE, CONNECTOR_VERSION } from "./constants.js";
import {
  catalogInput,
  collectionsInput,
  downloadsInput,
  gamesInput,
  instanceInput,
  librariesInput,
  requestsInput,
  usersInput,
} from "./fields.js";
import {
  handleCatalog,
  handleCollections,
  handleDownloads,
  handleGames,
  handleInstance,
  handleLibraries,
  handleRequests,
  handleUsers,
} from "./handlers.js";
import { operationsForTool } from "./operations.js";
import type { Runtime } from "./runtime.js";
import {
  READ_ONLY_REMOTE,
  WRITE_DESTRUCTIVE,
  registerConnectorTool,
  type ToolAnnotations,
  type ToolContext,
} from "./tools.js";

const WRITE_REMOTE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: true,
  idempotentHint: false,
};

export function createServer(runtime: Runtime): McpServer {
  const server = new McpServer({
    name: CONNECTOR_NAME,
    title: CONNECTOR_TITLE,
    version: CONNECTOR_VERSION,
  });
  const ctx: ToolContext = { secrets: runtime.secrets, logger: runtime.logger };

  registerConnectorTool(
    server,
    {
      name: toolName("gameyfin_instance"),
      description: toolDescription(
        "Read Gameyfin instance identity, health, task names, and task runs. Task routes need the tasks:read scope, which is admin-only. Reads only. Unknown fields are rejected.",
      ),
      inputSchema: instanceInput,
      annotations: annotationsFor("gameyfin_instance"),
      handler: (args) => handleInstance(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("gameyfin_catalog"),
      description: toolDescription(
        "Read platform codes and metadata option lists. Needs games:read. Reads only. Unknown fields are rejected.",
      ),
      inputSchema: catalogInput,
      annotations: annotationsFor("gameyfin_catalog"),
      handler: (args) => handleCatalog(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("gameyfin_games"),
      description: toolDescription(
        "List, search, and get games. Search is the q query on the list route. update and delete run only when confirm is true and GAMEYFIN_ALLOW_WRITES=true. update sends a JSON merge patch. Otherwise nothing is sent.",
      ),
      inputSchema: gamesInput,
      annotations: annotationsFor("gameyfin_games"),
      handler: (args) => handleGames(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("gameyfin_libraries"),
      description: toolDescription(
        "List and get libraries without filesystem paths. create, update, delete, and scan run only when confirm is true and GAMEYFIN_ALLOW_WRITES=true. Scan accepts QUICK or FULL. Otherwise the tool returns a dry-run and sends nothing.",
      ),
      inputSchema: librariesInput,
      annotations: annotationsFor("gameyfin_libraries"),
      handler: (args) => handleLibraries(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("gameyfin_collections"),
      description: toolDescription(
        "List and get collections and their games. create, update, delete, add_game, and remove_game run only when confirm is true and GAMEYFIN_ALLOW_WRITES=true. Deleting a collection does not delete its games. Otherwise nothing is sent.",
      ),
      inputSchema: collectionsInput,
      annotations: annotationsFor("gameyfin_collections"),
      handler: (args) => handleCollections(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("gameyfin_requests"),
      description: toolDescription(
        "List and get game requests. create, set_status, approve, reject, delete, vote, and unvote run only when confirm is true and GAMEYFIN_ALLOW_WRITES=true. create, vote, and unvote need a personal access token. approve and reject set the status field. Otherwise nothing is sent.",
      ),
      inputSchema: requestsInput,
      annotations: annotationsFor("gameyfin_requests"),
      handler: (args) => handleRequests(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("gameyfin_downloads"),
      description: toolDescription(
        "List download provider metadata. This tool does not fetch game files or images. Needs downloads:read. Reads only.",
      ),
      inputSchema: downloadsInput,
      annotations: annotationsFor("gameyfin_downloads"),
      handler: (args) => handleDownloads(runtime, args),
    },
    ctx,
  );
  registerConnectorTool(
    server,
    {
      name: toolName("gameyfin_users"),
      description: toolDescription(
        "Read the current personal-token user, or list and get users with users:read. There is no /v1 route to create or edit users. API key records are not listed here. Reads only.",
      ),
      inputSchema: usersInput,
      annotations: annotationsFor("gameyfin_users"),
      handler: (args) => handleUsers(runtime, args),
    },
    ctx,
  );
  return server;
}

function annotationsFor(name: string): ToolAnnotations {
  const operations = operationsForTool(name);
  if (operations.some((operation) => operation.destructive)) return WRITE_DESTRUCTIVE;
  if (operations.some((operation) => operation.write)) return WRITE_REMOTE;
  return READ_ONLY_REMOTE;
}
