# Adding Recipes Activity & Failure Recovery Journeys

**Status:** Shipped (Era 3 · Priority-ordered Home bar, activity sheet, overnight queue controls & Settings recovery)

| Role                                                   | Code owner                                                                             |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Home ambient bar & priority ordering                   | `pwa/src/components/home/CaptureActivityBar.tsx`                                       |
| Activity drawer / sheet & actions                      | `pwa/src/components/home/CaptureActivitySheet.tsx`                                     |
| Active preparing / indexing rows                       | `pwa/src/components/home/PreparingCapturesGroup.tsx`                                   |
| Overnight batch queue & escape hatches                 | `pwa/src/components/home/QueuedBatchCapturesGroup.tsx`                                 |
| Shared failed import row & confirmation                | `pwa/src/components/captures/FailedCaptureRow.tsx`                                     |
| Settings failed imports section                        | `pwa/src/components/profile/FailedCapturesSection.tsx`                                 |
| EN/FR strings (`home.captureActivity.*`, `settings.*`) | `pwa/src/locales/en/{home,household}.json`, `pwa/src/locales/fr/{home,household}.json` |

## 1 · Priority-Ordered Home Bar State Machine

```mermaid
stateDiagram-v2
  [*] --> Hidden: "No activityItems or pendingRecipes"
  Hidden --> Failed: "Any stage == failed"
  Hidden --> Active: "preparing or indexing > 0"
  Hidden --> Paused: "enrichment_paused > 0"
  Hidden --> Enriching: "enriching > 0"
  Hidden --> QueuedBatch: "Only queued_batch items"

  Failed --> Active: "All failures retried or cleared"
  Active --> Paused: "Finishing step paused"
  Active --> Enriching: "Recipe saved, finishing touches running"
  Active --> QueuedBatch: "Live items finish; overnight items remain"
  Paused --> Enriching: "Retry finishing succeeds"
  Enriching --> Hidden: "All recipes complete"
  QueuedBatch --> Active: "Prepare now (~2 min) tapped"
  QueuedBatch --> Hidden: "Overnight batch completes"
```

Priority order when multiple stages exist simultaneously:

1. **Needs attention (`failed`)** — Hearth border, `AlertCircle`, summarizes count (plus preparing count when active items coexist).
2. **Preparing / Indexing (`preparing`, `indexing`)** — pulsing Hearth dot + progress bar; shows calm secondary footer line when overnight `queued_batch` items also exist.
3. **Finishing touches paused (`enrichment_paused`)** — Sunlight tint (`bg-ochre-50`), retryable inside the sheet.
4. **Adding finishing touches (`enriching`)** — Sparkles icon; recipe is already saved and openable.
5. **Queued overnight (`queued_batch`)** — Garden tint (`bg-sage-50`), static `Clock` icon, zero spinner anxiety, zero billing jargon.

## 2 · Adding Recipes Sheet & Recovery Actions

```mermaid
flowchart TD
  Bar["Home bar (#capture-activity-bar-trigger)"] --> Open["Tap bar -> CaptureActivitySheet (focus trapped)"]
  Open --> Close["Close sheet -> focus restores to #capture-activity-bar-trigger"]

  Open --> SecFail["Section 1: Needs attention (FailedCaptureRow)"]
  SecFail --> Retry["Retry -> retryCaptureFailure(id) -> Retry requested"]
  SecFail --> Copy["Copy icon (48x48) -> getCaptureFailureDetails -> Details copied (1.5s)"]
  SecFail --> Trash["Trash icon (48x48) -> inline confirm"]
  Trash --> ConfirmKind{"isReady saved recipe?"}
  ConfirmKind -->|"Yes"| DismissNotice["Dismiss notice (saved recipe kept)"]
  ConfirmKind -->|"No"| DeleteUnfin["Delete unfinished import files"]
  SecFail --> FinishManual["Finish recipe yourself -> /recipes?open=id"]

  Open --> SecPrep["Section 2: Preparing (PreparingCapturesGroup)"]
  SecPrep --> PrepReady{"isReady and recipeId?"}
  PrepReady -->|"Yes"| OpenReady["Ready to view link -> /recipes?open=id"]

  Open --> SecSearch["Section 3: Ready to view (enriching / paused)"]
  SecSearch --> OpenSaved["Tap row -> /recipes?open=id (or &reviewDuplicate=1)"]
  SecSearch --> RetryFinish["If paused: Retry finishing -> reindexRecipe(id)"]
  SecSearch --> FinishPaused["If paused: Finish recipe yourself -> /recipes?open=id"]

  Open --> SecQueue["Section 4: Queued overnight (QueuedBatchCapturesGroup)"]
  SecQueue --> Collecting{"Any item collecting?"}
  Collecting -->|"Yes"| Flush["Start overnight run (up to 24h) -> flushQueuedBatch"]
  SecQueue --> CanNow{"item.canProcessNow?"}
  CanNow -->|"Yes"| ProcessNow["Prepare now (~2 min) -> processQueuedCapture"]
```

## 3 · Settings Failed Imports Parity

```mermaid
flowchart LR
  Settings["Settings -> FailedCapturesSection"] --> Cache["Hydrate from settingsStatusCache"]
  Settings --> Fetch["GET failed imports"]
  Fetch -->|"Empty & no error"| Hidden["Section renders null"]
  Fetch -->|"Load error"| LoadAlert["Alert + Retry button (keeps cached rows if any)"]
  Fetch -->|"Rows present"| Rows["Shared FailedCaptureRow list"]
  Rows --> Refresh["Refresh button resets local retrying flags"]
  Rows --> Clear["Delete/Dismiss updates cache & removes row"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control               | Locale key                                                                         | English                                                                                               | French                                                                                |
| ----------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Bar: needs attention          | `home.captureActivity.needsAttentionOne` / `needsAttentionMany`                    | 1 needs attention / {{count}} need attention                                                          | 1 recette requiert votre attention / {{count}} recettes requièrent votre attention    |
| Bar: attention + preparing    | `home.captureActivity.attentionWithPreparing`                                      | {{attention}} · {{preparing}} preparing                                                               | {{attention}} · {{preparing}} en préparation                                          |
| Bar: single / multi preparing | `home.captureActivity.preparingOne` / `preparingMany`                              | Preparing {{title}} / Preparing {{count}} recipes                                                     | Préparation : {{title}} / Préparation de {{count}} recettes                           |
| Bar: breakdown                | `home.captureActivity.breakdownActive`                                             | {{preparing}} preparing · {{indexed}} ready                                                           | {{preparing}} en préparation · {{indexed}} prête(s)                                   |
| Bar: finishing / paused       | `home.captureActivity.searchableStillEnriching` / `searchableEnrichmentPaused`     | Adding finishing touches / Finishing touches paused                                                   | Derniers ajustements en cours / Ajustements en pause                                  |
| Bar: queued overnight         | `home.captureActivity.queuedOne` / `queuedMany`                                    | 1 recipe queued / {{count}} recipes queued                                                            | 1 recette en file / {{count}} recettes en file                                        |
| Bar: queued subline           | `home.captureActivity.queuedSublineOne`                                            | Usually ready overnight · Tap to inspect                                                              | Prête d’ici demain · Touchez pour voir                                                |
| Bar: queued footer            | `home.captureActivity.queuedFooterOne` / `queuedFooterMany`                        | 1 queued overnight · Usually ready by morning / {{count}} queued overnight · Usually ready by morning | 1 en file · Prête d’ici demain / {{count}} en file · Prêtes d’ici demain              |
| Sheet header                  | `home.captureActivity.sheetTitle` / `sheetSubtitle`                                | Adding recipes / In progress, overnight & needing review                                              | Ajout de recettes / En cours, pour demain et à vérifier                               |
| Sheet sections                | `home.captureActivity.sectionAttention` / `sectionPreparing` / `sectionSearchable` | Needs attention / Preparing / Ready to view                                                           | Requiert votre attention / En préparation / Prêtes à consulter                        |
| Duplicate review hint         | `home.captureActivity.duplicateReviewHint`                                         | Saved · Possible duplicate — tap to review                                                            | Enregistrée · Doublon possible — touchez pour vérifier                                |
| Retry finishing CTA           | `home.captureActivity.retryEnrichment` / `retryingEnrichment`                      | Retry finishing / Retrying…                                                                           | Réessayer / Nouvel essai…                                                             |
| Overnight queue heading       | `home.captureActivity.sectionQueuedOvernight`                                      | Queued overnight ({{count}})                                                                          | En file pour la nuit ({{count}})                                                      |
| Queue substates               | `home.captureActivity.batchSubstateCollecting` / `batchSubstateSubmitted`          | Waiting for next batch / Queued for tonight · Ready within 24h                                        | En attente du prochain lot / En cours pour demain · Prête sous 24 h                   |
| Queue escape hatches          | `home.captureActivity.processNow` / `startOvernightRun`                            | Prepare now (~2 min) / Start overnight run (up to 24h)                                                | Préparer maintenant (~2 min) / Lancer le traitement (24 h)                            |
| Failed row actions            | `settings.retry` / `settings.retrying` / `settings.finishRecipeYourself`           | Retry / Retry requested / Finish recipe yourself                                                      | Réessayer / Nouvel essai demandé / Terminer la recette vous-même                      |
| Copy details feedback         | `settings.copyDetails` / `settings.detailsCopied`                                  | Copy support details / Details copied                                                                 | Copier les détails d’assistance / Détails copiés                                      |
| Inline confirm (re-import)    | `settings.dismissCaptureConsequence` / `settings.dismissCapture`                   | Dismiss this failed re-import notice? Your saved recipe stays in your cookbook. / Dismiss             | Ignorer cet avis de réimportation? Votre recette enregistrée reste intacte. / Ignorer |
| Inline confirm (new import)   | `settings.deleteCaptureConsequence` / `settings.deleteCapture`                     | Delete this failed import and its unfinished files? / Delete                                          | Supprimer cet import échoué et ses fichiers inachevés? / Supprimer                    |
| Settings section heading      | `settings.failedCaptures`                                                          | Failed imports                                                                                        | Imports échoués                                                                       |

## Accessibility & Layout Contract

- **Focus management & auto-close:** `CaptureActivitySheet` traps focus inside the sheet via `PivotSheetShell` and returns focus to `#capture-activity-bar-trigger` on close. Clearing the final item inside the sheet closes it automatically.
- **320px French reflow & touch targets:** Text actions (`Retry`, `Finish recipe yourself`, `Retry finishing`, `Prepare now`, `Start overnight run`, confirm `Cancel`/`Delete`/`Dismiss`) use `min-h-12` with `break-words` / `whitespace-normal` wrapping; `Copy` and `Trash` stay compact `48×48` (`h-12 w-12`) icon buttons with localized `aria-label` attributes.
- **Calm visual semantics & AAA contrast:** All states use dual-mode semantic role tokens (`hearth-*`, `sunlight-*`, `garden-*`, `chrome-line`, `ink-body`, `ink-muted`) with `animate-ping`/`animate-pulse`/`animate-spin` gated by `motion-reduce:animate-none`. `QueuedBatchCapturesGroup` displays `48×48` original thumbnails (`alt=""`) with zero spinner.
- **Support details hygiene:** Technical workflow IDs, step names, retry counts, and stack traces are fetched only on explicit `Copy support details` tap; the UI shows neutral `role="status"` confirmation (`Details copied`) for `1.5s`.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/home/CaptureActivityBar.tsx:189,239`: outer trigger uses arbitrary radius `rounded-[2.5rem]` (instead of standard `rounded-3xl` / card token), and subline uses single-line `truncate`, which can clip longer French step or recipe titles at 320px.
  - `pwa/src/components/home/CaptureActivitySheet.tsx:174`: when `friendlyReason` is missing, it looks up `settings.retryError` (`"Retry failed. Please try again."` in `household.json`) with a completely different English fallback string (`"Something went wrong importing the recipe..."`).
  - `pwa/src/components/home/CaptureActivitySheet.tsx:303`: error fallback says `"Could not retry enrichment. Try again."` instead of matching `home.json`'s `"Could not retry right now. Try again."`.
  - `pwa/src/components/profile/FailedCapturesSection.tsx:129,165`: refresh button uses `rounded-full` while sibling `FailedCaptureRow` actions use `rounded-xl`; and `FailedCapturesSection` omits the `title` prop when rendering `FailedCaptureRow` (unlike `CaptureActivitySheet`), promoting the failure reason into the row headline instead of the recipe title.
