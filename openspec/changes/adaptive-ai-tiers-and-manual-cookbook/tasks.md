# Tasks

## Wave 1 — Design & Specification

- [x] 1.1 Author `docs/design/visual-language/designs/adaptive-ai-cookbook-suite.html` and `adaptive-ai-cookbook-journeys.md`, index in `docs/design/visual-language-reference.md`, update `scripts/design/copy-rules.json`, and verify via `task design:check` (migrated from retired SVG boards).
- [x] 1.2 Author OpenSpec `proposal.md`, `design.md`, 11 capability delta `specs/*/spec.md`, and `tasks.md`; validate with `openspec validate adaptive-ai-tiers-and-manual-cookbook --strict` and `task spec:check`.

## Wave 2.0 — Phase 0 Contract, Kiota & Schema Anchor (Single Lead)

- [x] 2.0.1 Update `specs/openapi/{paths,schemas}/*.yaml` (`aiStatus`, `aiPausedReason`, `ai_status_changed`, `heroSource`, `isVegetarian`, `POST /api/settings/ai-status/{check,fill-unfinished}`, `POST /api/recipes/manual`, `PUT /api/recipes/{id}/hero`, `POST /api/recipes/{id}/ai-fill`, nullable `hero` on share); run `task openapi:bundle` and `task gen:client`.
- [x] 2.0.2 Add `hero_source` to `api/database/schema.d/010-core.sql`, `api/database/compatibility.d/150-adaptive-ai-tiers.sql`, `Recipe.cs`, `RecipeInfo.cs`, and `RecipeConfiguration`; run `task db:bundle`.
- [x] 2.0.3 Land `IAiCapabilityService`, DTOs, `SseEventPublisher` + `SseEventContractTests`, and PWA `AiCapabilityProvider` + client wrappers + mock defaults; verify `task openapi:check && task gen:client:check && task check:contracts && task typecheck`.

## Wave 2 — Parallel Phase 1 Implementation (`swarm-modularity`)

- [x] 2.1 (`api-ai-core`) Implement `AiCapabilityService`, `CapabilityGuardedChatClient`, Google quota/billing vs. RPM spike classification (`Google.GenAI.ApiException`), 4-boundary short-circuiting, `0ms` lexical search & zero `enrichment_paused` noise when not `active`, `BootstrapService`, and `SettingsController` endpoints. Verify: `task test:api:unit -- --filter "FullyQualifiedName~AiCapability|FullyQualifiedName~AdaptiveAiSearch"`.
- [x] 2.2 (`api-recipes-zero-ai`) Implement `ManualRecipeCreationService`, `UserRecipeHeroService` (`$0` `PUT /api/recipes/{id}/hero` + `heroSource = 'user'` protection), `ZeroAiUrlRecipeExtractor` (JSON-LD + fallback), Zero-AI PDFium card save, hero-less `wfs-share` `2.0`, `FoodMappingQualification` human `Resolve`, `isVegetarian` editing, and `RecipeAiFillService`. Verify: `task test:api:unit -- --filter "FullyQualifiedName~ZeroAi|FullyQualifiedName~HumanIngredientVocabulary"`.
- [x] 2.3 (`pwa-capture-and-detail`) Implement adaptive `/capture` (`ManualCaptureWorkspace`, `MultiBundleImportReview`, `PausedAiCaptureNotice` while preserving 1-tap AI-first when `active`), universal `RecipeCardPlaceholder`, `RecipeHeroEditControls`, `RecipeAiUpgradeActions`, `isVegetarian` editor toggle, hero-less `Share`, manual `RecipeImportIssueSheet`, and jargon-free EN/FR copy. Verify: `task test:unit -- src/components/capture src/components/recipes src/locales/locale-integrity.test.ts && task typecheck`.
- [x] 2.4 (`pwa-cooking-grocery-settings`) Implement `CooksModeOriginalCardFallback`, `UnlistedMealIngredientsNotice`, `AiReadingSettingsSection` + adaptive `CapturePaceSection` + support-detail tucking, adaptive Home subtitle + `"Finish recipe yourself"`, and stateful E2E mocks + `pwa/e2e/adaptive-ai-tiers.spec.ts` (`320px` EN/FR + `assertCookbookVisualA11y` AA/AAA + AI-first non-regression). Verify: `task test:unit -- src/components/planner src/components/profile src/components/home`.
- [x] 3.1 (`docs-guides`) Update `docs/user-guide.md`, `docs/install/{quick-start,gemini-key,updates,troubleshooting}.md`, `release-template/synology/README.md`, and `README.md`.

## Wave 3 — Phase 2 Integration & Full Verification (Single Lead)

- [x] 3.2 Update `release-template/synology/{compose.yaml,setup.sh,.env.example}` for optional `GEMINI_API_KEY`; regenerate `docs/generated/{feature-map,route-map}.md` (`task agent:features && task agent:map`).
- [x] 3.3 Run `task agent:boundaries`, `task lint:pwa`, isolated E2E (`WFS_PWA_PORT=3105 WFS_ISOLATED_RUNNER=1 task test:e2e -- adaptive-ai-tiers.spec.ts ...`), `task test:api`, `task test:database`, `task prepare -- <paths>`, `task verify -- <paths>`, and `WFS_PWA_PORT=3106 WFS_ISOLATED_RUNNER=1 task check:push:pwa SUITES='tonight planning recipes household'`.
