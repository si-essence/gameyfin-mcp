# Live check

Gameyfin v2.8.2 served HTTP on `127.0.0.1:18880` without Docker. The image `ghcr.io/gameyfin/gameyfin:2.8.2` (linux/amd64) was pulled with the OCI registry HTTP API. Layer blob digests matched the manifest. The process is the image Temurin 25 running `/usr/lib/gameyfin/application.jar` as the current user. Data is an H2 file under `/workspace/tools/gameyfin/runtime`. `APP_KEY` is a throwaway 32-byte AES key in a mode-0600 file. `DATABASE_URL` is unset. `start.sh` and `stop.sh` are idempotent. Stdout goes to `runtime/stdout.log`. The app log stays `runtime/logs/gameyfin.log`.

The first admin was registered through the real setup endpoint. A personal token and a service key limited to `games:read` were minted through the real browser credential endpoint after a form login. Secrets stay in mode-0600 files and are not printed.

Pin: tag `v2.8.2`, source commit `e1d827a543706b6f40f7256e1faa9c4890d74fec`, image commit `3321a62ada3721653cc60a58ba3d6156f987bd6b`. `GET /v1/instance` returned version `2.8.2` and that image commit.

## What the server tried

`Loaded plugins: []` on each boot in this check. The image default marketplace setting is `https://github.com/gameyfin/plugin-marketplace`, resolved through `plugins.json` on `raw.githubusercontent.com`. Info logs for these restarts did not record a completed fetch. Platform codes come from active metadata providers, so `GET /v1/platforms` was `[]`. A library named `mcp-live` points at `runtime/library`, which holds two tiny fake files (`demo-quest/demo.nes`, `pocket-demo/pocket.gb`). A confirmed `QUICK` scan returned HTTP 409: at least one metadata plugin must be enabled. No game row was created. `GET /v1/metadata/search` was not called.

A collection `mcp-live` was created once and then merge-patched on each run. A request with platform `PC` returned HTTP 400 `Unknown Platform code` and stored nothing.

## Auth (real)

| Call                                       | Code                                    |
| ------------------------------------------ | --------------------------------------- |
| `GET /v1/instance` with no key             | 401 `unauthorized`                      |
| `GET /v1/instance` with a wrong key        | 401 `unauthorized`                      |
| `GET /v1/instance` with the personal token | 200                                     |
| `GET /v1/instance` with `games:read` only  | 403 `Missing permission: instance:read` |
| `GET /v1/games` with `games:read` only     | 200                                     |
| `GET /v1/games?sort=nope`                  | 400 `invalid_request`                   |
| `GET /v1/users/999999`                     | 404 `not_found`                         |
| `POST /v1/libraries/1/scans`               | 409 `conflict`                          |
| `POST /v1/requests` with platform `PC`     | 400 `invalid_request`                   |
| `PATCH /v1/collections/1` merge-patch      | 200                                     |

## Real versus simulated

| Code | Live                                      | Tests                                      |
| ---- | ----------------------------------------- | ------------------------------------------ |
| 400  | Real, bad sort and unknown platform       | Simulated as well                          |
| 401  | Real, missing and wrong key               | Simulated                                  |
| 403  | Real, service key without `instance:read` | Simulated                                  |
| 404  | Real, user 999999                         | Simulated                                  |
| 409  | Real, scan with no metadata plugin        | Mapped, not the focus of the status matrix |
| 422  | Not produced by this build                | Simulated                                  |
| 429  | Not produced by this build                | Simulated, with `Retry-After`              |

The connector does not retry.

## Runs

`scripts/live-check.mjs` was run three times. `stop.sh` and `start.sh` ran before each run, and `stop.sh` ran again at the end. Each run printed `LIVE_SUMMARY passed=30 failed=0`.

Checked each run: instance, health, tasks, platforms, empty games, personal `/v1/me`, download providers, library get without directory fields, delete preview with no HTTP effect, scan blocked when writes are off, confirmed scan (409), collection merge-patch, request preview, confirmed request (400, not stored), tool 400, tool 404, and an unknown field.

Not confirmed against a successful row, because the catalog had no games and no platform codes: game update and delete, collection membership, request approve, reject, vote, and unvote. Those writes are covered by the unit-test gate matrix (preview, blocked, confirmed) and send no HTTP unless both gates pass. User create and edit do not exist under `/v1`. API key list is not a `/v1` route. Binary download, image fetch, media upload, library configuration, and metadata search stay excluded.
