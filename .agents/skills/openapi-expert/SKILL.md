---
name: openapi-expert
description: Maintain approved API contracts, generated clients, examples and stateful mocks across WFS seams.
---

# OpenAPI procedure

Follow [contract/testing](../../core/contract-testing.md) and the selected scope:
approved contract → tests → implementation. Use [API design principles](api-design-principles.md)
for surface design. A divergent DTO, test, or log does not authorize a contract
rewrite. Resolve against approved intent; ask only for consequential changes not
covered by existing authorization. Review may end with findings only.

## Modular OpenAPI 3.1 partials & bundling

Author contract changes exclusively in domain partials under `specs/openapi/` listed
in [manifest.yaml](../../../specs/openapi/manifest.yaml). Read `manifest.yaml` and
[base.yaml](../../../specs/openapi/base.yaml) rather than loading the full bundled
`specs/openapi.yaml`:

- [base.yaml](../../../specs/openapi/base.yaml) and [components/meta.yaml](../../../specs/openapi/components/meta.yaml)
  use `0`-space top-level keys.
- `specs/openapi/schemas/<domain>.yaml` uses `4`-space indented schema keys (under `components.schemas`).
- `specs/openapi/paths/<domain>.yaml` uses `2`-space indented path keys (under `paths`).
- Register new partials in [manifest.yaml](../../../specs/openapi/manifest.yaml), and
  preserve `# --- <Section> ---` headers, flow-style YAML, and section order (raw-text
  Vitest contract tests inspect `specs/openapi.yaml`).

Never hand-edit `specs/openapi.yaml` or `pwa/src/lib/api/generated/**`. In multi-agent
work ([swarm-modularity](../swarm-modularity/SKILL.md) Phase 0), land contract partials,
`task gen:client`, and C# DTO stubs before parallel implementation; resolve merge
conflicts on bundled/generated files by resetting them and rerunning
`task openapi:bundle` + `task gen:client`. Resolve Kiota from `.config/dotnet-tools.json`,
settings from `pwa/src/lib/api/generated/kiota-lock.json`, and runtime packages from
`pwa/package.json` / `package-lock.json`; use version-matched
[OpenAPI 3.1.0](https://spec.openapis.org/oas/v3.1.0.html),
[JSON Schema 2020-12](https://json-schema.org/draft/2020-12/json-schema-validation),
and [Kiota guidance](https://learn.microsoft.com/en-us/openapi/kiota/using).

## Seam synchronization & static drift analyzers

1. **Discover the seam:** Locate the owning partials in `specs/openapi/manifest.yaml`
   and trace the controller/DTO, client wrapper, and mocks via `task agent:api` or
   `task agent:slice -- <route>` ([shared investigation](../../core/context-loading.md#investigation)).
2. **Author contract first:** Define paths, parameters, schemas, and schema-valid
   examples (deterministic UUIDs, empty collections, documented errors) in the domain
   partials. Keep [sse-stream-events.yaml](../../../specs/openapi/schemas/sse-stream-events.yaml)
   aligned with `SseEventPublisher`, `useScheduleStream.ts`, and
   [sse.ts](../../../pwa/e2e/mock-api/sse.ts).
3. **Bundle, regenerate & typecheck:** Run `task gen:client` (`scripts/agent/bundle_openapi.py`
   → `scripts/agent/kiota_client.py` → `pwa/scripts/fix-kiota-imports.js`) and validate
   with `task typecheck`. Non-destructive checks: `task openapi:check` (unique YAML
   keys, `#/...` `$ref` resolution, byte-for-byte bundle parity) and `task gen:client:check`.
4. **Satisfy static drift & reconciliation (`review:contracts`):**
   - `task agent:drift:schemas` (`scripts/agent/drift.py`): matches `components.schemas.<Name>`
     to `api/src/RecipeApi/Dto/<Name>.cs` or `<Name>Dto.cs`. Non-nullable C# properties/record
     params (`T Prop` or `required`) belong in `required: [...]`; nullable `T? Prop`
     must be omitted from `required` or typed as an OpenAPI 3.1 union (`type: [..., 'null']`);
     `[JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]` or matching JSON
     literal defaults (`default: 0` ↔ `int weekOffset = 0`) mark fields optional;
     `[JsonPropertyName("...")]` overrides camelCase matching.
   - `task agent:drift:routes` & `task agent:reconcile` (`scripts/agent/api_tools.py`):
     compare C# controller routes and Playwright `page.route(...)` calls against
     `specs/openapi.yaml`. Register mock routes with literal globs (`'**/api/...'`),
     regex literals (`page.route(/\/(?:backend\/)?api\/.../, ...)`), or the closed-form
     pathname loop rather than opaque dynamic helpers that static scanning cannot inspect.
   - `task agent:drift:mocks` (`scripts/agent/drift_mocks.py`): rejects non-UUID hardcoded
     `id: '...'` literals in `pwa/e2e/`; always use [mock-ids.ts](../../../pwa/src/testing/mock-ids.ts)
     (`MOCK_IDS`) and domain builders.
   - `task agent:drift:endpoints`: diffs live Development `/openapi/v1.json` against
     `specs/openapi.yaml` (reports `blocked` when the API is not running; production
     `:9001` omits `/openapi/v1.json`).
5. **Test & verify within scope:** Write seam regression tests before implementation,
   keep storage conversions explicit via [database](../database/SKILL.md), and include
   edited `specs/openapi/...` partials, `specs/openapi.yaml`, and regenerated
   `pwa/src/lib/api/generated/` paths in `task prepare -- <paths>` and `task verify -- <paths>`.

## Coverage, modular mocks & client wrappers

- **Modular builders & domain route mocks:** Place builders in `pwa/src/testing/builders/<domain>.ts`
  (re-exported via [builders.ts](../../../pwa/src/testing/builders.ts)) and Playwright
  handlers in `pwa/e2e/mock-api/routes/<domain>.ts` (`bootstrap`, `discovery`, `family`,
  `grocery`, `hosting-guest`, `hosting-host`, `management`, `recipes`, `schedule`,
  `system-capture`), composed by `setupCommonRoutes` in [mock-api.ts](../../../pwa/e2e/mock-api.ts)
  inside `runAsDefaultRoutes` ([fixtures.ts](../../../pwa/e2e/fixtures.ts)). Editing the
  owning domain route/builder keeps `test_ops.py` E2E impact narrowed to affected suites.
- **Stateful side effects & local/CI origins:** Match both local relative `/api/...`
  (`NEXT_PUBLIC_API_BASE_URL=''`) and CI `http://127.0.0.1:5001/api/...` paths, and
  mutate mock state so subsequent reads reflect writes (`route.continue()` is forbidden).
- **Client wrappers & Demo/Guest boundaries:** Household calls use
  [api-client.ts](../../../pwa/src/lib/api/api-client.ts) (`HearthAuthProvider` injecting
  `X-Family-Member-Id`, wrapped by `demoFetch` in [demo-session.ts](../../../pwa/src/lib/api/demo-session.ts)
  enforcing `X-Demo-Generation` and `412` refresh-without-replay) plus domain wrappers
  under `pwa/src/lib/api/`. Scoped guest calls use [hosting-guest.ts](../../../pwa/src/lib/api/hosting-guest.ts)
  without household `HEARTH_SECRET`.
- **Evidence limits:** `TestHostServiceRegistration` shares `Add*Services()` DI modules
  with `Program.cs` while swapping outer ports (`EF InMemory`, stub AI, mocked orchestrator).
  Static checks, mocked E2E, and InMemory TestServer checks never substitute for live API
  or PostgreSQL verification ([dotnet-dev](../dotnet-dev/SKILL.md), [database](../database/SKILL.md)).
