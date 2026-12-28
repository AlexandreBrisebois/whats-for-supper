# Proposal

## Why

Operators currently get low-signal, uncorrelated plain-text logs across tiers, duplicate container-local log files (`api/appsettings.json` writes 1 GB/day rolling files inside `logs/recipeapi-.log`), unbounded Docker container logs, and noisy/unbounded AI diagnostics (`SynthesizeRecipeProcessor.cs`, `AiExceptionHandler.cs`). Replacing third-party and hand-rolled logging code with built-in framework/platform JSON logging improves signal-to-noise while deleting dependencies and custom plumbing.

## Outcome and Scope

Deliver an end-to-end, built-in structured JSON logging baseline across all five runtime tiers (Traefik edge, Next.js PWA, .NET 11 API/workflows/AI, PostgreSQL 18, and Docker Compose host runtime) with automatic W3C trace correlation, token/payload redaction, and bounded disk usage.

**In scope:**
- Traefik JSON engine (`WARN`) + filtered JSON access logs (`400-599` or `>= 1s`) + W3C `traceparent` propagation.
- Next.js server `onRequestError` JSON logging (`pwa/src/instrumentation.ts`), removal of noisy browser `console.log` calls, and optional `traceId` correlation on API unhandled-error responses (`X-Trace-Id` header + non-breaking wire error handling).
- `.NET 11` built-in `AddJsonConsole` (`IncludeScopes`, `Activity` `TraceId`/`SpanId`), ASP.NET Core `IExceptionHandler` + `HttpLogging` (`IHttpLoggingInterceptor` replacing Serilog request logging while preserving `HostingPathMasker` token redaction), `ILogger.BeginScope` for workflow/task/recipe correlation, `Microsoft.Extensions.AI` `.UseLogging()` pipeline integration, and bounded `AiErrorDetail.ResponseBody`.
- Removal of all four `Serilog.*` NuGet packages and container-internal file sinks.
- PostgreSQL 18 native `jsonlog` filtered to errors, lock waits, and slow queries (`>= 250ms`).
- Docker `local` log driver caps (`max-size: 10m`, `max-file: 3`) across development, production, and Synology Compose templates, plus concise operator reference in `DEPLOY.md` and `release-template/synology/README.md` (with optional `Dozzle` viewer recipe).

**Out of scope:**
- External/remote telemetry collectors, OTLP exporters, or Sentrame re-introduction (`standard-telemetry-export` remains fully enforced).
- Custom client-side logging wrappers (`debugLog.ts` / `wfs:debug` will not be built).

## What Changes

- Remove `Serilog.AspNetCore`, `Serilog.Sinks.Console`, `Serilog.Sinks.File`, and `Serilog.Enrichers.Environment` from `api/RecipeApi.csproj`; configure built-in `.NET 11` `JsonConsole` on stdout only (`api/src/RecipeApi/Program.cs`, `api/appsettings.json`).
- Replace `api/src/RecipeApi/Middleware/ErrorHandlingMiddleware.cs` and `UseSerilogRequestLogging` with built-in ASP.NET Core `IExceptionHandler` (preserving existing `{ status, message }` JSON wire compatibility and emitting `X-Trace-Id`) and built-in `HttpLogging` (`IHttpLoggingInterceptor` redacting `/hosting/<token>` and `/api/hosting/guest/<token>` and skipping `/api/health` 200 noise).
- Correlate background workflow execution via `ILogger.BeginScope` (`WorkflowInstanceId`, `TaskId`, `ProcessorName`, `RecipeId`) in `api/src/RecipeApi/Services/Workflow/WorkflowWorker.cs`.
- Wire built-in `Microsoft.Extensions.AI` `.UseLogging()` in `api/src/RecipeApi/Infrastructure/DependencyInjection/AiServiceCollectionExtensions.cs` and `EconomyChatClientFactory.cs`, demote user recipe descriptions/samples from `Information` to `Debug`/`Trace`, and cap `AiErrorDetail.ResponseBody` to a bounded snippet (2 KB) in `api/src/RecipeApi/Services/Ai/AiExceptionHandler.cs`.
- Add Next.js built-in `pwa/src/instrumentation.ts` (`onRequestError` structured JSON to stderr, no remote export) and remove unguarded `console.log` calls in `pwa/src/components/identity/IdentityValidator.tsx`.
- Configure Traefik filtered JSON logs + `traceparent` forwarding, PostgreSQL 18 `jsonlog` (`log_min_duration_statement=250ms`, `log_lock_waits=on`), and Docker `local` log rotation (`10m` × `3`) across `docker/compose/*.yml` and `release-template/synology/compose*.yaml`.

## Capabilities

### New Capabilities

- `operator-structured-logging`: Built-in structured JSON logging, W3C request and background-workflow correlation, guest-token/AI payload redaction and bounds, high-signal proxy/database filtering, and bounded container log retention across deployed tiers.

### Modified Capabilities

<!-- None. `standard-telemetry-export` explicitly preserves zero external OTel/Sentrame export while leaving local ordinary logging changes to a separate owner decision. -->

## Impact

- **API & Dependencies**: `api/RecipeApi.csproj`, `api/packages.lock.json`, `api/appsettings.json`, `api/appsettings.Development.json`, `api/src/RecipeApi/Program.cs`, `api/src/RecipeApi/Infrastructure/HostingPathMasker.cs`, `api/src/RecipeApi/Infrastructure/WorkflowSeeder.cs`, `api/src/RecipeApi/Middleware/ErrorHandlingMiddleware.cs`, `api/src/RecipeApi/Infrastructure/DependencyInjection/AiServiceCollectionExtensions.cs`, `api/src/RecipeApi/Services/Ai/AiExceptionHandler.cs`, `api/src/RecipeApi/Services/Agents/SynthesizeRecipeProcessor.cs`, `api/src/RecipeApi/Services/Workflow/WorkflowWorker.cs`.
- **API Tests**: `api/src/RecipeApi.Tests/Integration/TelemetryRetirementTests.cs`, `api/src/RecipeApi.Tests/Integration/HostingSlice1Tests.cs`, `api/src/RecipeApi.Tests/Infrastructure/TestHostServiceRegistration.cs`, plus new structured-logging/redaction/bounds unit and integration tests.
- **PWA**: `pwa/src/instrumentation.ts`, `pwa/src/instrumentation.test.ts`, `pwa/src/components/identity/IdentityValidator.tsx`.
- **Infrastructure & Docs**: `docker/compose/infrastructure.yml`, `docker/compose/apps.yml`, `docker/compose/traefik_dynamic.yml`, `release-template/synology/compose.yaml`, `release-template/synology/traefik.yml`, `DEPLOY.md`, `release-template/synology/README.md`.
