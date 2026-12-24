# Design

## Context and Existing Ownership

- **API (`api/src/RecipeApi/Program.cs`, `api/appsettings.json`)**: Uses four `Serilog.*` packages writing plain-text templates to stdout and a 1 GB/day rolling container file (`logs/recipeapi-.log`). Only four production files touch Serilog directly: `Program.cs`, `HostingPathMasker.cs`, `WorkflowSeeder.cs`, and `AiServiceCollectionExtensions.cs`.
- **HTTP Error & Request Handling (`ErrorHandlingMiddleware.cs`, `HostingPathMasker.cs`)**: Maps `KeyNotFoundException` (404), `ArgumentException` (400), `UnauthorizedAccessException` (401), and unhandled exceptions (500) to `{ status, message }` JSON while masking `/hosting/<token>` and `/api/hosting/guest/<token>`.
- **Workflows & AI (`WorkflowWorker.cs`, `SynthesizeRecipeProcessor.cs`, `AiExceptionHandler.cs`, `AiServiceCollectionExtensions.cs`)**: `Enrich.FromLogContext` is registered, but no `BeginScope` wraps task execution. `SynthesizeRecipeProcessor.cs` logs raw user `{Description}` at `Information`. `AiExceptionHandler.cs` copies `response.Content.ToString()` unbounded into `AiErrorDetail.ResponseBody`.
- **PWA (`pwa/src/instrumentation.test.ts`, `IdentityValidator.tsx`)**: `standard-telemetry-export` retired Sentrame/OTel; `instrumentation.test.ts` guards against re-introducing `lib/telemetry/*`. `IdentityValidator.tsx` still emits two unguarded `console.log` calls in production.
- **Infra (`docker/compose/*.yml`, `release-template/synology/compose*.yaml`)**: Traefik and PostgreSQL emit plain text with default verbosity; Compose services specify no Docker `logging:` cap.

## Decisions and Tradeoffs

| Tier / Seam | Decision | Alternative Rejected & Why |
| :--- | :--- | :--- |
| **.NET Logging Provider** | Built-in `builder.Logging.AddJsonConsole` (`IncludeScopes = true`, `TimestampFormat = "O"`, `ActivityTrackingOptions` for `TraceId`/`SpanId`); remove all `Serilog.*` packages and `logs/` file sink. | **Keep Serilog with `CompactJsonFormatter`**: Retains 4 external dependencies for capabilities built into `.NET 11`. |
| **HTTP Request & Error Pipeline** | Built-in `AddExceptionHandler<ApiExceptionHandler>()` + `UseExceptionHandler()` (preserving `{ status, message }` JSON + adding `X-Trace-Id` response header) and built-in `AddHttpLogging` + `IHttpLoggingInterceptor` (`HostingPathMasker.Mask`, drop `200` `/api/health`). | **Uncustomized RFC 9457 `ProblemDetails` body**: Would break existing OpenAPI error schemas (`specs/openapi/schemas/common.yaml`) and Kiota consumers expecting `{ status, message }`. |
| **Workflow Correlation** | Wrap task execution in `WorkflowWorker.cs` with `_logger.BeginScope` (`WorkflowInstanceId`, `TaskId`, `ProcessorName`, and `RecipeId` parsed when payload carries `recipeId`). | **Custom AsyncLocal correlation context**: Duplicates `Microsoft.Extensions.Logging` scopes already serialized by `JsonConsole`. |
| **AI Diagnostics & Bounds** | Add `Microsoft.Extensions.AI` `.UseLogging()` to the `IChatClient` pipeline (`AiServiceCollectionExtensions.cs`, `EconomyChatClientFactory.cs`); demote `SynthesizeRecipeProcessor` description/sample logs to `Debug`; truncate `AiErrorDetail.ResponseBody` at 2,048 chars (`...[truncated]`) after extracting JSON `error.code`/`error.message`. | **Custom chat-logging decorator**: `Microsoft.Extensions.AI` `.UseLogging()` already logs invocation metadata at `Information`/`Debug` and gates prompt/completion payloads behind `Trace`. |
| **PWA Server & Browser** | Add `pwa/src/instrumentation.ts` exporting only `onRequestError` (writes one JSON line to `console.error` with digest/path/routeType; no `register()` OTel setup, no `instrumentation-client.ts`); remove `IdentityValidator.tsx` `console.log` calls. | **Custom `debugLog.ts` / `pino`**: Next.js does not proxy `/api/*` in production, so extra logging libraries add bundle/dependency weight with near-zero signal. |
| **Edge, DB & Container Caps** | Traefik JSON logs (`WARN` engine; access log filtered to `statusCodes: ["400-599"]` or `minDuration: "1s"`, auth/cookie headers redacted, W3C trace headers preserved); Postgres 18 `-c logging_collector=off -c log_destination=jsonlog -c log_min_duration_statement=250 -c log_lock_waits=on`; Docker Compose YAML anchor / `logging: { driver: local, options: { max-size: "10m", max-file: "3" } }`. | **Grafana Alloy + Loki**: Exceeds the 2 GB Synology RAM budget; optional read-only `Dozzle` Compose snippet documented instead (~15 MB RAM). |

## First Observable Slice

1. **Entry point**: `GET /api/hosting/guest/<secret-token>` and an unhandled exception route with inbound `traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01` against `WebApplicationFactory<Program>`.
2. **Seams exercised**: `Program.cs` (`AddJsonConsole`, `UseHttpLogging` + `HostingPathLoggingInterceptor`, `UseExceptionHandler` + `ApiExceptionHandler`) → `HostingPathMasker`.
3. **Observable result**: Captured JSON console output contains valid single-line JSON with `"TraceId": "4bf92f3577b34da6a3ce929d0e0e4736"`, path `/api/hosting/guest/[redacted]` (zero occurrences of `<secret-token>`), response carries `X-Trace-Id: 4bf92f3577b34da6a3ce929d0e0e4736` and `{ "status": 500, "message": "An unexpected error occurred." }`, `GET /api/health` (`200`) produces zero HTTP access log lines, and zero `Serilog` or `OpenTelemetry` services exist in DI.

## Compatibility, Rollout and Reversal

- **Wire compatibility**: HTTP error JSON payloads remain identical (`{ status, message }` / controller-specific `{ status, code, message }`), so `specs/openapi.yaml`, generated Kiota client, and Playwright mocks require no breaking contract changes. `X-Trace-Id` is an additive response header.
- **Configuration compatibility**: Replace the `"Serilog"` block in `api/appsettings.json` and `api/appsettings.Development.json` with standard `.NET` `"Logging"` (`LogLevel` + `Console:FormatterName: "json"`). Operators overriding levels use standard env vars (`Logging__LogLevel__RecipeApi.Services.Agents=Debug`).
- **Telemetry retirement preservation**: `TelemetryRetirementTests.cs` and `pwa/src/instrumentation.test.ts` are updated to assert structured local diagnostics via `.NET` `ILoggerProvider` and Next.js `onRequestError` while keeping all zero-OTel/zero-Sentrame assertions intact.

## Operational Diagnosis

- **Trace an API error**: Read `X-Trace-Id` from browser DevTools network response → `docker compose logs api | grep <traceId>`.
- **Trace a background capture/dreaming task**: `docker compose logs api | grep <recipeId-or-taskId>` returns every scoped JSON line across retries and AI calls.
- **Inspect raw AI payloads temporarily**: Set `Logging__LogLevel__Microsoft.Extensions.AI=Trace` and `Logging__LogLevel__RecipeApi.Services.Agents=Debug` on `api` container; revert after debugging.
- **Sensitive data excluded at `Information`**: `h_access` cookies, `Authorization` headers, `/hosting/<token>` & `/api/hosting/guest/<token>` segments, user recipe descriptions, raw prompts/completions, and >2 KB upstream error bodies.
