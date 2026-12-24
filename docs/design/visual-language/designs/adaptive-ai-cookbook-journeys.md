# Adaptive AI Tiers & Manual Cookbook Journeys

**Status:** Shipped (Era 3 · Runtime AI capability tiers, zero-AI intake paths, real dish hero protection & manual recovery)

| Role                                                                                             | Code owner                                                                                                                                             |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AI capability switch on `/capture`                                                               | `pwa/src/components/capture/CaptureWithPdf.tsx`, `pwa/src/components/capture/MinimalCapture.tsx`                                                       |
| Zero-AI manual workspace (write, link, PDF, multi-`.txt`)                                        | `pwa/src/components/capture/manual/{ManualCaptureWorkspace,MultiBundleImportReview,PausedAiCaptureNotice}.tsx`                                         |
| Recipe Assistant status, probe & overnight fill                                                  | `pwa/src/components/profile/AiReadingSettingsSection.tsx`                                                                                              |
| Adaptive overnight pace toggle                                                                   | `pwa/src/components/profile/CapturePaceSection.tsx`                                                                                                    |
| Recipe search health & missing refresh                                                           | `pwa/src/components/profile/SearchIndexSection.tsx`                                                                                                    |
| Real dish hero upload & AI upgrade actions                                                       | `pwa/src/components/recipes/detail/{RecipeHeroEditControls,RecipeAiUpgradeActions}.tsx`                                                                |
| Original card cooking & unlisted grocery fallback                                                | `pwa/src/components/planner/cooks-mode/CooksModeOriginalCardFallback.tsx`, `pwa/src/components/planner/grocery-list/UnlistedMealIngredientsNotice.tsx` |
| EN/FR strings (`capture.manual.*`, `aiReading.*`, `searchIndex.*`, `capturePace.*`, `recipes.*`) | `pwa/src/locales/{en,fr}/{capture,household,recipes}.json`                                                                                             |

## 1 · Runtime AI Capability Tier State Machine

```mermaid
stateDiagram-v2
  [*] --> Unconfigured: "No API credential configured"
  [*] --> Active: "API credential configured"
  Active --> Paused: "Hard quota, billing, or key rejection (limit_reached)"
  Paused --> Active: "Manual Check again probe succeeds or server restart"
  Active --> Active: "Brief rate spikes remain transient"
```

- **Unconfigured:** `AiReadingSettingsSection` and `CapturePaceSection` return `null`; `/capture` opens `ManualCaptureWorkspace` directly with zero paused notice and zero automatic background billing.
- **Paused:** All four AI transports short-circuit cleanly. `/capture` opens `ManualCaptureWorkspace` with `PausedAiCaptureNotice`, linking to Settings where the user can run **Check again**. Zero global alarm banner appears on Home.
- **Active:** `/capture` opens the 1-tap AI-first hub (`PhotoCaptureSection`, URL, Describe, PDF, `.txt`). `AiReadingSettingsSection` offers **Fill in unfinished recipes** (overnight queue) and `CapturePaceSection` controls default capture speed.

## 2 · Zero-AI Household & Limited-Budget Recovery Flows

```mermaid
flowchart TD
  Entry["Household adds or opens a recipe"] --> State{"aiStatus"}
  State -->|"unconfigured or paused"| Manual["ManualCaptureWorkspace"]
  Manual --> Write["Write recipe: name required, optional card photos & dish cover ($0)"]
  Manual --> Link["Website link: Schema.org JSON-LD extraction or saved link"]
  Manual --> Pdf["PDF card: local page render into ready recipe card"]
  Manual --> MultiTxt["Recipe files: batch review & import shared .txt files"]
  Write --> Ready["Committed ready recipe + 0ms keyword search"]
  Link --> Ready
  Pdf --> Ready
  MultiTxt --> Ready
  Ready --> Cook["Cook's Mode fallback: saved card & View Original"]
  Ready --> Grocery["Grocery notice for meals without listed ingredients"]

  State -->|"paused mid-capture"| Preserved["Originals, PDF & link preserved"]
  Preserved --> ActivityRow["Activity sheet: Finish recipe yourself"]
  ActivityRow --> ManualEdit["Edit / complete in RecipeDetailSheet"]
  Preserved --> CheckBtn["Settings -> Recipe Assistant -> Check again"]
  CheckBtn -->|"Still paused"| StillPaused["Status: Still paused — try again later."]
  CheckBtn -->|"Recovered"| BackActive["Resumes active AI tier (no silent auto-resume)"]
```

## 3 · Real Dish Hero Protection & Upgrading Later

```mermaid
flowchart LR
  UserPhoto["Use your own dish photo ($0)"] --> Normalize["Local normalization; hero_source = user"]
  Normalize --> Protected["Protected from extraction, rebuild & fill overwrites"]
  AddAi["Household adds or resumes AI later"] --> NoAutoBill["Zero automatic startup batch billing"]
  NoAutoBill --> PerRecipe["RecipeDetailSheet: Fill in missing details / Re-read from original"]
  NoAutoBill --> BulkSettings["Settings: Fill in unfinished recipes (overnight)"]
  Protected --> ExplicitForce["Only explicit Create illustrated photo can replace user photo"]
  PerRecipe --> ConfirmReread{"Re-read from original tapped?"}
  ConfirmReread -->|"Confirm re-read"| KeepNotes["Fresh read while keeping notes and photo"]
  ConfirmReread -->|"Cancel"| CancelReread["No change"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control             | Locale key                                                                      | English                                                                                                                               | French                                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Paused capture notice       | `capture.manual.pausedNotice`                                                   | Smart recipe reading is paused right now. You can still write a recipe, save a website link, save a PDF card, or import recipe files. | La lecture intelligente est en pause pour le moment. Vous pouvez toujours écrire une recette, enregistrer un lien, sauvegarder un PDF ou importer des fichiers de recette. |
| Paused notice link          | `capture.manual.reviewSettings`                                                 | Review reading settings                                                                                                               | Vérifier les réglages de lecture                                                                                                                                           |
| Manual mode buttons         | `capture.manual.modeLink` / `modePdf` / `modeBundle`                            | Website link / PDF card / Recipe files                                                                                                | Lien web / Fiche PDF / Fichiers de recette                                                                                                                                 |
| Manual photo buttons        | `capture.manual.addCardPhotos` / `addDishCover`                                 | Save recipe card photos / Add dish photo (optional)                                                                                   | Enregistrer des photos de la fiche / Ajouter une photo du plat (facultatif)                                                                                                |
| Manual details accordion    | `capture.manual.addDetails` / `servingsLabel`                                   | Details, meal type & notes / Servings                                                                                                 | Détails, type de repas et notes / Portions                                                                                                                                 |
| Batch `.txt` review         | `capture.manual.batchReviewTitle` / `possibleDuplicate` / `importSelectedCount` | Review recipe files / Already in library / Import selected ({{count}})                                                                | Vérifier les fichiers de recette / Déjà dans votre bibliothèque / Importer la sélection ({{count}})                                                                        |
| Recipe Assistant title      | `aiReading.title`                                                               | Recipe Assistant                                                                                                                      | Assistant recettes                                                                                                                                                         |
| Paused (limit reached)      | `aiReading.pausedLimitBody`                                                     | Recipe Assistant is paused because your AI limit was reached. You can still add and cook recipes manually.                            | L’assistant recettes est en pause car votre limite IA est atteinte. Vous pouvez toujours ajouter et cuisiner des recettes manuellement.                                    |
| Manual resume CTA           | `aiReading.checkAgain` / `aiReading.stillPaused`                                | Check again / Still paused — try again later.                                                                                         | Vérifier à nouveau / Toujours en pause — réessayez plus tard.                                                                                                              |
| Bulk overnight fill         | `aiReading.fillUnfinished` / `aiReading.fillQueued` / `aiReading.fillNone`      | Fill in unfinished recipes / Queued {{count}} unfinished recipes to fill in overnight. / All recipes are already filled in.           | Compléter les recettes / {{count}} recettes inachevées ajoutées pour la nuit. / Toutes les recettes sont déjà complètes.                                                   |
| Recipe search eyebrow       | `searchIndex.eyebrow` / `searchIndex.heading`                                   | Recipe search / {{searchable}} of {{total}} searchable                                                                                | Recherche de recettes / {{searchable}} sur {{total}} cherchables                                                                                                           |
| Search breakdown            | `searchIndex.sublineMissing` / `searchIndex.allIndexed`                         | {{enriched}} with smart matching · {{missing}} missing or paused / Everything ready for search                                        | {{enriched}} avec recherche intelligente · {{missing}} manquantes ou en pause / Tout est prêt pour la recherche                                                            |
| Search refresh action       | `searchIndex.indexMissingCount` / `searchIndex.queued`                          | Refresh missing recipes ({{count}}) / Refreshing search in background — no need to start it again.                                    | Actualiser les recettes manquantes ({{count}}) / Actualisation en arrière-plan — inutile de relancer.                                                                      |
| Demo search note            | `searchIndex.demoModeNote`                                                      | Demo Mode keeps keyword search active without external AI matching.                                                                   | Le mode démo garde la recherche par mots-clés active sans correspondance IA externe.                                                                                       |
| Capture pace switch         | `capturePace.title` / `capturePace.regenNote`                                   | Prepare recipes overnight / Regenerating a recipe photo always runs overnight.                                                        | Préparer pour demain / La régénération d’une photo se fait toujours durant la nuit.                                                                                        |
| Real dish hero & AI upgrade | `recipes.useYourOwnDishPhoto` / `recipes.createIllustratedPhoto`                | Use your own dish photo / Create illustrated photo                                                                                    | Utiliser votre photo du plat / Créer une photo illustrée                                                                                                                   |
| Per-recipe upgrade actions  | `recipes.aiFillMissing` / `recipes.aiRereadOriginal`                            | Fill in missing details / Re-read from original                                                                                       | Compléter les détails manquants / Relire depuis l’original                                                                                                                 |
| Confirm re-read warning     | `recipes.aiRereadConfirmHint` / `recipes.aiRereadConfirmBtn`                    | This replaces ingredients and steps with a fresh read while keeping your notes and photo. / Confirm re-read                           | Ceci remplace les ingrédients et les étapes par une nouvelle lecture tout en gardant vos notes et votre photo. / Confirmer la relecture                                    |

## Accessibility & Layout Contract

- **Plain household language:** User-facing copy avoids provider error codes, credential names, and vector-database terminology, keeping messaging grounded in plain household actions (writing a recipe, saving a link, checking again later, refreshing missing recipes).
- **Zero-AI parity & focus hygiene:** Every mode in `ManualCaptureWorkspace` uses `min-h-12` interactive controls, `focus-within` / `focus-visible` outlines (`outline-ink-body`), `sr-only` file inputs inside full-size buttons, and `role="alert"` / `role="status"` announcements. `MultiBundleImportReview` handles per-file validation and duplicate badges inline without blocking valid siblings.
- **Hidden when unconfigured:** `AiReadingSettingsSection` and `CapturePaceSection` hide entirely when no API credential is set so zero-AI households never see dead controls or paused warnings.
- **Safe re-read confirmation:** `RecipeAiUpgradeActions` requires an explicit two-step confirmation (`Confirm re-read` / `Cancel`) before overwriting ingredients and steps, and hides automatically when a recipe is complete and ready.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/profile/SearchIndexSection.tsx:130,134,138,144,173,179,200,219,246,259,274,286`: hardcoded English `t()` fallback literals still carry pre-copy-pass technical wording that no longer matches the updated plain-language strings in `pwa/src/locales/en/recipes.json:344-359`.
  - `pwa/src/components/profile/SearchIndexSection.tsx:239`: `animate-spin` on the refresh icon omits `motion-reduce:animate-none`.
  - `pwa/src/components/capture/manual/ManualCaptureWorkspace.tsx:155,310,364,411,432,446,458,507,521,597,619,652,691`: `urlCaptureFailed` fallback says `"Failed to capture URL"` instead of `"Failed to import URL"`; primary submit buttons use `min-h-14 rounded-full` while `CaptureSaveDock` uses `min-h-12 rounded-2xl`; inputs inside the collapsed details panel use `border-chrome-line` without focus-visible rings; wrapper containers use translucent `bg-terracotta-50/40`, `bg-cream/40`, and `bg-cream/60`.
  - `pwa/src/components/capture/manual/MultiBundleImportReview.tsx:69,75,136,158`: item rows use translucent `bg-cream/60`, checkboxes omit `focus-visible` outlines, and buttons use `rounded-full` with `text-white` instead of `text-cream-100`.
  - `pwa/src/components/profile/AiReadingSettingsSection.tsx:205`: accordion button uses translucent `hover:bg-sage-50/50`.
  - `pwa/src/components/recipes/detail/RecipeHeroEditControls.tsx:77,94-97,133`: hero overlay pills use translucent `bg-cream/95` / `bg-sage-50/95` + `backdrop-blur-md` without an opaque High Contrast override, and `active:scale-95` lacks `motion-reduce:active:scale-100`.
  - `pwa/src/components/recipes/detail/RecipeAiUpgradeActions.tsx:58,111,119`: container uses translucent `bg-cream/60`, and inline confirm/cancel buttons omit `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body`.
