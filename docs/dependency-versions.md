# Dependency compatibility

## .NET & API

The .NET stack uses GA runtime/SDK builds in containers and CI (`11.0.0-resolute-chiseled` / `11.0.100-resolute`, CI `dotnet-version: '11.0.100'`) with `global.json` pinning SDK **11.0.100-rc.2.26504.105** (`rollForward: latestPatch`, `allowPrerelease: true`).

- **Core framework & EF**: `Microsoft.AspNetCore.OpenApi`, `Microsoft.AspNetCore.Mvc.Testing`, `Microsoft.EntityFrameworkCore`, and `Npgsql.EntityFrameworkCore.PostgreSQL` are at **11.0.0**. `api/Directory.Build.props` pins `Microsoft.EntityFrameworkCore.Relational` and `Microsoft.EntityFrameworkCore.Relational.Design` at **11.0.0-rc.3.26522.148** to avoid transitive conflicts with the Npgsql provider; update EF Core and Npgsql together when upgrading.
- **API & test packages**: `Microsoft.Agents.AI` **1.28.0**, `Microsoft.Extensions.AI.OpenAI` **11.0.1**, `Microsoft.OpenApi` **3.11.1**, `Google.GenAI` **2.3.0**, `System.ClientModel` **1.17.0**, `YamlDotNet` **18.1.0**, `Serilog.AspNetCore` **11.0.0**, `PDFtoImage` **5.4.0** (matching `pdfium-binaries` `chromium/7961` notices in `api/Dockerfile`), `Microsoft.NET.Test.Sdk` **18.12.0**, `xunit` **2.9.3**, `xunit.runner.visualstudio` **4.0.1**, `coverlet.collector` **10.1.1**, `Moq` **4.21.0**, and `FsCheck.Xunit` **3.6.0**.
- **NuGet lockfiles**: Both `api/RecipeApi.csproj` and `api/src/RecipeApi.Tests/RecipeApi.Tests.csproj` commit NuGet lockfiles (`packages.lock.json`). CI (`CI=true` in `api/Directory.Build.props`) and API container builds use `--locked-mode` restore; after an intentional package update, refresh both locks locally and verify `dotnet restore api/src/RecipeApi.Tests/RecipeApi.Tests.csproj --locked-mode`.
- **EF/Npgsql query workaround**: `api/src/RecipeApi/Services/ImportReports/RecipeImportReportService.cs` keeps parameterized `ExecuteSqlAsync` PostgreSQL updates for recipe-import attempt-start and success because the provider cannot translate primitive-array membership inside `ExecuteUpdate`. The updates remain atomic and retain recipe and workflow-attempt guards.

## Node, PWA & Tooling

- **Node & npm**: Use Node **26.13.1** from `.nvmrc` (`pwa/package.json` allows `>=26.12.0 <27`) and npm **11.21.1** (`packageManager` in `pwa/package.json`), then `npm ci` in `pwa/`. CI, setup tasks, and PWA images use the same versions. npm 12.2.0 was not selected because its default URL-fetch policy rejected the existing Tailwind WASM tarball during clean resolution; replacement can be reconsidered when that dependency path installs normally.
- **PWA stack**: `next` and `eslint-config-next` **^16.5.0**, `react` and `react-dom` **^19.3.1**, `tailwindcss` and `@tailwindcss/postcss` **^4.3.5**, `framer-motion` **^14.14.0**, `lucide-react` **^1.87.0**, `zustand` **^5.1.0**, `@playwright/test` **^1.65.2**, `vitest` and `@vitest/coverage-v8` **^5.1.2**, `prettier` **^3.10.2**, and `knip` **^6.50.0**.
- **Pinned lint/type ranges**: ESLint stays at **^9.39.5** because Next's imported lint plugins exclude ESLint 10 in their peer ranges. TypeScript stays at **^6.0.3** because `typescript-eslint` requires `<6.1.0`.
- **Kiota**: `.config/dotnet-tools.json` pins `microsoft.openapi.kiota` at **1.39.0** (`rollForward: false`); its TypeScript runtime packages (`@microsoft/kiota-*` in `pwa/package.json`) align at **^1.0.0-preview.115**.
- **CLI & Python tooling**: OpenSpec CLI (`@fission-ai/openspec`) is installed unpinned in local setup and CI; Task (`@go-task/cli`) is pinned at **3.54.0** in CI. `scripts/requirements.txt` pins `PyYAML` **6.0.4**, `ruff` **0.11.4**, and `vulture` **2.14**.

## Containers & Infrastructure

- **Base & runtime images**: Ubuntu **resolute** and Alpine **3.23** (`node:26.13.1-alpine3.23`).
- **Database & migrations**: PostgreSQL **18** — the database image uses `pgvector/pgvector:0.8.7-pg18-trixie`, and the migration image (`api/database/Dockerfile`) uses `postgres:18.7-trixie` and `sqldef/psqldef:3.11.30`.
- **Edge & deployment**: `traefik:v3.7.19` and `cloudflare/cloudflared:2026.11.1` are pinned in the Compose stack and Synology release template. `aws-lambda-adapter:1.1.0` is pinned for the demo Lambda stage in `api/Dockerfile`.

## Automated updates

`.github/dependabot.yml` covers NuGet, npm, GitHub Actions, the three Dockerfiles, the Synology Compose files, the .NET SDK, pip and pre-commit. Minor and patch updates arrive as one pull request per ecosystem and majors arrive separately. Security updates are not grouped. ESLint, `postgres` and `pgvector/pgvector` majors are ignored; a Postgres or pgvector major needs a data migration plan. OpenSpec is installed unpinned, so it is current at each install.

`scripts/agent/tests/test_linked_versions.py` runs on every pull request and fails when linked copies disagree, so a Dependabot pull request that bumps only one copy stays red until the others are updated on the same branch.

## Manual bumps

| Linked version        | Dependabot bumps                                                            | Update by hand                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node **26.13.1**      | `pwa/Dockerfile`                                                            | `.nvmrc`                                                                                                                                                |
| npm **11.21.1**       | nothing                                                                     | `pwa/package.json` (`packageManager`, `engines`), `pwa/Dockerfile`, `.github/actions/setup-pwa`, `tasks/setup.yml`, `scripts/ci/production-browser.cjs` |
| .NET SDK **11.0.100** | `global.json`, `api/Dockerfile`                                             | `.github/actions/setup-api`, `.github/workflows/codeql.yml`                                                                                             |
| Task **3.54.0**       | nothing                                                                     | both installs in `.github/workflows/validate.yml`                                                                                                       |
| pgvector image        | `release-template/synology/compose.yaml`                                    | `docker/compose/infrastructure.yml`; tag **and digest** of the CI service in `validate.yml`                                                             |
| Postgres major        | nothing (ignored)                                                           | `docker/compose/infrastructure.yml`, `api/database/Dockerfile`, and the files above                                                                     |
| Traefik               | `release-template/synology/compose.yaml`                                    | `docker/compose/infrastructure.yml`                                                                                                                     |
| cloudflared           | `release-template/synology/compose.tunnel.yaml`, `cloudflared/compose.yaml` | `docker/compose/production-overrides.yml`                                                                                                               |

Also not automated, and not checked by the test:

- `docker/compose/` images (Dependabot does not read those filenames), including `alpine` in `ci-overrides.yml`, and the floating tags in the older `docker/docker-compose.*.yml` files.
- `.config/dotnet-tools.json` (Kiota), `aws-lambda-adapter` in `api/Dockerfile`, and the PDFium notice downloads there.

`global.json` still names the **11.0.100 release candidate** while CI and containers use the GA SDK. The test compares only the numeric version.

## Verification note

A successful restore or install alone does not establish runtime compatibility: API/PostgreSQL tests, browser tests, generated-client parity (`task gen:client:check`), and the container smoke gate remain required before publication to `main`.
