# Proposal

## Why

What's for Supper (WFS) currently requires `GEMINI_API_KEY` at deployment time (`release-template/synology/compose.yaml`, `setup.sh`) and substitutes `"none"` when blank (`AiServiceCollectionExtensions.cs`), causing search stalls, broken Home enrichment warnings, multi-day retry storms on Google quota/billing exhaustion, and blocked manual cookbook workflows. Households without an AI key (`unconfigured`) or with a limited Google AI budget (`paused`) need a first-class, warm Family Cookbook while preserving 100% of the 1-tap AI-first experience (`active`).

## Outcome and Scope

Deliver three cohesive runtime capability tiers (`aiStatus`: `unconfigured | paused | active`) strictly decoupled from `demoMode`:

- **No AI (`unconfigured`):** Complete Family Cookbook (planning, Discovery voting, Pass-the-Phone, Hosting, Cook's Mode, Groceries, `0ms` keyword search) plus 4 native Zero-AI intake paths (manual recipe creation + photos + `$0` real dish hero, Schema.org JSON-LD website link import with saved-link fallback, local PDFium card save, multi-file `.txt` `wfs-share` `2.0` import & hero-less sharing), with zero visible AI controls or jargon.
- **Limited AI Budget (`paused`):** Classify hard Google quota/billing/auth errors (including `Google.GenAI.ApiException`) separately from transient RPM spikes; short-circuit all 4 AI transports; preserve mid-capture originals/links/PDFs; show calm contextual notices only on `/capture`, Settings, and interrupted Home activity rows (zero global banner); resume manually only via Settings **Check again** or server restart.
- **Full AI (`active`):** Zero regression to 1-tap "Save & forget" capture, Economy/Fast pacing, `RecipeHeroAgent` illustrations, guided repair, Smart Sort, and hybrid search, enhanced with `$0` real dish hero protection (`heroSource = 'user'`) and on-demand AI gap-fill (`fill_missing` / `reread_original`).

**Exclusions (`D1`, `D3`, `D9`):** No app-side monthly dollar/token caps, no automatic daily quota probing, and no PWA UI for bulk library export/import (kept API-only).

## What Changes

- Add `aiStatus` (`unconfigured | paused | active`) and `aiPausedReason` to `GET /api/bootstrap` and SSE `ai_status_changed`.
- Add `GET /api/settings/ai-status`, `POST /api/settings/ai-status/check`, and `POST /api/settings/ai-status/fill-unfinished`.
- Add `heroSource` (`none | user | ai`) on `recipes`, `PUT /api/recipes/{id}/hero` (`$0` user dish photo protected from AI overwrite), `POST /api/recipes/manual`, `POST /api/recipes/{id}/ai-fill`, and `isVegetarian` on `UpdateRecipeDto`.
- Enable Zero-AI Schema.org JSON-LD URL import (with saved-link fallback), Zero-AI local PDFium card save, hero-less `wfs-share` `2.0` export/import, and deterministic `FoodVocabularyDefinitions.Resolve` on human-entered ingredients.
- Update `/capture`, card placeholders, Recipe Detail, Cook's Mode `View Original` fallback, Grocery 0-ingredient meal reminder, plain-language Settings, Home activity recovery, `docs/user-guide.md`, `docs/install/*`, and `release-template/synology/*`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-shell-bootstrap`: Project `aiStatus` (`unconfigured | paused | active`) and `aiPausedReason` on bootstrap and `ai_status_changed` SSE without conflating `demoMode`.
- `recipe-capture`: Support native Zero-AI manual creation, JSON-LD/fallback URL import, local PDFium card save, multi-file `.txt` batch import, and calm contextual `/capture` paused notice while preserving 1-tap AI-first capture when `active`.
- `capture-recovery`: Classify hard Google quota/billing rejections separately from RPM spikes, short-circuit AI transports when `paused`, surface `"Finish recipe yourself"` on interrupted Home captures, and resume manually via Settings **Check again** or restart.
- `recipe-media`: Add `heroSource` (`none | user | ai`), `$0` `PUT /api/recipes/{id}/hero` protected from later AI overwrites, and universal warm `bg-cream` placeholders across all card surfaces.
- `recipe-editing`: Add `isVegetarian` toggle in `UpdateRecipeDto` and Recipe Detail editor, deterministic `FoodVocabularyDefinitions.Resolve` on human-entered ingredients, and on-demand AI gap-fill (`fill_missing` / `reread_original`).
- `recipe-sharing`: Allow hero-less `wfs-share` `2.0` `.txt` export and import (`hero: null`) while preserving up to 5 originals.
- `cooking`: Surface Cook's Mode `View Original` and `Add ingredients & steps` fallback for ready recipes with `0` typed steps and saved originals/link.
- `grocery-shopping`: Display a quiet reminder in Grocery List when a planned meal for the viewed week has `0` listed ingredients.
- `search-indexing`: Short-circuit embedding generation and suppress `enrichment_paused` warnings when `aiStatus !== 'active'` while keeping lexical indexing instant.
- `recipe-search`: Short-circuit semantic vector calls in `0ms` when `aiStatus !== 'active'` so keyword search never stalls on a `2s` timeout.
- `installation-assistance`: Make `GEMINI_API_KEY` optional in `compose.yaml`, `setup.sh`, `.env.example`, and update `docs/user-guide.md` and `docs/install/*` for No-AI, Paused recovery, and adding AI later.

## Impact

- **Contracts & DB:** `specs/openapi/{paths,schemas}/*.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/**`, `api/database/{schema.d,compatibility.d}/`.
- **Backend:** `api/src/RecipeApi/Services/{Ai,Recipes,Search,Captures,FoodVocabulary,Management,Workflow}/`, `Controllers/`, `Infrastructure/DependencyInjection/`.
- **Frontend:** `pwa/src/components/{ai,capture,recipes,planner,profile,home}/`, `pwa/src/locales/{en,fr}/*.json`, `pwa/e2e/`.
- **Docs & Release:** `docs/user-guide.md`, `docs/install/*`, `release-template/synology/*`, `README.md`, `docs/design/visual-language/designs/adaptive-ai-cookbook-suite.html`, `docs/design/visual-language/designs/adaptive-ai-cookbook-journeys.md`.
