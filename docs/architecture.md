# Architecture

This is a concise technical reference for contributors and operators. For installation, start with the [quick start](install/quick-start.md) or the [home server installation reference](../release-template/synology/README.md). Published images and bundles do not by themselves qualify a particular host, backup destination or device.

```mermaid
flowchart LR
    Browser[Family browser] --> Proxy[Traefik]
    Proxy -->|all other paths| PWA[PWA]
    Proxy -->|/api| API[Recipe API]
    Proxy -->|/api/stream SSE| API
    API --> Database[(PostgreSQL + pgvector)]
    API --> Files[Recipe files]
    API -->|AI extraction, hero & embeddings| Gemini[Gemini]
```

## Application shape

- The PWA is the family-facing web application.
- The Recipe API owns household data, YAML-defined recipe/maintenance workflows, planning, and grocery state.
- WFS retains recipe facts (including ingredients, cuisine, meal types, and the vegetarian classifier) but does not interpret nutritional or dietetic health data. Any dietary interpretation is outside this application boundary.
- PostgreSQL (`pgvector` + `pg_trgm`) stores relational data and hybrid search documents, migrated on startup by the `migration` init container (`psqldef`); recipe files live on persistent local storage.
- Traefik gives the browser one origin: `/api` (including unbuffered `/api/stream` SSE) reaches the API and other paths reach the PWA.
- Gemini work runs in two tiers. **Fast** (live) calls complete in about 2 minutes. **Economy** work (No rush captures, hero regeneration, corpus rebuilds, bulk imports, backfills, bulk search embeddings) costs less: Flash text steps use Gemini Flex, while hero images and embeddings use the Gemini Batch API through durable `ai_batch_jobs` / `ai_batch_job_items` tables polled by the API (no inbound webhooks). See the [Gemini economy runbook](operations/gemini-batch-and-economy.md).
- Gemini is required for recipe extraction, hero illustration generation, and search embeddings (there is no model-free version); core household data remains local.

## Shared state and access

The authenticated PWA shell initializes core household state in a single client request (`GET /api/bootstrap` via `AppShellBootstrap`), hydrating family members, active Go-To status, feature flags, capture activity, active voting session, and the current week schedule into Zustand stores.

Planning, grocery, voting, capture/recipe-ready, search-index, and demo updates are shared through Server-Sent Events (`/api/stream`), ordered by a persisted monotonic `scheduleRevision` (`schedule_revision_state`) so household devices reconcile without manual refreshes or stale overwrites. A household uses a shared `HEARTH_SECRET` (with `ELEVATED_ACTIONS_PIN` gating destructive recovery/purge operations); the app also records the active family member in cookies (`x-family-member-id`) for requests and the event stream.

The documented public stack runs one API and one PWA on a single Docker host. SSE connections and broadcasts are held in the API process; they are not a durable or cross-replica event bus. Keep this single-instance topology rather than treating shared PostgreSQL alone as support for replicated API deployment.

## Where to read next

- [Family guide](user-guide.md) for the household experience.
- [Feature map](generated/feature-map.md) for user journeys, OpenSpec capabilities, and entry seams.
- [Route map](generated/route-map.md) for PWA routes, stores, API controllers/services, workflows, and schema cross-references.
- [Local development guide](../LOCAL_DEV_LOOP.md) for contributor setup.
