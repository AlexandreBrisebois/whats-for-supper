# Design

## Context and Existing Ownership

Grounded in `docs/design/visual-language/designs/adaptive-ai-cookbook-suite.html` and `adaptive-ai-cookbook-journeys.md`, `docs/design/plans/adaptive-ai-tiers-and-manual-cookbook-plan.md`, and current source:

- `api/src/RecipeApi/Infrastructure/DependencyInjection/AiServiceCollectionExtensions.cs` previously substituted `"none"` for empty `GEMINI_API_KEY`.
- `api/src/RecipeApi/Services/Ai/AiExceptionHandler.cs`, `WorkflowTaskExecutor.cs`, and `AiBatchSubmitter.cs` retried hard `429` quota exhaustion and did not map `Google.GenAI.ApiException`.
- `api/src/RecipeApi/Services/Recipes/RecipeHeroAgent.cs` (`8` ctor deps, `2` `= null` ratchets) must receive zero new constructor parameters.
- `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/components/recipes/RecipeDetailSheet.tsx`, `pwa/src/components/planner/GroceryList.tsx`, and `pwa/src/components/capture/minimal/PhotoCaptureSection.tsx` are high-churn hotspots; new behavior is diverted into dedicated collaborator files.

## Decisions and Tradeoffs

1. **Runtime `AiCapabilityService` (`unconfigured | paused | active`) decoupled from `DemoModeOptions`:**
   - Starts `unconfigured` when `GEMINI_API_KEY` is blank/whitespace; starts `active` otherwise.
   - Transitions `active -> paused` (`limit_reached`) on hard Google quota/billing/key failures (`429` with `RESOURCE_EXHAUSTED`, `quota`, `billing`, or `limit: 0`; `403`; `400`/`401` invalid key; across `ClientResultException`, `HttpRequestException`, and `Google.GenAI.ApiException`) while leaving brief RPM/high-demand `429` spikes transient.
   - Enforced at all 4 AI boundaries: `CapabilityGuardedChatClient` (`IChatClient`), `RecipeHeroAgent` / `WorkflowTaskExecutor`, `GeminiEmbeddingProvider`, and `GeminiBatchClient` / `AiBatchSubmitter`.
   - Resumes manually only via `POST /api/settings/ai-status/check` (lightweight Gemini probe) or server restart (`D3`).
2. **Real Dish Hero Protection (`hero_source`: `'none' | 'user' | 'ai'`):**
   - `PUT /api/recipes/{id}/hero` uses `ImageService.NormalizeHeroBytes` at `$0` and sets `hero_source = 'user'`.
   - `RecipeHeroAgent`, `HeroImageBatchResultHandler`, `RecipeAiFillService`, and `RecipeMediaService` never overwrite `hero_source = 'user'` unless explicit `"Create illustrated photo"` (`force = true`) is triggered.
3. **Zero-AI Intake & Vocabulary Linking:**
   - `ManualRecipeCreationService` (`POST /api/recipes/manual`), `ZeroAiUrlRecipeExtractor` (Schema.org JSON-LD + saved-link fallback), `PdfCaptureService` (local PDFium page render -> ready card), and `RecipeShareBundleService` (`hero: null` allowed) operate with zero AI calls.
   - `FoodMappingQualification` runs `FoodVocabularyDefinitions.Resolve` deterministically on human-entered `shopping.name` (preserving unmatched custom names and explicit `protected_clear`).

## First Observable Slice

Phase 0 lands `specs/openapi/{paths,schemas}/*.yaml` -> `specs/openapi.yaml` -> Kiota client -> `recipes.hero_source` SQL/EF column -> `IAiCapabilityService` + DTOs + `AiCapabilityProvider`.

## Placement & Ownership Table (Phase 1 Parallel Workers)

| Slice / Worker                      | Owned Files                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Choke Point / Hotspot Avoided                                   | Slice Command                                                                           |
| :---------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------- | :-------------------------------------------------------------------------------------- |
| `api-ai-core` (2A)                  | `Services/Ai/{AiCapabilityService,CapabilityGuardedChatClient,AiExceptionHandler,GeminiEmbeddingProvider}.cs`, `Services/Ai/Batch/{GeminiBatchClient,AiBatchSubmitter}.cs`, `Services/Search/*`, `Services/Workflow/WorkflowTaskExecutor.cs`, `Services/Captures/CaptureActivityReader.cs`, `Services/Management/BootstrapService.cs`, `Controllers/SettingsController.cs`                                                                                                          | Zero new `RecipeHeroAgent` ctor deps                            | `task test:api:unit -- --filter "FullyQualifiedName~AiCapability\|AdaptiveAiSearch"`    |
| `api-recipes-zero-ai` (2B)          | `Services/Recipes/{ManualRecipeCreationService,UserRecipeHeroService,ZeroAiUrlRecipeExtractor,RecipeAiFillService,ImageService,RecipeMediaService,RecipeShareBundleService,RecipeShareBundleSerializer,RecipeMutationService,RecipeMapper}.cs`, `Services/Portability/*`, `Services/Captures/PdfCaptureService.cs`, `Services/FoodVocabulary/FoodMappingQualification.cs`, `Controllers/{Recipe,RecipeIngestion,RecipeMedia,PdfCapture}Controller.cs`                               | Diverts `RecipeImportAndStatusService` into focused services    | `task test:api:unit -- --filter "FullyQualifiedName~ZeroAi\|HumanIngredientVocabulary"` |
| `pwa-capture-and-detail` (2C)       | `components/capture/manual/*`, `components/capture/{CaptureWithPdf,MinimalCapture}.tsx`, `components/recipes/RecipeCardPlaceholder.tsx`, `components/recipes/detail/{RecipeHeroEditControls,RecipeAiUpgradeActions,RecipeDetailHeroAndHeader,RecipeDetailReadingBody,RecipeDetailToolbar,RecipeEditorMetadataFields,useRecipe*}.tsx`, `RecipesListView.tsx`, `RecipeStackCard.tsx`, `DiscoveryCard.tsx`, `locales/{en,fr}/{capture,recipes}.json`                                   | Leaves `PhotoCaptureSection.tsx` & `RecipeDetailSheet.tsx` lean | `task test:unit -- src/components/capture src/components/recipes`                       |
| `pwa-cooking-grocery-settings` (2D) | `components/planner/cooks-mode/CooksModeOriginalCardFallback.tsx`, `components/planner/grocery-list/UnlistedMealIngredientsNotice.tsx`, `components/profile/AiReadingSettingsSection.tsx`, `components/profile/{CapturePaceSection,FailedCapturesSection}.tsx`, `SettingsPageContent.tsx`, `HomeSections.tsx`, `CaptureActivitySheet.tsx`, `locales/{en,fr}/{grocery,home,household,planner}.json`, `e2e/mock-api/**`, `e2e/adaptive-ai-tiers.spec.ts`, `scripts/ci/e2e-suites.cjs` | Diverts `CooksMode.tsx` & `GroceryList.tsx`                     | `task test:unit -- src/components/planner src/components/profile src/components/home`   |
| `docs-guides` (3A)                  | `docs/user-guide.md`, `docs/install/{quick-start,gemini-key,updates,troubleshooting}.md`, `release-template/synology/README.md`, `README.md`                                                                                                                                                                                                                                                                                                                                        | Pure `documentation` class                                      | `task verify -- <docs>`                                                                 |

## Persistence and Side Effects

- `recipes.hero_source` (`'none' | 'user' | 'ai'`, default `'none'`) is added in `api/database/schema.d/010-core.sql` and `api/database/compatibility.d/150-adaptive-ai-tiers.sql`.
- Manual creation, URL JSON-LD/fallback, and Zero-AI PDF card save commit the `Recipe` (`is_ready = true`), `RecipeSearchDocument` (`index_status = 'ready'`), and disk `recipe.info` together so lexical search is immediately consistent.
