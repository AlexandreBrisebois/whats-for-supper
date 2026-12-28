# Settings: Usual Portions, Import Speed & Recipe Search Journeys

**Status:** Shipped (Era 3 · Auto-save portions, overnight import toggle, library search health & discovery status)

| Role                                                                                        | Code owner                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Auto-save Usual portions card                                                               | `pwa/src/components/profile/UsualPortionsSection.tsx`                                                                                                                                                              |
| Portions conflict & error recovery banner                                                   | `pwa/src/components/profile/portions/PortionsRecoveryBanner.tsx`                                                                                                                                                   |
| Auto-save overnight import speed switch                                                     | `pwa/src/components/profile/CapturePaceSection.tsx`                                                                                                                                                                |
| Library recipe search health & missing refresh card                                         | `pwa/src/components/profile/SearchIndexSection.tsx`                                                                                                                                                                |
| Discovery & cooldown status card + explainer                                                | `pwa/src/components/profile/DiscoverySettingsSection.tsx`                                                                                                                                                          |
| Contextual single-recipe search refresh (`•••` menu)                                        | `pwa/src/components/recipes/ActionGearMenu.tsx`                                                                                                                                                                    |
| EN/FR strings (`usualPortions.*`, `settings.discovery.*`, `searchIndex.*`, `capturePace.*`) | `pwa/src/locales/en/household.json`, `pwa/src/locales/fr/household.json`, `pwa/src/locales/en/common.json`, `pwa/src/locales/fr/common.json`, `pwa/src/locales/en/recipes.json`, `pwa/src/locales/fr/recipes.json` |

## 1 · Auto-Save Usual Portions & Conflict Recovery

```mermaid
flowchart LR
  Load["UsualPortionsSection loads GET supper-servings"] --> Mode{"Use family size checkbox"}
  Mode -->|"Checked (family)"| Family["Display automatic family count (read-only) -> immediate save defaultServings: null"]
  Mode -->|"Unchecked (explicit)"| Custom["72x48 numeric input -> debounced / Enter / blur PUT"]
  Custom --> Valid{"Whole int 1..2147483647?"}
  Valid -->|"No"| InvalidAlert["Inline role=alert; bad PUT never sent"]
  Valid -->|"Yes"| Save["Silent auto-save (no Save button)"]
  Save --> Outcome{"Server response"}
  Outcome -->|"200 OK"| Synced["Baseline updated silently (0px shift)"]
  Outcome -->|"Version conflict"| Conflict["PortionsRecoveryBanner: Current portions have changed + draft kept"]
  Outcome -->|"Network / 5xx"| SaveFail["PortionsRecoveryBanner: Couldn't save your portions + Retry"]
```

## 2 · Overnight Import Speed Toggle & Demo Honesty

```mermaid
flowchart TD
  PaceCard["CapturePaceSection (hidden when aiStatus === 'unconfigured')"] --> LoadPace["GET /settings/capture-pace"]
  LoadPace -->|"Error"| LoadErr["Alert: Couldn't load import speed + Retry"]
  LoadPace -->|"OK"| Switch["role=switch: Prepare recipes overnight (no Save button)"]
  Switch -->|"On (economy)"| Econ["Ready overnight (lower AI cost); check Need this tonight? on /capture for ~2 min"]
  Switch -->|"Off (fast)"| Fast["Prepared right away (~2 min); uncheck Need this tonight? for overnight"]
  Switch -->|"Toggle tap"| PutPace["Immediate PUT /settings/capture-pace"]
  PutPace -->|"Error"| Revert["Revert switch to lastSavedPaceRef + alert + Retry"]
  PaceCard --> Demo{"demoMode === true?"}
  Demo -->|"Yes"| DemoNote["Honest Demo mode active note (choice saved; AI preparation off)"]
```

## 3 · Library Recipe Search Health, Discovery Status & Single-Recipe Refresh

```mermaid
flowchart LR
  SearchCard["SearchIndexSection (below Portions)"] --> Status["GET /api/management/search-status (cached locally)"]
  Status --> Counts["Dual bar: searchable vs smart matching + keyword-only / not ready counts"]
  Counts --> DemoMode{"status.demoMode?"}
  DemoMode -->|"Yes"| DemoSearch["Sunlight note: Demo Mode keeps keyword search active"]
  Counts --> Action{"actionableCount > 0?"}
  Action -->|"Yes"| RefreshBtn["Refresh missing recipes (count) -> POST /api/management/search/reindex"]
  RefreshBtn --> Poll["Poll every 5s while activeIndexingJobs > 0; keyword search stays live"]
  RefreshBtn -->|"Error"| TriggerErr["Inline alert: Could not start search refresh"]

  DetailMenu["RecipeDetailSheet •••"] --> Single["Refresh search -> POST /api/recipes/{id}/reindex"]
  Single --> SingleStatus["Inline status: Updating search for this recipe."]

  DiscCard["DiscoverySettingsSection"] --> DiscTiles["2 tiles: In discovery (sage-50) & In cooldown (charcoal-50, visible at 0)"]
  DiscTiles --> DiscCTA["Link: View discovery recipes -> /recipes?discoverableOnly=true"]
  DiscTiles --> HowItWorks["Collapsible How it works explainer"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control            | Locale key                                                | English                                                                             | French                                                                                                           |
| -------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Usual portions title       | `usualPortions.title`                                     | Usual portions                                                                      | Portions habituelles                                                                                             |
| Family size checkbox       | `usualPortions.useFamilySize`                             | Use family size                                                                     | Taille famille                                                                                                   |
| Portions conflict          | `usualPortions.changed`                                   | Current portions have changed. Your draft is kept; edit or leave the field to save. | Les portions actuelles ont changé. Votre brouillon est conservé ; modifiez ou quittez le champ pour enregistrer. |
| Import speed title         | `capturePace.title`                                       | Prepare recipes overnight                                                           | Préparer pour demain                                                                                             |
| Import speed regen note    | `capturePace.regenNote`                                   | Regenerating a recipe photo always runs overnight.                                  | La régénération d’une photo se fait toujours durant la nuit.                                                     |
| Import speed Demo note     | `capturePace.demoTitle`                                   | Demo mode active                                                                    | Mode démo actif                                                                                                  |
| Recipe search eyebrow      | `searchIndex.eyebrow`                                     | Recipe search                                                                       | Recherche de recettes                                                                                            |
| Recipe search heading      | `searchIndex.heading`                                     | {{searchable}} of {{total}} searchable                                              | {{searchable}} sur {{total}} cherchables                                                                         |
| Missing refresh CTA        | `searchIndex.indexMissingCount`                           | Refresh missing recipes ({{count}})                                                 | Actualiser les recettes manquantes ({{count}})                                                                   |
| Search background status   | `searchIndex.queued`                                      | Refreshing search in background — no need to start it again.                        | Actualisation en arrière-plan — inutile de relancer.                                                             |
| Discovery tile labels      | `settings.discovery.inDiscoveryLabel` / `inCooldownLabel` | In discovery / In cooldown                                                          | En découverte / En pause                                                                                         |
| Cooldown zero state        | `settings.discovery.inCooldownEmptySubline`               | None resting now                                                                    | Aucune en pause                                                                                                  |
| Discovery link CTA         | `settings.discovery.viewRecipes`                          | View discovery recipes                                                              | Voir les recettes en découverte                                                                                  |
| Discovery explainer toggle | `settings.discovery.howItWorks`                           | How it works                                                                        | Comment ça fonctionne                                                                                            |
| Single-recipe refresh      | `recipes.reindex` / `reindexQueued`                       | Refresh search / Updating search for this recipe.                                   | Actualiser la recherche / Mise à jour de la recherche pour cette recette.                                        |

## Accessibility & Layout Contract

- **No redundant Save buttons:** Both `UsualPortionsSection` and `CapturePaceSection` auto-save immediately on valid change/toggle, using inline `role="alert"` recovery banners instead of noisy success toasts.
- **Honest zero & Demo states:** `DiscoverySettingsSection` keeps the `0` cooldown tile visible with `None resting now`; `CapturePaceSection` hides entirely when `aiStatus === 'unconfigured'` and shows a Demo mode notice when `demoMode === true`.
- **Keyboard & touch sizing:** Checkbox wrapper, numeric input (`72×48px`), switch wrapper (`min-h-12 min-w-14`), discovery link CTA, and `How it works` toggle all meet `>= 48px` height with `focus-visible:outline-2 outline-ink-body`.
- **Plain household language:** Live `recipes.json` strings use plain wording (`Recipe search`, `smart matching`, `Refresh missing recipes`) rather than technical jargon.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/profile/CapturePaceSection.tsx:90-126`: **Control pattern drift vs. SVG** — `settings-portions-and-reindex-{suite,journeys}.svg` depict role-locked `Fast` / `No rush` `aria-pressed` pill buttons, whereas live code ships a `Prepare recipes overnight` `role="switch"` toggle (`aria-checked={isOvernight}`). Reconcile the design contract or control copy in Wave 3.
  - `pwa/src/components/profile/SearchIndexSection.tsx:127,167-177,212,216`: **Fallback copy & feature drift** — Inline English fallback strings passed to `t(...)` still contain retired technical jargon (whereas `pwa/src/locales/en/recipes.json` holds the updated plain-language copy). In addition, the live card omits the "Rebuild full index" button and inline `Cancel / Rebuild all` confirmation shown in `settings-portions-and-reindex-suite.svg`.
  - `pwa/src/components/profile/SearchIndexSection.tsx:222`: Primary refresh button is hidden when `actionableCount === 0`, leaving no manual full-rebuild trigger in UI.
  - `pwa/src/components/profile/DiscoverySettingsSection.tsx:130,147`: Link CTA uses `hover:bg-garden-fill/90` instead of semantic `hover:bg-garden-fill-deep`, and explainer toggle uses `hover:bg-sage-50/50` instead of `hover:bg-sage-50`.
  - `pwa/src/components/profile/CapturePaceSection.tsx:114`: Switch off track uses `bg-charcoal-200`, which should be verified for non-text boundary contrast (`>= 3:1`) against `bg-white` in Standard AA and High Contrast AAA.
