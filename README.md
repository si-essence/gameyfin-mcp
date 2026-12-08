# gameyfin-mcp

MCP connector for a self-hosted [Gameyfin](https://github.com/gameyfin/gameyfin) library. It speaks stdio, and stateless Streamable HTTP on localhost.

Gameyfin v2.8.2 is AGPL-3.0 software from gameyfin/gameyfin. This connector pins tag `v2.8.2`. The annotated tag object is `d05249327639974ac468eeede091bdc766989e53` (2026-12-02). The tag points at commit `e1d827a543706b6f40f7256e1faa9c4890d74fec`. The published image `ghcr.io/gameyfin/gameyfin:2.8.2` reports git commit `3321a62ada3721653cc60a58ba3d6156f987bd6b`. This package is MIT. It does not copy Gameyfin source, OpenAPI, schemas, or documentation text. It is not affiliated with Gameyfin.

`spec/api-inventory.json` is a hand-written list of every public `/v1` route in the nine controllers at that commit: method, path, and a one-line summary written for this connector. `scripts/gen-operations.mjs` maps each route to a tool action or an exclusion and writes `src/operations.ts` and `gameyfin.routes.json`. `npm run ci` runs the generator with `--check`. Do not edit `src/operations.ts` by hand.

## Auth

REST under `/v1` is stateless. The client sends `X-API-Key`. A personal token looks like `gf_pat_<id>.<secret>`. A service key looks like `gf_key_<id>.<secret>`. Personal tokens carry every scope the user is allowed. Service keys carry only the scopes they were minted with. Routes that act as the caller (`GET /v1/me`, creating a request, voting) reject a service key.

Prefer a mode-0600 file:

- `GAMEYFIN_API_KEY_FILE` (preferred)
- `GAMEYFIN_API_KEY` when the file is unset

When both are set, the file is sent and the unused inline value is still redacted.

There is no `/v1` route to list or mint keys. Those calls are browser endpoints. They reject `X-API-Key` and require a session. This connector does not call them and does not echo secrets.

Redaction is request-scoped: the exact key, the percent-encoded form, the JSON-escaped form, URL userinfo, header forms of `X-API-Key`, `Cookie`, and `X-CSRF-TOKEN`, and object fields whose names look like a password, cookie, session, CSRF token, or API key.

`GAMEYFIN_URL` rejects userinfo, query strings, fragments, and a path that is or ends with `/v1`, `/connect`, `/setup`, or `/login`.

## Setup

```bash
npm install
npm run ci
npm start
npm run start:http
```

`npm start` speaks stdio. `npm run start:http` serves Streamable HTTP at `http://127.0.0.1:3000/mcp` and `GET /health`. HTTP mode has no authentication of its own. Keep it on localhost.

```json
{
  "mcpServers": {
    "gameyfin": {
      "command": "node",
      "args": ["dist/index.js"],
      "env": {
        "GAMEYFIN_URL": "http://127.0.0.1:18880",
        "GAMEYFIN_API_KEY_FILE": "/path/to/gameyfin-api-key",
        "GAMEYFIN_ALLOW_WRITES": "false"
      }
    }
  }
}
```

The container listens on 8080. A reverse-proxy base path is allowed (`http://host/gf`). The client adds `/v1/...`. Do not put the API key in the URL.

```bash
docker build -t gameyfin-mcp .
docker run -p 127.0.0.1:3000:3000 \
  -e PORT=3000 \
  -e GAMEYFIN_URL=http://127.0.0.1:8080 \
  -e GAMEYFIN_API_KEY_FILE=/run/secrets/gameyfin_api_key \
  gameyfin-mcp
```

Do not put secrets in the image. The image is the connector only. It does not run Gameyfin.

```bash
npm run gen:operations
node scripts/gen-operations.mjs --check
```

`scripts/live-check.mjs` talks to the built server over stdio. It expects Gameyfin on `GAMEYFIN_URL` (default `http://127.0.0.1:18880`) and `GAMEYFIN_API_KEY_FILE`. The script unsets `DATABASE_URL`. It prints pass or fail lines only, and it redacts keys. It does not run inside `npm run ci`. See `LIVE-CHECK.md`.

## Config

| Variable                 | Meaning                                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `GAMEYFIN_URL`           | Required. `http` or `https` origin, or that origin plus a base path. No userinfo, query, or hash. Paths ending in `/v1` are rejected. |
| `GAMEYFIN_API_KEY`       | API key. Minimum 8 characters. Prefer the file.                                                                                       |
| `GAMEYFIN_API_KEY_FILE`  | Preferred. File contents are the key.                                                                                                 |
| `GAMEYFIN_ALLOW_WRITES`  | Writes are sent only when this is the exact string `true` and the tool argument `confirm` is boolean `true`.                          |
| `GAMEYFIN_PER_MINUTE`    | Client cap. Default 60. No retries.                                                                                                   |
| `GAMEYFIN_TIMEOUT_MS`    | Default 20000.                                                                                                                        |
| `GAMEYFIN_CACHE_TTL_SEC` | GET cache. Default 30. Writes clear it.                                                                                               |
| `GAMEYFIN_CONTACT`       | Contact string in the user agent.                                                                                                     |
| `MCP_TRANSPORT`          | `stdio` (default) or `http`. `--http` forces HTTP.                                                                                    |
| `PORT`                   | HTTP listen port. Default 3000.                                                                                                       |

## Scopes

A personal admin token receives the scopes its user holds. A service key must be minted with the scopes it needs. Admin-only scopes fail closed for a non-admin personal token and for a service key that lacks them.

| Scope                | Used by                                                                       |
| -------------------- | ----------------------------------------------------------------------------- |
| `instance:read`      | Instance identity and health.                                                 |
| `tasks:read`         | Task names and task runs. Admin only.                                         |
| `games:read`         | Games, platforms, metadata option lists.                                      |
| `games:write`        | Game merge-patch. Admin only.                                                 |
| `games:delete`       | Catalog delete. Admin only. Library files stay on disk.                       |
| `libraries:read`     | Library list and get, without filesystem paths.                               |
| `libraries:write`    | Create and merge-patch. Admin only.                                           |
| `libraries:delete`   | Delete. Admin only.                                                           |
| `libraries:scan`     | Queue a scan. Also required when create sets `scanAfterCreation`. Admin only. |
| `collections:read`   | Collections and their games.                                                  |
| `collections:write`  | Create, merge-patch, add, and remove games. Admin only.                       |
| `collections:delete` | Delete a collection. Games stay in the catalog. Admin only.                   |
| `downloads:read`     | Download provider metadata.                                                   |
| `requests:read`      | List and get requests.                                                        |
| `requests:write`     | Set status, including approve and reject. Admin only.                         |
| `requests:delete`    | Delete. The owner or an admin.                                                |
| `users:read`         | List and get users. `GET /v1/me` needs a personal token instead.              |

There is no `/v1` route that creates or edits users.

## Tools

Unknown fields are rejected. Page indexes are zero-based. `size` is 1 to 200. Search is the `q` query on `gameyfin_games` `list`, not a separate route. `approve` and `reject` are aliases of `PATCH /v1/requests/{id}/status` with status `APPROVED` or `REJECTED`. Game, library, and collection updates send `content-type: application/merge-patch+json`.

| Tool                   | Reads                                              | Writes (confirm and `GAMEYFIN_ALLOW_WRITES=true`)                       |
| ---------------------- | -------------------------------------------------- | ----------------------------------------------------------------------- |
| `gameyfin_instance`    | `info`, `health`, `tasks`, `task_runs`, `task_run` |                                                                         |
| `gameyfin_catalog`     | `platforms`, `metadata_options`                    |                                                                         |
| `gameyfin_games`       | `list`, `index`, `get`                             | `update`, `delete`                                                      |
| `gameyfin_libraries`   | `list`, `get`                                      | `create`, `update`, `delete`, `scan`                                    |
| `gameyfin_collections` | `list`, `get`, `games`                             | `create`, `update`, `delete`, `add_game`, `remove_game`                 |
| `gameyfin_requests`    | `list`, `get`                                      | `create`, `set_status`, `approve`, `reject`, `delete`, `vote`, `unvote` |
| `gameyfin_downloads`   | `providers`                                        |                                                                         |
| `gameyfin_users`       | `me`, `list`, `get`, `by_username`                 |                                                                         |

Eight tools. Forty operations: 38 mapped routes plus the approve and reject aliases. Eighteen of those operations are writes.

## Examples

List games:

```json
{ "action": "list", "q": "quest", "page": 0, "size": 20 }
```

Preview a library scan. Nothing is sent:

```json
{ "action": "scan", "id": "1", "type": "QUICK" }
```

Run the scan only when writes are enabled:

```json
{ "action": "scan", "id": "1", "type": "QUICK", "confirm": true }
```

Merge-patch a collection:

```json
{
  "action": "update",
  "id": "1",
  "confirm": true,
  "document": { "description": "favorites" }
}
```

The string `"true"` is rejected. Omit `confirm` or pass `false` for a dry-run. A dry-run returns `executed: false` and `dry_run: true`. If `confirm` is `true` but `GAMEYFIN_ALLOW_WRITES` is not the exact string `true`, the same preview is returned with `blocked: true` and nothing is sent.

## Safety

- No retries. HTTP 429 becomes `rate_limit` and keeps `Retry-After` when the header is an integer.
- Redirects are not followed.
- 400 and 422 become `input`. 401 is `unauthorized`. 403 is `forbidden`. 404 is `not_found`. 409 is `conflict`.
- This connector never calls the game-file or image routes, and it never uploads multipart media.
- Library configuration, which includes filesystem paths, is not a tool.
- Metadata search is not a tool, so a read does not call outbound metadata providers.
- API key material is not returned.

## Coverage

The nine `/v1` controllers expose 43 routes. 38 are mapped. 5 are excluded.

| Method and path                        | Why it is excluded                                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `PUT /v1/games/{id}/media`             | Multipart image upload. No file bytes are sent.                                                          |
| `GET /v1/libraries/{id}/configuration` | Includes host filesystem paths.                                                                          |
| `GET /v1/games/{id}/download`          | May stream a game binary. Provider metadata is the downloads tool. Implicit HEAD is not a separate tool. |
| `GET /v1/games/{id}/images/{imageId}`  | Image bytes.                                                                                             |
| `GET /v1/metadata/search`              | Queries outbound metadata providers.                                                                     |

Outside `/v1`, and not part of the 43: the Vaadin UI, the setup endpoint, the management port, and the browser credential endpoint used to list and mint API keys.

## Errors

Gameyfin answers `/v1` failures with a problem document (`status`, `title`, `detail`, `code`). A missing or wrong key is HTTP 401 with code `unauthorized`. A key that lacks a scope is HTTP 403 with code `forbidden`. An unknown id is HTTP 404 with code `not_found`. A bad query or body is HTTP 400 with code `invalid_request`. A scan with no metadata plugin is HTTP 409 with code `conflict`. This server build did not emit 422 or 429. The client still maps both, and the unit tests simulate them.

## Rivals

Checked 8 Dec 2026: npm has no `gameyfin` package. GitHub code and issue search for `gameyfin` plus MCP returned no repository and no issue on `gameyfin/gameyfin`. Gameye publishes `gameye-mcp`, which talks to the Gameye session API, not to a Gameyfin library. ROMarr ships its own MCP server and is not a Gameyfin client. This connector is a separate MIT client for the Gameyfin `/v1` API.

## License

MIT. Copyright (c) 2026 Issah Abubakari. See `LICENSE`.

Gameyfin itself remains AGPL-3.0. Use of a Gameyfin instance is covered by that license. This repository vendors none of it.
