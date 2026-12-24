# Era 3 Adaptive iPad Home & Floating Nav Dock Journeys

**Status:** Slice A Pilot (shipped on `explore/ipad-adaptive-layouts`)

| Role | Code owner |
| --- | --- |
| Floating `.glass-nav` pill dock & Quiet Parity | `pwa/src/components/common/Navigation.tsx` |
| Pass-the-Phone floating handoff dock | `pwa/src/components/common/NavigationHandoffDock.tsx` |
| Bottom clearance & always-mounted dock | `pwa/src/components/common/Layout.tsx` |
| Dual-mode 4-side pill dock border | `pwa/src/app/globals.css` |
| Content-adaptive width tiers (`max-w-4xl` / `max-w-xl`) | `pwa/src/components/home/HomeCommandCenter.tsx` |
| Two-column cookbook spread (planned supper) | `pwa/src/components/home/TonightMenuCard.tsx` |
| Two-column cookbook spread (pivot / GOTO) | `pwa/src/components/home/TonightPivotCard.tsx` |
| Tablet/desktop media-query hook (`>= 768px`) | `pwa/src/components/home/tonight-menu/useIsTabletOrWider.ts` |
| Open right-hand prep column & persistent error role | `pwa/src/components/home/tonight-menu/TonightMenuIngredientsSection.tsx` |
| Multi-dish rows with explicit `Cook` outline pill | `pwa/src/components/home/tonight-menu/TonightSecondaryDishes.tsx` |
| EN/FR strings (`home.*`, `navigation.*`, `discovery.passThePhone.*`) | `pwa/src/locales/{en,fr}/home.json`, `pwa/src/locales/{en,fr}/common.json` |

## 1 · Viewport Reflow & Split View / Slide Over Continuity

```mermaid
flowchart LR
  Narrow["320px / 390px phone or Slide Over"] --> DockFull["Full-width docked .glass-nav"]
  Narrow --> StackCard["Single-column Tonight card + View ingredients toggle"]
  Tablet["768px / 834px / 1024px iPad or Desktop"] --> DockPill["Centered floating .glass-nav pill dock (1px chrome-line perimeter)"]
  Tablet --> Spread["max-w-4xl two-column cookbook spread (left hero + CTAs, right open prep)"]
  Tablet --> Compact["Compact states centered at max-w-xl (Take Out, Cooked, loading)"]
  StackCard --> Store["plannerStore.cookGathered (buildCookProgressKey)"]
  Spread --> Store
  Store --> Resize["Resize 320px <-> 768px <-> 1024px preserves checked items"]
```

## 2 · Unified Right-Hand Prep Column (Multi-Dish `H1`)

```mermaid
flowchart TD
  Card["TonightMenuCard at >= 768px"] --> Count{"How many dishes planned?"}
  Count -->|"1 dish"| Single["Open chrome-free Ingredients & info checklist on right"]
  Count -->|"2+ dishes"| Multi["Headline dish explicitly named above open checklist"]
  Multi --> SecStack["Secondary dishes stacked below with divider"]
  SecStack --> Inspect["Tap dish row or View ingredients toggle"]
  Inspect --> Expand["Inline ingredient expansion (no jump to Cook's Mode)"]
  SecStack --> CookBtn["Tap >= 48x48px Cook / Cuisiner outline pill"]
  CookBtn --> CooksMode["Opens Cook's Mode for that specific dish"]
```

## 3 · Persistent Error Invariant (`H4`) & Quiet Parity

```mermaid
flowchart TD
  Mount["Tablet/desktop spread mounts prep column"] --> Fetch["Fetch scaled ingredient projection"]
  Fetch --> Ok{"Request succeeded?"}
  Ok -->|"Yes"| Ready["Render flat A-Z checklist with shared cookGathered checks"]
  Ok -->|"No (passive mount)"| Status["Inline role='status' failure card (persists, never auto-dismisses)"]
  Status --> UserRetry["User taps >= 48x48px Retry button"]
  UserRetry --> Refetch["Reload projection"]
  Refetch --> StillErr{"Still failing?"}
  StillErr -->|"Yes"| Alert["Escalate to role='alert' (persists until retried, resolved, or plan changes)"]
  StillErr -->|"No"| Ready

  Nav["Navigation medallion state"] --> Conv{"Phase converged?"}
  Conv -->|"Yes"| Garden["Garden green Check (Menu's in / Menu prêt)"]
  Conv -->|"No"| NeedAttn{"Collecting or zero planned suppers?"}
  NeedAttn -->|"Yes"| Sunlight["Elevated Sunlight ochre Compass (pulse only while collecting off /discovery)"]
  NeedAttn -->|"No"| Quiet["Calm non-pulsing white paper parity (Quiet Parity)"]
```

## Shipped (Slice A) vs. Planned (Slices B / C)

| Slice | Status | Surfaces & Scope |
| --- | --- | --- |
| **Slice A (Pilot #1)** | Shipped | Floating `.glass-nav` pill dock, Quiet Parity, `NavigationHandoffDock`, `Layout` clearance, Home (`TonightMenuCard`, `TonightPivotCard`, compact tiers, `H1` multi-dish prep column, `H4` persistent errors) |
| **Slice B** | Planned | `RecipesListView` (`md:grid-cols-3`) + `RecipeDetailSheet` two-column reading spread inside `max-w-5xl` |
| **Slice C** | Planned | Standalone `GroceryList` two-column aisle grid at `>= 768px` (`>= 7.0:1` item ink in AA and AAA) + `PlannerWeekPanel` `grid-cols-[minmax(0,1fr)_minmax(320px,380px)]` tuning & portrait/landscape `activeTab` reconciliation |

## Verified EN/FR Copy Table

| Surface / Role | Locale key | English | French |
| --- | --- | --- | --- |
| Card eyebrow | `home.tonightsMenu` | Tonight's menu | Au menu ce soir |
| Primary CTA | `home.cook` | Cook | Cuisiner |
| Secondary CTA | `home.changePlan` | Change plan | Changer le plan |
| Secondary dish pill | `home.cook` | Cook | Cuisiner |
| Prep column heading | `home.ingredientsAndInfo` | Ingredients & info | Ingrédients et info |
| Secondary disclosure | `home.viewIngredients` | View ingredients | Voir les ingrédients |
| Quick capture trigger | `home.captureRecipe` | Add a Recipe | Ajouter une recette |
| Adding recipes sheet title | `home.captureActivity.sheetTitle` | Adding recipes | Ajout de recettes |
| Discovery converged | `discovery.menuIsIn` | Menu's in! | Le menu est prêt ! |
| Nav converged label | `navigation.menuReady` | Menu's in | Menu prêt |
| Handoff turn label | `discovery.passThePhone.dockTurn` | {{name}}'s turn | Tour de {{name}} |
| Handoff return link | `discovery.passThePhone.dockReturn` | ← Back to {{name}} | ← Retour à {{name}} |
| Projection error | `recipes.projectionFailed` | Could not confirm ingredients for this supper. | Impossible de confirmer les ingrédients de ce souper. |
| Retry control | `common.retry` | Retry | Réessayer |

## Guardrails & Invariants

- **Opaque warm paper (`H8`):** Reading cards, prep columns, and dialogs remain 100% opaque `#FFFFFF` / `#FDFCF0` with zero `backdrop-blur`. Only Standard `.glass-nav` and hero `View Original` capsules use frosted blur.
- **AAA dock visibility:** Floating `.glass-nav` renders a full 4-side `1px` `--role-chrome-line` border (`#E5DFD7` in Standard AA, `#6E645B` in High Contrast AAA).
- **Single filled primary CTA:** At most 1 filled `bg-hearth-fill` CTA (`Cook` / `Make this tonight`) appears on the Tonight spread; secondary dish `Cook` actions are crisp white outlined pills (`border-hearth-line text-hearth-ink`).
- **Touch targets & type floor:** All interactive controls enforce `min-h-12 min-w-12` (`>= 48×48 CSS px`) and `>= 12px` text with `min-w-0` wrapping for French expansion and `200%` font scaling.
- **Above-the-fold landscape (`1024×768`):** Hero image, title, `Ready in`, Hosting badge, and primary/secondary CTAs sit completely above the `768px` fold and clear of the floating dock.
