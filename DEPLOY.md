# Maintainer Deployment Reference

> **Not a public installation guide.** The qualified public Synology bundle is still in preparation. Do not use these maintainer-specific commands for a new household installation; the current template is documented in the [Synology operator guide](release-template/synology/README.md), but a supported release still requires separate physical-deployment and recovery qualification.

This reference records the current maintainer deployment configuration while the public installation, Cloudflare, backup, update, and rollback guides are being reconciled.

---

## Prerequisites

| Requirement                   | Notes                                                                                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker with Compose V2        | `docker compose` (not `docker-compose`)                                                                                                                  |
| 2 GB RAM minimum              | API + PWA + PostgreSQL                                                                                                                                   |
| Persistent local storage      | Mapped via `DATA_ROOT` — recipe images live here                                                                                                         |
| Google Gemini API key         | Required (with billing enabled for text, image, and embedding models; no model-free mode). Get one at [aistudio.google.com](https://aistudio.google.com) |
| (Optional) Cloudflare account | For remote access via Cloudflare Tunnel                                                                                                                  |

---

## 1. Clone and configure

```bash
git clone https://github.com/AlexandreBrisebois/whats-for-supper.git
cd whats-for-supper
cp docker/.env.example docker/.env.local
```

Edit `.env.local` — the fields you **must** set are:

| Variable                     | What it is                                                      |
| ---------------------------- | --------------------------------------------------------------- |
| `POSTGRES_PASSWORD`          | Any strong password                                             |
| `POSTGRES_CONNECTION_STRING` | Must match the password above                                   |
| `HEARTH_SECRET`              | Shared family passphrase — changing it invalidates all sessions |
| `GEMINI_API_KEY`             | Your Google Gemini API key                                      |
| `DATA_ROOT`                  | Absolute path to your NAS recipe storage directory              |
| `DOMAIN_NAME`                | Your domain (e.g. `yourdomain.dev`)                             |

---

## 2. Start the stack

```bash
docker compose -f docker/compose/infrastructure.yml -f docker/compose/apps.yml -f docker/compose/dev-overrides.yml --env-file docker/.env.local up -d
```

For production deployments with Cloudflare Tunnel and `traefik_dynamic.yml`, replace `dev-overrides.yml` with `docker/compose/production-overrides.yml`.

Services that start:

| Container  | Port             | Role          |
| ---------- | ---------------- | ------------- |
| `traefik`  | 80, 8080 (admin) | Reverse proxy |
| `api`      | 9001 (internal)  | .NET API      |
| `pwa`      | 3000 (internal)  | Next.js PWA   |
| `postgres` | 5432 (internal)  | PostgreSQL 18 |

The database schema is applied by the `psqldef` migration sidecar running `migrate.sh`, not by API startup.

---

## 3. Traefik routing

Traefik is the single entry point. It routes by path prefix:

| Path          | Destination   | Notes                                                       |
| ------------- | ------------- | ----------------------------------------------------------- |
| `/api/*`      | API container | Direct — **not** proxied through Next.js                    |
| `/api/stream` | API container | SSE requires `X-Accel-Buffering: no` (set by Traefik label) |
| `/*`          | PWA container | All other paths                                             |

**Why direct-to-API via Traefik, not through Next.js:** Next.js cannot stream long-lived SSE responses without buffering. Traefik routes `/api/` directly to the .NET API container, so `EventSource` connects to the same origin with no intermediary.

### `NEXT_PUBLIC_API_BASE_URL`

In a deployed environment behind Traefik, this variable must be **empty** (or unset). The PWA connects to `/api/stream` as a same-origin relative path — Traefik handles the routing. Setting it to a full URL in production causes the browser to bypass Traefik and hit the API container directly, which breaks SSE in most configurations.

```env
# Production (Traefik handles routing)
NEXT_PUBLIC_API_BASE_URL=

# Local dev (direct API access, bypass Traefik)
NEXT_PUBLIC_API_BASE_URL=http://localhost:9001
```

---

## 4. Cloudflare Tunnel (optional, recommended for remote access)

Cloudflare Tunnel gives your home-hosted stack a public HTTPS endpoint without port-forwarding or a static IP.

1. Create a tunnel in the [Cloudflare Zero Trust dashboard](https://one.dash.cloudflare.com)
2. Copy the tunnel token into `.env.local`:
   ```env
   CLOUDFLARE_TUNNEL_TOKEN=your-tunnel-token-here
   DOMAIN_NAME=yourdomain.dev
   ```
3. Configure the tunnel to route `yourdomain.dev` → `http://traefik:80`

All traffic flows: Browser → Cloudflare Edge → Tunnel → Traefik → API or PWA.

SSE works correctly through Cloudflare Tunnel as long as HTTP/2 is enabled (default for Cloudflare proxied records).

---

## 5. Authentication setup (Hearth)

WFS uses the **Hearth security model** — no user accounts, no OAuth, no email verification. Families share a single passphrase.

1. Set `HEARTH_SECRET` to any passphrase in `.env.local`. This must be **identical** in both the PWA and API environment configs — in the Docker Compose setup, a single `.env.local` supplies both.
2. Distribute the app URL and passphrase to family members.
3. On first visit, users select their name from the family member list. Validating the passphrase issues a signed `h_access` cookie (HMAC-SHA256). Subsequent requests carry the cookie automatically — no re-authentication needed.

> **Note:** Changing `HEARTH_SECRET` invalidates all existing sessions. Everyone will need to re-enter the passphrase on next visit.

---

## 6. Family member setup

Family members are managed in the app's Settings screen. Before the family can use the app, at least one family member profile must exist. On a fresh install:

1. Open the app URL
2. Navigate to **Settings → Family**
3. Add each family member by name
4. Share the app URL and `HEARTH_SECRET` passphrase

---

## 7. Backup and restore

**`DATA_ROOT` alone is not a complete household backup.** To protect both recipes/media and household state (members, preferences, meal plans, votes, weekly interest history, groceries, calendar events, and settings), back up **both**:

1. **PostgreSQL database** (via `pg_dump` or the online exact-recovery snapshot below), **and**
2. **`DATA_ROOT`** (original images, PDFs, hero images, and recipe sidecar files).

Keep backups on a separate device or failure domain; a second directory on the same disk does not protect against disk loss.

For full, verified household snapshots and exact restore (including `Recovery__BackupRoot`, preflight checks, and journal reconciliation), see [Online exact household recovery](docs/operations/exact-recovery.md).

**Operational disk sync (recipe/file merge, not a full restore):**

- `POST /api/management/sync/to-disk` — queues an in-place operational disk sync that atomically publishes `DATA_ROOT/sync/` (and dirty-checks per-recipe `recipe.info`/`recipe.json`).
- `POST /api/management/sync/from-disk` — merges supported files from `DATA_ROOT/sync/` and per-recipe metadata into the database; it is not an independent disaster-recovery restore and keeps unrelated destination rows.

See [Recovery exports](docs/operations/recovery-exports.md) for current sync coverage, compatibility requirements, and limitations.

**Disconnected recipe export & import (gifting a clean recipe library to a new household):**

Ready-to-run requests are in `api/src/RestClient/04-management.rest`.

```http
POST /api/management/recipes/export
Content-Type: application/json
Accept: application/json
X-Hearth-Secret: <HEARTH_SECRET>

{ "includeEmbeddings": true, "includeNotes": false }
```

- `includeEmbeddings` (default `true`): includes qualified `search.index.json` sidecars so the destination household can import without recomputing embeddings. Set to `false` to omit them.
- `includeNotes` (default `false`): omits household notes by default; set to `true` to preserve them.
- `exportId` (optional): if omitted, the server generates `recipes-yyyyMMdd-HHmmss-<6-hex>`. If provided, use letters, digits, dots, hyphens, or underscores only (max 128 chars, no `..`).

The endpoint enqueues the `recipes-export` workflow and returns `202 Accepted`:

```json
{
  "message": "Recipe export task enqueued.",
  "taskId": "<workflow-instance-id>",
  "exportId": "recipes-20261220-092500-abc123"
}
```

Poll completion with `GET /api/management/status` or `GET /api/workflows/instances/{taskId}` (using the returned `taskId`). The workflow writes atomically to `DATA_ROOT/exports/<exportId>/` on the server (it does not stream a download) and leaves the live recipe store untouched.

The bundle contains ready, non-deleted recipes (media, `recipe.json`, scrubbed `recipe.info`, and optional `search.index.json`), `ingredient-categories.csv`, and `manifest.json`, with personal household fields scrubbed (`addedBy`, `rating`, `lastCookedDate`, `cookedSuppressed`, `rotationHumanOff`, and `notes` unless `includeNotes: true`).

Copy `DATA_ROOT/exports/<exportId>/` to the destination server's `DATA_ROOT/exports/`, then import:

```http
POST /api/management/recipes/import
Content-Type: application/json
Accept: application/json
X-Hearth-Secret: <HEARTH_SECRET>

{ "exportId": "<exportId>", "conflictPolicy": "skip", "recomputeEmbeddings": false }
```

Hydrates recipes and ingredient categories with zero LLM extraction or hero-image calls and no placeholder family members. If embeddings were omitted or `"recomputeEmbeddings": true`, `search-reconciliation` is automatically enqueued.

> **NAS tip:** Point `DATA_ROOT` at a shared folder on your NAS that is already covered by your regular backup routine (e.g. Synology Hyper Backup), and include your PostgreSQL dumps (or `Recovery__BackupRoot` exact-recovery snapshots) in that backup routine as well. Recipe images are large; factor them into your backup storage estimates.

### Dreaming maintenance cycle

The API seeds a recurring `dreaming` workflow on startup. Each run prunes completed/failed workflow history older than 7 days, starts the operational `sync-to-disk` workflow, atomically replaces `DATA_ROOT/reports/dreaming-latest.md` (pruning retired `dreaming-YYYY-MM-DD.md` files), and schedules the next `dreaming` run.

| Variable            | Default     | What it does                                  |
| ------------------- | ----------- | --------------------------------------------- |
| `DREAMING_CRON_UTC` | `0 6 * * *` | UTC cron expression for the next Dreaming run |

Example:

```env
# Run Dreaming every day at 06:00 UTC
DREAMING_CRON_UTC=0 6 * * *
```

### Demo Mode (Showcase)

Demo Mode provides a resettable showcase environment without incurring AI costs or accumulating permanent visitor data.

| Variable                | Default     | What it does                                             |
| ----------------------- | ----------- | -------------------------------------------------------- |
| `DEMO_MODE`             | `false`     | Enables demo restrictions and reset workflows.           |
| `DEMO_RESTORE_CRON_UTC` | `0 3 * * *` | Frequency of the automated reset to the master snapshot. |

Capture and restore use immutable version-4 baselines under `DataRoot/demo/<baseline-id>` (selected via `DataRoot/demo/current`) and coordinated database/file publication (`POST /api/management/demo-capture`, `POST /api/management/demo-restore`, and `GET /api/management/status` for `demoSnapshotReady`).

See [Prepare and operate a resettable demo](docs/operations/prepared-demo.md) for private preparation, baseline validation, reset behavior, and diagnostics.

---

## 8. Automated recipe translation

WFS can automatically translate recipes into a target language (e.g., French or English) during the import and reimport process. This is controlled by an optional environment variable (default `NONE`).

| Variable                 | Valid Values                | What it does                                                                                                    |
| ------------------------ | --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `IMPORT_TARGET_LANGUAGE` | `English`, `French`, `NONE` | If set to a language, all new imports and reimports will be automatically translated. Set to `NONE` to disable. |

> **Note:** If `IMPORT_TARGET_LANGUAGE` is set to a language, triggering a **Reimport** on an existing recipe will overwrite its current text with the translated version.

---

## 9. Default application language

WFS supports English and French. You can set the initial language for new users via an environment variable. Individual users can still override this in their profile settings.

| Variable                     | Valid Values | What it does                                                                               |
| ---------------------------- | ------------ | ------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_DEFAULT_LOCALE` | `en`, `fr`   | Sets the default language for the PWA if no user preference or system default is detected. |

---

## 10. Semantic search configuration

Semantic search runs out of the box using trigram-based lexical retrieval. Vector-based hybrid search requires the configured Gemini embedding provider.

### Embedding provider

| Variable             | Default              | What it does                                                                                                                                          |
| -------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EMBEDDING_MODEL_ID` | `gemini-embedding-2` | The embedding model used to generate recipe vectors. Must match the model used when the index was built. Changing this value requires a full reindex. |

When `EMBEDDING_MODEL_ID` is set and an embedding provider is registered, the search pipeline uses hybrid retrieval: lexical trigram candidates merged with pgvector cosine-similarity candidates. If the embedding provider is unavailable or times out (300 ms budget per request), search falls back to lexical-only and reports `resultPath: "fallback-lexical"` — the user sees identical results with no error.

### Search index backup and restore

The operational sync-to-disk endpoint (`POST /api/management/sync/to-disk`) writes ready search embeddings to `DATA_ROOT/sync/search-embeddings.jsonl` (and prunes retired live `recipes/{id}/search.index.json` sidecars). On sync-from-disk (`POST /api/management/sync/from-disk`), the streamed embedding records are read and compatible `recipe_search_documents` rows are upserted — no re-embedding call is needed for compatible artifacts.

Compatibility check: `schemaVersion` must be `1` AND `embeddingModel` must match the current `EMBEDDING_MODEL_ID`. A mismatch marks the recipe as `index_status = pending` and schedules a background reindex. Lexical search remains available immediately.

### Elevated PIN (permanent delete)

Permanently deleting a recipe from the Recycle Bin requires an **elevated PIN**. This prevents accidental irreversible data loss.

| Variable               | Notes                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `ELEVATED_ACTIONS_PIN` | Any short PIN string. Not set by default. If unset, the purge endpoint returns HTTP 503 and permanent delete is unavailable. |

The PIN travels in the `X-Elevated-Pin` request header and is never written to the URL, query string, or response body.

> **Recommendation:** Set a numeric PIN of at least 6 digits in `.env.local` (matching `setup.sh`). Keep it separate from the `HEARTH_SECRET` passphrase — they serve different purposes.

```env
ELEVATED_ACTIONS_PIN=123456
```

---

## 11. Updating

```bash
git pull
docker compose -f docker/compose/infrastructure.yml -f docker/compose/apps.yml -f docker/compose/production-overrides.yml --env-file docker/.env.local pull
docker compose -f docker/compose/infrastructure.yml -f docker/compose/apps.yml -f docker/compose/production-overrides.yml --env-file docker/.env.local up -d
```

Schema changes are applied by the `psqldef` migration sidecar running `migrate.sh` using declarative diffing, not by API startup.

---

## 12. Structured logging and diagnostics

All containers emit single-line JSON to stdout/stderr with bounded Docker `local` rotation (`max-size: "10m"`, `max-file: "3"` per service; no container-local `logs/` files or external telemetry export):

- **API**: `.NET` JSON console logs carrying `TraceId`, `SpanId`, and workflow scopes (`WorkflowInstanceId`, `TaskId`, `ProcessorName`, `RecipeId`). Unhandled HTTP errors return the `X-Trace-Id` response header. Healthy `200` `/api/health` polls are suppressed.
- **PWA**: Emits single-line JSON via Next.js `onRequestError` on uncaught server request errors; production browser console stays quiet during normal flows.
- **Traefik**: Engine logs at `WARN` in JSON; access logs emit JSON only for `400-599` responses or requests taking at least `1s`. `Authorization`, `Cookie`, `X-Hearth-Secret`, and `X-Elevated-Pin` are redacted while `traceparent`, `tracestate`, and `X-Trace-Id` are preserved.
- **PostgreSQL 18**: Emits `jsonlog` to stderr for errors, lock waits (`log_lock_waits=on`), and statements taking at least `250ms` (`log_min_duration_statement=250`).

Common diagnosis commands:

```bash
# Correlate an API error using the X-Trace-Id response header
docker compose logs api | grep <traceId>

# Follow a background workflow task across retries and AI calls
docker compose logs api | grep <recipeId-or-taskId>

# Inspect slow queries or lock waits
docker compose logs postgres | grep '"error_severity"'
```

To temporarily inspect raw AI prompts or completions, set `Logging__LogLevel__Microsoft.Extensions.AI=Trace` and `Logging__LogLevel__RecipeApi.Services.Agents=Debug` on the `api` container, recreate it, and remove both overrides once debugging finishes. At default `Information` level, guest/hosting tokens (`/hosting/[redacted]`, `/api/hosting/guest/[redacted]`), user recipe descriptions, raw prompts/completions, and AI failure bodies over 2,048 characters are excluded or truncated.

### Optional lightweight log viewer (Dozzle)

If you want a browser UI for live container logs (~15 MB RAM), run a read-only local `Dozzle` container:

```yaml
services:
  dozzle:
    image: amir20/dozzle:latest
    restart: unless-stopped
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    ports:
      - "127.0.0.1:8888:8080"
    logging:
      driver: "local"
      options:
        max-size: "10m"
        max-file: "3"
```

Keep port `8888` bound to `127.0.0.1` and access it over SSH tunneling or an authenticated admin network rather than exposing the Docker socket UI publicly.

---

## Environment variable reference

See [`docker/.env.example`](docker/.env.example) and [`release-template/synology/.env.example`](release-template/synology/.env.example) for annotated templates. A Google Gemini API key is required (there is no model-free version). Recreate containers (`docker compose up -d`) after editing runtime `.env` values.

| Group                             | Variables & Defaults                                                                                                                                                                                                                                                                                                  |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Required secrets & auth**       | `POSTGRES_PASSWORD`, `HEARTH_SECRET`, `GEMINI_API_KEY`, `ELEVATED_ACTIONS_PIN` (6+ digits; empty disables Recycle Bin purge with HTTP 503), `Cors__AllowedOrigins` (mapped from `CORS_ALLOWED_ORIGINS` in `docker/compose/`)                                                                                          |
| **AI & translation**              | `GEMINI_MODEL_ID` (`gemini-helium`), `GEMINI_MODEL_ID_LITE` (`gemini-3.5-flash-lite`), `GEMINI_MODEL_ID_HERO` (`gemini-nano-banana-3`), `GEMINI_ENDPOINT` (`https://generativelanguage.googleapis.com/v1beta/openai/`), `GEMINI_MAX_OUTPUT_TOKENS` (`16384`), `IMPORT_TARGET_LANGUAGE` (`NONE` \| `English` \| `French`)                                             |
| **Search & embeddings**           | `EMBEDDING_MODEL_ID` (`gemini-embedding-2`), `EMBEDDING_DIMENSIONS` (`1536`), `EMBEDDING_MODEL_VERSION` (optional), `WFS_ENABLE_SEMANTIC_RETRIEVAL` (`true`), `WFS_SEMANTIC_CANDIDATE_LIMIT` (`50`), `WFS_SEARCH_CONFIGURATION_VERSION` (`hybrid-search-v1`)                                                          |
| **Calendar, interest & rotation** | `Calendar__TimeZone` (`America/Toronto` in Compose, `UTC` API fallback), `HISTORICAL_INTEREST_ENABLED` (`true`), `HISTORICAL_INTEREST_WEEKS` (`4`), `COOKED_COOLDOWN_WEEKS` (`4`), `DREAMING_ROTATION_ENABLED` (`true`), `DREAMING_CRON_UTC` (`0 6 * * *`)                                                            |
| **Exact recovery**                | `Recovery__BackupRoot` (optional absolute path outside `DATA_ROOT` / `RECIPES_ROOT`), `Recovery__WaitSeconds` (`5`, 1–60), `Recovery__MaxFreezeSeconds` (`30`, 1–3600)                                                                                                                                                |
| **Demo mode**                     | `DEMO_MODE` (`false`), `DEMO_RESTORE_CRON_UTC` (`0 3 * * *`)                                                                                                                                                                                                                                                          |
| **Workflow tuning**               | `WorkflowThrottle__Default` (`20`), `WorkflowThrottle__BackupDatabase` (`1`), `WorkflowThrottle__RestoreDatabase` (`1`), `WorkflowThrottle__DisasterRecovery` (`1`), `WorkflowRetry__MaxRetries` (`10`), `WorkflowRetry__QuietWindowStartHour` (`1`), `WorkflowRetry__QuietWindowEndHour` (`5`)                       |
| **Storage & database**            | `DATA_ROOT` (`/data` in containers), `RECIPES_ROOT`, `WORKFLOWS_ROOT` (defaults to packaged `AppContext.BaseDirectory/Workflows`, no `DATA_ROOT/workflows/` copy), `POSTGRES_USER` (`recipe_app`), `POSTGRES_DB` (`recipe_app_db`), `POSTGRES_PORT` (`5432`), `POSTGRES_CONNECTION_STRING`, `WFS_POSTGRES_DEBUG_PORT` (`5432`)                                                                                                                                      |
| **PWA**                           | Runtime: `API_INTERNAL_URL` (`http://api:9001`), `HEARTH_SECRET`, `DEMO_MODE`, `WFS_VERSION`. Build-time (`NEXT_PUBLIC_*`, baked into prebuilt Docker images): `NEXT_PUBLIC_API_BASE_URL` (empty behind Traefik), `NEXT_PUBLIC_COOKIE_DOMAIN`, `NEXT_PUBLIC_ENVIRONMENT`, `NEXT_PUBLIC_DEFAULT_LOCALE` (`en` \| `fr`) |
| **Infrastructure & tunnel**       | `WFS_VERSION`, `COMPOSE_FILE`, `CLOUDFLARE_TUNNEL_TOKEN`, `WFS_PROXY_NETWORK` (`cloudflare-proxy`), `WFS_PROXY_ALIAS`, `WFS_HTTP_PORT` (`9100`), `DOMAIN_NAME` (`pwa.wfs.localhost`), `TRAEFIK_HTTP_PORT`, `TRAEFIK_ADMIN_PORT`, `DOCKER_ENDPOINT`, `WFS_REGISTRY`, `TAG`                                             |
