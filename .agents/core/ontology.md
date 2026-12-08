# Ubiquitous Language & Harness Ontology

Shared product, domain, and harness meanings across What's For Supper (WFS).
These definitions orient navigation and prevent naming drift; they introduce no
new runtime types. Approved OpenSpec specifications and `specs/openapi/` own
normative behavior and wire schemas. For user-journey-to-code mapping, see
[feature-map.md](../../docs/generated/feature-map.md) and
[route-map.md](../../docs/generated/route-map.md).

## 1. Product & Domain Ubiquitous Language

| User / Domain Term | Authoritative Meaning & Disambiguation | Primary Seam / Representation |
| :--- | :--- | :--- |
| **Supper Plan** | Polymorphic plan for one deployment-local date: `empty`, `meal` (1+ dishes), `hosting` (`open` or `chosen`, with optional `dishes[]`), `notCooking` (`order_in`, `eating_out`, `custom`), or `mystery` (`CalendarEventStatus = 3` for non-cooking). | `SupperPlanDto`, `CalendarEvent`, `supperPlan.ts`, `meal-planning`, `non-cooking-plans` |
| **Headline vs. Side Dish** | Every `meal` plan has one primary `main` dish (`headlineDish`) plus optional `side`, `appetizer`, `dessert`, or `other` dishes. | `SupperDish`, `ScheduleService.Dishes.cs`, `supper-dishes` |
| **Prepared vs. Cooked** | **Cooked** (`Cuisiné`) when `preparedOn === supperDate` (same-day completion); **Prepared** (`Préparé`) when `preparedOn < supperDate` (made ahead without re-shopping). _Avoid:_ `"Already prepared"`, `"Déjà préparé"`. | `CooksMode.tsx`, `PreparationStatus.tsx`, `ScheduleService.Preparation.cs`, `cooking` |
| **Supper Servings vs. Usual Portions** | **Usual portions** is the household default in settings; **Supper servings** is a dated/per-dish portion override (including planned leftovers) that scales cooking steps and weekly groceries. | `SupperServing`, `SupperServingsController`, `UsualPortionsSection.tsx`, `supper-servings` |
| **Skip / Pivot & Disposition** | Changing or skipping an already planned supper (`SkipRecoveryDialog` / `PlanningPivotSheet`) requires an explicit disposition for the displaced meal: _tomorrow_, _plan later / next week_, or _drop_. | `useTonightRecoveryFlow.ts`, `ScheduleService.Defer.cs` / `Tomorrow.cs`, `tonight-meal-decisions`, `meal-rescheduling` |
| **Go-To Meals** | Household standby staple recipes surfaced for fast tonight recovery and quick filtering (under **Recipes**, distinct from member ratings or weekly votes). _Avoid:_ `cookbook` as nav label. | `GoToController`, `GoToService`, `gotoStore.ts`, `recipe-rotation` |
| **Discovery, Quick Votes & Pass-the-Phone** | Swipeable candidate deck (`/discovery`) feeding a weekly `VotingRoundState` (`collecting` → `converged`). **Pass-the-Phone** (`handoffLock`) sequences turns for kids/members sharing one device; **Weekly Household Interest** retains positive signals across rounds. _Avoid:_ `ballot`. | `DiscoveryController`, `passThePhone.ts`, `quick-votes.ts`, `WeeklyHouseholdInterest`, `recipe-discovery` |
| **Hosting Occasion & Borrowed Turn** | Dated special occasion (`HostingOccasion`) where guests vote on **Menu ideas** (`shortlist`, distinct from scheduled `SupperPlan` dishes) via capability token (`/hosting/[token]`) or an expiring in-person **Borrowed Turn** (`HostingHandoffGrant`) without `HEARTH_SECRET`. _Avoid:_ `event`, `gathering`. | `HostingController`, `HostingService`, `hosting-guest.ts`, `HostingPassThePhone.tsx` |
| **Capture, Structured Content & Import Report** | Async ingestion from photo, URL, text description, or PDF (`WorkflowInstance` / `RecipeAgent`) producing step-linked `StructuredContent` and optional `RecipeImportReport` quality/repair flags. | `CapturesController`, `PdfCaptureController`, `StructuredRecipeContentStore`, `recipe-capture`, `recipe-quality` |
| **Food Vocabulary vs. Household Override** | Server-seeded bilingual canonical food dictionary (`FoodVocabularyStore`) vs. household-protected shopping labels and aisle sections (`HouseholdFoodOverride`) driving grocery aggregation. | `FoodsController`, `GroceryRecomputeService`, `GroceryCheckCoordinator`, `grocery-shopping` |
| **Deployment Calendar** | Server-owned civil timezone (`Calendar__TimeZone`) defining `today`, Monday-anchored `currentWeekStartDate`, `referenceWeekStartDate`, and `weekOffset`. Clients consume captured snapshots rather than local browser midnight. | `DeploymentCalendar`, `deployment-calendar.ts`, `IClock`, `deployment-calendar`, `application-time` |
| **Hearth Secret, Member Context & Demo Mode** | Shared household passphrase (`HEARTH_SECRET` → HMAC `h_access` cookie / Bearer token) paired with `X-Family-Member-Id`. **Demo Mode** is a resettable showcase guarded by `[DemoAiAction]` and generation-412 refresh boundaries. | `FamilyMemberIdModelBinder`, `demo-session.ts`, `RecoverySnapshotService`, `household-identity`, `demo-household` |
| **Recovery Snapshot** | Independent server-owned backup/restore manifest (`RecoveryManifest`) verifying schema and file SHA-256 integrity outside live data/recipe roots. | `RecoveryController`, `RecoverySnapshotService`, `RecoveryBoundary`, `data-backup-and-recovery` |

## 2. Harness & Execution Ontology

OpenSpec owns its planning artifact, requirement, and task lifecycle meanings.
Runtime `WorkflowTask` and `WorkflowInstance` rows are application domain
entities—never agent assignments, OpenSpec checkboxes, or Taskfile targets. Do
not infer equivalence between OpenAPI DTOs, EF entities, and UI store state from
shared names.

| Term | Meaning |
| :--- | :--- |
| **Host / Model / Role** | **Host** is the tool runtime owning permissions; **Model** is the inference engine (never an authority level); **Role** is the bounded assignment (e.g., single writer vs. read-only reviewer). |
| **Approved Specification & Contract** | Accepted OpenSpec capability/change decisions and `specs/openapi/` definitions governing the selected scope. |
| **Derived Artifact** | Code, generated SDK/maps, mocks, or tests whose correctness depends on an authoritative contract or specification. |
| **Slice & Concurrency Wave** | A **Slice** is a bounded vertical outcome with explicit acceptance; a **Concurrency wave** is a set of slices with disjoint file ownership and isolated worktrees/ports (`task agent:worktree`) that can execute in parallel. |
| **Seam** | Boundary where representations must agree (OpenAPI ↔ Kiota ↔ PWA wrapper/store ↔ Controller/Service ↔ PostgreSQL / Stateful Mock). |
| **Check, Result & Evidence** | A **Check** is a named validation; **Result** is its observed exit/output (see [execution harness](execution-harness.md) classifications); **Evidence** ties that result to an immutable **Content identity** and **Environment** without granting new scope authority. |
| **Finding / Risk / Open Question / Suggestion** | **Finding:** demonstrated defect/contradiction with evidence. **Risk:** consequential unproven hazard needing validation. **Open question:** missing intent blocking design/scope. **Suggestion:** optional non-blocking improvement. |
