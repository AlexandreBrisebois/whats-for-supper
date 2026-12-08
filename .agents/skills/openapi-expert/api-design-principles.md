# API design principles

For an approved API surface change, minimize what callers must know while keeping
operation semantics explicit. Preserve established compatibility and naming patterns;
a smaller endpoint count is not itself a simpler contract.

- **Resource vs. action & discriminated shapes:** Choose resource updates when
  modifying state fits the contract, and explicit action endpoints when a distinct
  domain operation has its own inputs, outcomes, or failure rules. Prefer explicit
  discriminated unions (such as `SupperPlanDto` `kind`: `'empty' | 'meal' | 'hosting' | 'notCooking' | 'mystery'`)
  and server-owned revision/idempotency tokens (`revision`, `expectedRevision`) over
  ambiguous nullable property bags or opaque payloads.
- **Generated client ergonomics:** Inspect the generated Kiota request builders and
  types for the affected operation. Keep parameters, optionality, response shapes, and
  documented errors usable by wrappers under `pwa/src/lib/api/`, with schema-valid
  examples for populated, empty, and failure cases.

## OpenAPI 3.1 presence, nullability & C# serialization

OpenAPI 3.1 follows JSON Schema 2020-12: `required` controls property presence, while
`type: [..., 'null']` (or `anyOf`/`oneOf` with `{ type: 'null' }`) controls null
values. Legacy OpenAPI 3.0 `nullable: true` alone does not widen a schema.

Because `Program.cs` configures `PropertyNamingPolicy = CamelCase`,
`DefaultIgnoreCondition = Never`, and `JsonStringEnumConverter`, nullable C# properties
without `[JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]` still
serialize `"field": null` on the wire. Align `required`, union `'null'` types, and C#
nullability across `specs/openapi/`, `api/src/RecipeApi/Dto/`, and `task agent:drift:schemas`.
Generated TypeScript optional/nullable fields are compile-time projections, not runtime
validators.

## WFS wire, Demo Mode, and security boundaries

- **Envelope vs. unwrapped endpoints:** [SuccessWrappingFilter.cs](../../../api/src/RecipeApi/Infrastructure/SuccessWrappingFilter.cs)
  wraps 2xx object responses in `{ "data": ... }` unless the controller/action has
  `[SkipWrapping]` ([SkipWrappingAttribute.cs](../../../api/src/RecipeApi/Infrastructure/SkipWrappingAttribute.cs),
  used for `/api/stream` SSE, binary media/share downloads, or raw responses) or returns
  `204` or errors ([ErrorHandlingMiddleware.cs](../../../api/src/RecipeApi/Middleware/ErrorHandlingMiddleware.cs)).
  [PdfCaptureOpenApi.cs](../../../api/src/RecipeApi/Infrastructure/PdfCaptureOpenApi.cs)
  is a bounded runtime transformer, not a substitute for `specs/openapi/`.
- **Demo Mode headers & refusals:** Reference `#/components/parameters/DemoGeneration`
  (`X-Demo-Generation` → `412` `DemoResetRequiredError` before mutation on stale/missing
  generation) on allowed household writes, `#/components/headers/DemoGeneration` on
  coordinated responses, and `#/components/responses/DemoAiUnavailable` (`403`
  `[DemoAiAction]`) or `DemoManagementUnavailableError` (`[DemoManagementAction]`) in
  [meta.yaml](../../../specs/openapi/components/meta.yaml) where applicable.
- **Household vs. capability-token security:** Global security allows `HearthSecret`
  (`X-Hearth-Secret`) or `HearthToken` (HMAC Bearer/cookie), paired with
  `X-Family-Member-Id` member context (an identity header, not a credential). Anonymous
  or capability-token routes (such as `/api/health` or `/api/hosting/guest/{token}...`)
  must declare `security: []` explicitly and keep capability tokens scoped without
  leaking household data. For client error handling, inspect [Kiota errors](https://learn.microsoft.com/en-us/openapi/kiota/errors).
