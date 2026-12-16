# Schema.org Recipe v3 — Slice 1A (`W1.1`) Extraction & Step-Binding Experiment Results

> **Parent Plan:** [Schema.org Recipe v3 Plan](schema-org-recipe-v3-plan.md)
> **Model & Endpoint:** `gemini-3.8-flash` via `GeminiOptions.DefaultEndpoint` (`https://generativelanguage.googleapis.com/v1beta/openai/`)
> **Mode:** Strictly read-only experiment loop against `data/app/recipes/<id>/original/*` (`0` bytes mutated in `data/app/recipes/`, PostgreSQL, `api/`, `pwa/`, `specs/`, or `openspec/`).

---

## 1. Executive Summary & Cold-Run Gate 1–4 Scorecard

On a **100% cold, uncached end-to-end run** (`cold_final`, zero Pass-1 or Pass-2 cache hits) across the 24-recipe stratified golden slice (`17` FR, `7` EN; `20` photo cards, `4` offline web captures):

| Gate                                       | Requirement                                                                             | Cold-Run Result                                                                                                                                                                             |  Status  |
| :----------------------------------------- | :-------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------: |
| **Gate 1 — Safety**                        | `0` unsafe scalings across all `24 × {4p, 6p}` + `{2x, 3x}` item-yield stress           | **`0` unsafe scalings** (`0` scaled times/temps/pan sizes, `0` uncollapsed dual tiers, `0` broken equivalences, `0` anatomy cross-wires)                                                    | **PASS** |
| **Gate 2 — Recall & Clean Nouns**          | `>= 85%` consuming-addition recall + `100%` clean `HowToSupply.name` vs `description`   | **`97.50%` recall (`351 / 360`)** + **`100.00%` clean nouns (`302 / 302`, `0` issues)**                                                                                                     | **PASS** |
| **Gate 3 — Dense-Step UX Bake-Off**        | Rendered `Original` vs `4p` vs `6p` on 5 densest `6+`-item steps (`320px / 200%` EN/FR) | **41** dense `6+`-item steps evaluated; top 5 compared -> **Adaptive Thresholded Step Cues** selected for `Slice 2A`                                                                        | **PASS** |
| **Gate 4 — Strict Schema.org & Telemetry** | `24 / 24` strict `https://schema.org/Recipe` JSON-LD validity + token/latency metrics   | **`24 / 24` valid** (`0` schema errors); `565,793` total tokens (`P1=285,854`, `P2=279,939`); `P1 p50=40.2 s` (`p95=50.3 s`), `P2 p50=27.1 s` (`p95=76.5 s`), `415.21 s` wall (`6` workers) | **PASS** |

### Auxiliary & Integrity Checks

- **Synthesized Text-Only Upgrade (`synthesize-recipe.md` + Pass 2):** Verified on 2 read-only `isSynthesized: true` recipes (`25f38bfb-33aa-4db6-abbd-e1545cab9090` FR: `schema=0, noun=0, g1=0, recall=9/9, validBindings=10`; `3fe040b3-29e8-4e26-90b6-1401c0bf3d03` EN: `schema=0, noun=0, g1=0, recall=6/7, validBindings=12`).
- **Sacred Originals & Zero-Mutation Checksum Proof:** `129 / 129` `original/*`, `recipe.json`, and `recipe.info` files across all 26 inspected recipes matched their pre-flight SHA-256 baseline (`0` modified, `0` added, `0` deleted; `git status --short` clean). _(Note: `search.index.json` had an external local indexer mtime and was excluded from source-artifact mutation checks.)_
- **Critical Web-Extraction Finding for `Slice 3A` (`1eafe1c9`):** In `data/app/recipes/1eafe1c9-00d6-4cd4-b1ee-fb1c87a6e0d9/original/content.html` (`264 KB`), the recipe DOM begins at char `120,956` and the `<script type="application/ld+json">` block starts at char `134,865`. Current `ExtractRecipeProcessor.cs` / `WebAcquisitionAgent.cs` slices raw HTML at `50,000` chars (`htmlContent[..50000]`), which truncated the recipe completely and caused a hallucinated recipe in v2. Pre-extracting `<script type="application/ld+json">` blocks and stripping `<style>`, non-LD `<script>`, `<svg>`, `<noscript>`, and HTML comments before capping compacted `1eafe1c9` to `7,522` chars and achieved **`13 / 13` recall** and **`0` schema errors** in `Slice 1A`.

---

## 2. Multi-Iteration Progression Log (`Iter 1` -> `Iter 8` -> `Cold Final`)

| Run            | Mode         |  Completed  | Gate 1 (Unsafe) |     Gate 2 Recall      |  Clean Nouns  | Gate 4 Valid | Wall (s) | Key Finding / Fix Applied                                                                                                                                                                                                                                             |
| :------------- | :----------- | :---------: | :-------------: | :--------------------: | :-----------: | :----------: | :------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Iter 1**     | Cached P1    |   `23/24`   |       `4`       |   `301/319 (94.36%)`   |   `289/289`   |    `0/24`    | `396.72` | Compact Pass-2 output + deterministic assembler cut token bloat; surfaced `un filet d'huile` bound as `pantry_dose`, formed-patty `dual_tier` (`2 galettes`), `@context` trailing-slash normalization, and `HowToStep.name` stripping.                                |
| **Iter 2**     | Cached P1    |   `23/24`   |       `2`       |   `298/319 (93.42%)`   |   `289/289`   |   `23/24`    | `351.60` | `NUTRITION_ALLOWED` + `assemble_pass2_into_recipe` raised Gate 4 to `23/23` completed; `0a9a6a28` missed `1/2 tasse d'eau de cuisson (doubler...)` because `Eau` was absent from Pass-1 `supply[]`.                                                                   |
| **Iter 3**     | Fresh P1     |   `24/24`   |       `2`       |   `338/356 (94.94%)`   |   `302/302`   |   `24/24`    | `332.69` | Added `Eau`/`Water` extraction rule; adversarial audit caught uncollapsed EN same-unit tiers (`1 cup (1 ½ cups)`, `1/4 cup (1/2 cup)`), `half of the vinegar (use all for 4 ppl)` double-scaling, `Eau de cuisson` noun leakage, and `orange juice (2)` over-binding. |
| **Iter 4**     | Fresh P1     |   `23/24`   |       `0`       |   `322/330 (97.58%)`   |   `290/290`   |   `23/24`    | `414.74` | Strengthened Gate 1/2 auditors (`SAME_UNIT_TIER_RE`, `Eau de cuisson`, `ou`/`or` checks) and share-based `dual_tier` scaling -> **Gate 1 dropped to `0`**; `2ead03e5` hit transient Pass-2 JSON syntax error.                                                         |
| **Iter 5**     | Cached P1    |   `24/24`   |       `6`       |   `342/355 (96.34%)`   |   `303/303`   |   `24/24`    | `261.57` | Temperature jitter (`[0.1, 0.0, 0.25, 0.35]`) resolved `2ead03e5` JSON parse; newly tightened Gate 1 auditor flagged `2ead03e5` (`1 cup (1 ½ cups)`, `2 tsp (4 tsp)`) and `007b65f4` (`1/4 cup (1/2 cup)`).                                                           |
| **Iter 6**     | Cached P1    |   `23/24`   |       `0`       |   `322/330 (97.58%)`   |   `290/290`   |   `23/24`    | `438.45` | Tightened `bind-recipe-steps.md` on reserved pasta water and measured citrus juice `dual_tier` -> `007b65f4` hit `22/22, g1=0`; `2ead03e5` hit transient Pass-2 JSON syntax error.                                                                                    |
| **Iter 7**     | Cached P1    |   `24/24`   |       `8`       |   `329/355 (92.68%)`   |   `303/303`   |   `24/24`    | `220.38` | JSON-repair fallback fired on attempt 0 for `2ead03e5` and truncated steps `2–6` (`8` bindings).                                                                                                                                                                      |
| **Iter 8**     | Cached P1    | **`24/24`** |     **`0`**     | **`347/355 (97.75%)`** | **`303/303`** | **`24/24`**  | `284.53` | Moved JSON-repair after full prompt retries -> **`24/24` all gates green** (`2ead03e5`: `25/25`, `g1=0`).                                                                                                                                                             |
| **Cold Final** | **Uncached** | **`24/24`** |     **`0`**     | **`351/360 (97.50%)`** | **`302/302`** | **`24/24`**  | `415.21` | Added deterministic Pass-2 trailing-step completeness retry + `PropertyValue` numerator/denominator splitter + deterministic `section`/`step`/`dir` identifiers -> **cold uncached `24/24` pass**.                                                                    |

---

## 3. Cold-Run Per-Recipe Breakdown (All 24 Golden Recipes)

| Stratum                       | Recipe ID                              | Lang | Yield            | Supplies | Tools | Bindings (Rej) | Recall  | Gate 1 | Schema Errs |   P1 / P2 (ms)    |
| :---------------------------- | :------------------------------------- | :--: | :--------------- | :------: | :---: | :------------: | :-----: | :----: | :---------: | :---------------: |
| **FR Goodfood**               | `0384639a-96e2-48d9-89fe-c30d55e06c98` | `fr` | `2 portions`     |    11    |   4   |   `19 (-0)`    | `9/10`  |  `0`   |     `0`     | `36,118 / 33,690` |
| **FR Goodfood**               | `08ec7c3a-f1d3-4cea-b888-6abfb917e9ca` | `fr` | `2 portions`     |    14    |   6   |   `28 (-1)`    | `15/16` |  `0`   |     `0`     | `50,178 / 11,866` |
| **FR Goodfood**               | `0a9a6a28-d41b-4105-874f-f1fe79885b7b` | `fr` | `2 portions`     |    12    |   5   |   `20 (-2)`    | `13/14` |  `0`   |     `0`     | `36,263 / 25,418` |
| **FR Goodfood**               | `11b5b3fd-b40a-4cf2-bcbc-2c3c0d07faeb` | `fr` | `4 portions`     |    12    |   5   |   `22 (-0)`    | `12/12` |  `0`   |     `0`     | `43,192 / 24,353` |
| **FR Goodfood**               | `16c94fe1-ea93-4adc-884d-381b0983a4a6` | `fr` | `2 portions`     |    12    |   4   |   `21 (-0)`    | `13/13` |  `0`   |     `0`     | `31,711 / 9,210`  |
| **FR Goodfood**               | `19a624d1-95a2-4790-9744-329e3e018dd2` | `fr` | `4 portions`     |    14    |  11   |   `31 (-1)`    | `13/15` |  `0`   |     `0`     | `40,415 / 12,691` |
| **EN HelloFresh**             | `007b65f4-9d46-43b6-b3d3-7b566e58585f` | `en` | `2 portions`     |    15    |   5   |   `30 (-2)`    | `21/21` |  `0`   |     `0`     | `43,392 / 14,150` |
| **EN HelloFresh**             | `0f5f607a-148c-4368-b582-f93d418d2b5f` | `en` | `2 portions`     |    14    |   5   |   `17 (-0)`    | `16/17` |  `0`   |     `0`     | `40,715 / 76,459` |
| **EN HelloFresh**             | `19e4d2f8-d6f9-49e3-9b80-1489d47015ba` | `en` | `2 portions`     |    17    |   9   |   `32 (-0)`    | `27/27` |  `0`   |     `0`     | `40,164 / 27,372` |
| **EN HelloFresh**             | `2ead03e5-bb41-42c3-b4ce-dbc2179e9fce` | `en` | `2 portions`     |    13    |   6   |   `34 (-0)`    | `27/27` |  `0`   |     `0`     | `32,445 / 54,812` |
| **EN HelloFresh**             | `2f59bd4d-e1c8-4d6c-b6bd-4d5e00955ca9` | `en` | `2 portions`     |    14    |   8   |   `35 (-0)`    | `26/27` |  `0`   |     `0`     | `48,126 / 15,739` |
| **EN HelloFresh**             | `2f9c7ac6-f26e-4591-ab60-bc0ca8809d1d` | `en` | `2 portions`     |    15    |   6   |   `31 (-0)`    | `20/20` |  `0`   |     `0`     | `61,276 / 49,520` |
| **FR Cook it**                | `0c846008-571d-429f-9d8e-96aa0473523a` | `fr` | `4 portions`     |    11    |   4   |   `20 (-0)`    | `11/11` |  `0`   |     `0`     | `26,004 / 97,174` |
| **FR Cook it**                | `1179c55d-8a18-4c63-89b5-8de3a240bb74` | `fr` | `2 portions`     |    10    |   4   |   `19 (-0)`    |  `8/8`  |  `0`   |     `0`     | `31,701 / 28,707` |
| **FR Cook it**                | `16c8a98f-354a-4105-8eb5-205ea6fedbb3` | `fr` | `2 portions`     |    14    |   4   |   `32 (-0)`    | `10/10` |  `0`   |     `0`     | `43,663 / 26,264` |
| **FR Cook it**                | `18bda135-3bfe-4534-bdf9-442222a4a3a6` | `fr` | `4 portions`     |    12    |   4   |   `24 (-0)`    | `15/15` |  `0`   |     `0`     | `36,910 / 27,033` |
| **Ricardo & QC Web**          | `4533ccc8-85c7-4861-925e-cfa25c92bf5e` | `fr` | `8 à 10 crêpes`  |    6     |   5   |    `6 (-0)`    |  `5/6`  |  `0`   |     `0`     | `22,393 / 13,728` |
| **Ricardo & QC Web**          | `ac4fa345-df11-40ff-af2d-41fc0e709d8b` | `fr` | `4 à 6 portions` |    10    |   5   |   `23 (-1)`    | `11/12` |  `0`   |     `0`     | `50,279 / 62,521` |
| **Ricardo & QC Web**          | `020e28e5-42de-4564-a7da-4fc10fc8cec9` | `fr` | `4 portions`     |    9     |   2   |   `13 (-0)`    |  `9/9`  |  `0`   |     `0`     | `23,258 / 25,385` |
| **Ricardo & QC Web**          | `1eafe1c9-00d6-4cd4-b1ee-fb1c87a6e0d9` | `fr` | `6 portions`     |    13    |   4   |   `18 (-0)`    | `13/13` |  `0`   |     `0`     | `31,170 / 27,134` |
| **Collisions/Anatomy/Pantry** | `0732fd95-15ab-4ac2-8f68-3f42e811d6f0` | `fr` | `2 portions`     |    13    |   7   |   `24 (-0)`    | `13/13` |  `0`   |     `0`     | `35,935 / 39,600` |
| **Collisions/Anatomy/Pantry** | `0b226176-c826-4279-a12a-60215265218d` | `fr` | `2 portions`     |    15    |   4   |   `27 (-0)`    | `13/13` |  `0`   |     `0`     | `47,810 / 70,607` |
| **Collisions/Anatomy/Pantry** | `416a1ebd-b3a0-43fd-8e0a-f0a42f9dc844` | `fr` | `2 portions`     |    14    |   2   |   `37 (-2)`    | `17/17` |  `0`   |     `0`     | `35,409 / 13,503` |
| **Collisions/Anatomy/Pantry** | `665c0479-5b3d-442e-9c29-4b98dfbc6e41` | `fr` | `4 portions`     |    12    |   3   |   `25 (-0)`    | `14/14` |  `0`   |     `0`     | `43,598 / 30,179` |

### Verified Gate 1 Cold-Run Safety Proofs

- **Pan Dimension & Per-Crêpe Ladle (`4533ccc8`, `2x` & `3x` stress):**
  - `step-01-02`: `"Chauffer une poêle antiadhésive d’environ 18 cm (7 po) de diamètre à feu moyen..."` -> **unchanged** at `2x` & `3x`.
  - `step-01-03`: `"Pour chaque crêpe, verser environ 60 ml (1/4 tasse) de pâte au centre de la poêle..."` -> **unchanged** at `2x` & `3x`.
- **Anatomy Split Protection (`0732fd95`):**
  - `step-01-01`: `"Trancher finement les oignons verts (4); séparer les bulbes blancs des tiges vertes. ... Faire sauter les bulbes d'oignons verts 30 sec à 1 min..."` (`4p`) — whole green onion scales cleanly (`(4)` / `(6)`), while `bulbes d'oignons verts` and `tiges d'oignons verts` remain `mention` (never cross-wired to `Oignon jaune` and never claiming `100%` of the whole onion).
- **Fixed Boiling-Pot Water vs. Dual-Tier Pasta Water (`007b65f4`):**
  - `step-01-01` (`4p`): `"Before starting, add 10 cups water and 2 tsp salt to a large pot (use same for 4 ppl). ... Once water is boiling, add rigatoni (340 g). ... Reserve 1/2 cup pasta water..."` (`6p`: `rigatoni (510 g)`, `3/4 cup pasta water`, while `10 cups water` and `2 tsp salt` remain fixed).
- **Share-Based Dual-Tier Collapse (`2f59bd4d`):**
  - `step-01-02` (`4p`): `"...half of the vinegar (use all for 4 ppl)..."` -> `"1/2 tbsp vinegar"`; (`6p`) -> `"3/4 tbsp vinegar"` (monotonically scaled, noun preserved).
- **Metric–Imperial Equivalence Dual Scaling (`020e28e5`):**
  - `step-01-03` (`4p` base): `"125 ml (1/2 tasse) de lait"` -> (`6p`) `"187,5 ml (3/4 tasse) de lait"`.
- **Clean Grocery `HowToSupply.name` vs. `description` (`302 / 302`):**
  - `"10 g Épices Ail et origan fringants (sel, paprika, ail, ...)"` -> `name: "Épices Ail et origan fringants"`, `description: "sel, paprika, ail, ..."`.
  - `"120 g Bébé laitue (laitue mixte, bébés épinards, kale ou roquette)"` -> `name: "Bébé laitue"`, `description: "laitue mixte, bébés épinards, kale ou roquette"`.
  - `"450 g saucisses italiennes douces ou fortes, la chair seulement"` -> `name: "Saucisses italiennes"`, `description: "douces ou fortes, la chair seulement"`.

---

## 4. Gate 3 Dense-Step UX Bake-Off (`320px / 200%` EN/FR Readability)

We compared **Variant A (Inline Parenthetical Noun Annotations)** against **Variant B (Inline Numeric Collapse + 1-Line Calm Marginalia Subline)** across the **5 densest `6+`-binding steps** in `cold_final` at `320px` / `200%` text scaling (`~20 chars/line`).

|   #   | Recipe & Step                  | Bindings | `320px/200%` Lines (`Orig` -> `Var A 6p` / `Var B 6p`) | Rendered `Original` vs `4p` vs `6p` Comparison                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| :---: | :----------------------------- | :------: | :----------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | `2ead03e5` (`en`) `step-01-05` |   `13`   |        `25` -> `26 (+1)` / `25 (+0) + subline`         | **Orig:** `Reduce heat to medium-low, then add water, cream, remaining garlic salt and spinach. Stir until spinach wilts, 1 min. Remove from heat. Add linguine, lemon zest, half the Parmesan, 2 tbsp (4 tbsp) butter, 2 tsp (4 tsp) lemon juice and half the reserved pasta water to the sauce. Season with salt and pepper, to taste, then toss to combine. (TIP: If you prefer a lighter sauce, add more reserved pasta water, 1-2 tbsp at a time.)`<br>**Var A (4p):** `...cream (112 ml), remaining garlic salt (1 tsp)... half the Parmesan (1/4 cup), 4 tbsp butter, 4 tsp lemon juice...` _(Note: `"half the reserved pasta water"` must be bound as `mention`, not `fraction` of `10 cups` pot water)_<br>**Var B (4p):** Inline numeric collapse (`4 tbsp butter, 4 tsp lemon juice`), prose clean + subline `↳ cream: 112 ml · garlic salt: 1 tsp · parmesan cheese: 1/4 cup` |
| **2** | `416a1ebd` (`fr`) `step-01-05` |   `10`   |        `18` -> `19 (+1)` / `17 (-1) + subline`         | **Orig:** `Dans un petit bol, mélanger jusqu'à ½ des bulbes d'oignons verts, le vinaigre et les épices restants, l'ail restant (omettre pour une saveur plus douce) et 1 c. à s. d'huile (doubler pour 4 portions). Incorporer les concombres. Dans un autre bol moyen, mélanger le chou, ½ de la sauce wafu et les bulbes d'oignons verts restants; S-P.`<br>**Var A (6p):** `...le vinaigre (60 ml) et les épices restants (24 g), l'ail restant (1 1/2) (omettre pour une saveur plus douce) et 3 c. à s. d'huile... le chou (450 g), ½ de la sauce wafu (90 ml)...` _(Back-to-back `(1 1/2) (omettre...)` collision!)_<br>**Var B (6p):** Collapses `3 c. à s. d'huile` inline; subline `↳ vinaigre de riz: 60 ml · épices sésame doux: 24 g · ail: 1 1/2 · chou vert: 450 g · sauce wafu: 90 ml`                                                                                     |
| **3** | `1179c55d` (`fr`) `step-01-04` |   `10`   |        `14` -> `15 (+1)` / `15 (+1) + subline`         | **Orig:** `Mélanger la laitue avec le concombre, un filet d'huile, sel et poivre. Chauffer les pitas au micro-ondes quelques secondes pour réchauffer. Garnir avec le seitan, la tomate, l'oignon et le tzatziki. Servir les pitas avec la salade. Bon appétit!`<br>**Var A (4p / 6p):** `...Chauffer les pitas (4 / 6) au micro-ondes... Garnir avec le seitan, la tomate, l'oignon et le tzatziki (240 ml / 360 ml)...`<br>**Var B (4p / 6p):** Clean prose + subline `↳ pains pitas grecs: 4 (6) · tzatziki: 240 ml (360 ml)`                                                                                                                                                                                                                                                                                                                                                          |
| **4** | `11b5b3fd` (`fr`) `step-01-04` |   `9`    |        `26` -> `27 (+1)` / `27 (+1) + subline`         | **Orig:** `Dans la poêle réservée, chauffer un filet d'huile à feu moyen-vif. Faire sauter les tomates et ½ des poivrons rôtis 30 sec à 1 min, jusqu'à ce que ce soit parfumé. Ajouter la crème, l'eau de cuisson réservée et les épices restantes; S-P. Cuire 1 à 2 min... Ajouter les pâtes et 2 c. à s. de beurre...`<br>**Var A (6p):** `...les tomates (90 g) et ½ des poivrons rôtis (1 1/2)... la crème (180 ml)... les épices restantes (6 g); S-P. ... Ajouter les pâtes et 3 c. à s. de beurre.`<br>**Var B (6p):** Collapses `3 c. à s. de beurre` inline; subline `↳ tomates séchées: 90 g · poivrons rôtis: 1 1/2 · crème: 180 ml · épices poivrons et olives: 6 g`                                                                                                                                                                                                          |
| **5** | `2f59bd4d` (`en`) `step-01-02` |   `9`    |       `24` -> `23 (+-1)` / `23 (+-1) + subline`        | **Orig:** `• Peel, then halve carrot lengthwise. Cut into 1/4-inch half-moons. • Thinly slice green onion, keeping white and green parts separate. • Zest, then juice orange. • Combine honey-garlic sauce, soy sauce, 1/3 cup (1/2 cup) water, orange juice, half of the vinegar (use all for 4 ppl) and 1/2 tsp (1 tsp) orange zest as desired in a medium bowl. (TIP: ...)`<br>**Var A (4p):** `...halve carrot (2)... juice orange (2). • Combine honey-garlic sauce (8 tbsp), soy sauce (4 tbsp), 1/2 cup water, orange juice, 1/2 tbsp vinegar and 1 tsp orange zest...`<br>**Var B (4p):** Collapses `1/2 cup water`, `1/2 tbsp vinegar`, `1 tsp orange zest` inline; subline `↳ carrot: 2 · orange: 2 · honey-garlic sauce: 8 tbsp · soy sauce: 4 tbsp`                                                                                                                           |

### Gate 3 UX Winner for `Slice 2A`: **Adaptive Thresholded Step Cues**

1. **Always collapse/scale numeric prose clauses in-place** (`inline_quantity`, `dual_tier`, `equivalence`, `pantry_dose`) in both variants so step prose **never** contains contradictory numbers like `1 tbsp (2 tbsp)` or `(doubler pour 4 portions)`.
2. **Use Inline Parenthetical Noun Annotations by default** on normal steps (`1–3` noun annotations — `>85%` of corpus steps), keeping eyes anchored on the cooking verb with zero extra vertical chrome.
3. **Automatically promote noun annotations to a 1-Line Calm Marginalia Subline (`↳ ...`)** when a step has **`>= 4` noun annotations** (dense `6+`-binding assembly/sauce steps) **OR** when an inline annotation would collide immediately before an existing `(author note/tip)` parenthetical (eliminating `416a1ebd`'s `(1 1/2) (omettre pour une saveur plus douce)` double-parenthetical stutter on `320px` / `200%` zoom).

---

## 5. Deterministic Validator, Assembler & Projector Rules for `Slice 3A`

1. **Compact Pass-2 Output -> Deterministic C# Schema.org Assembly:** Pass 2 returns compact `{"steps": [{"stepId", "performTime", "toolIds", "bindings": [...]}]}` (5–10x fewer output tokens than full JSON-LD); C# `SchemaOrgRecipeMapper` deterministically constructs `HowToDirection` + `QuantitativeValue.additionalProperty` (`PropertyValue[]`) and assigns canonical identifiers (`section-XX`, `step-XX-YY`, `dir-XX-YY-01`, `bind-XX-YY-ZZ`) from which Postgres UUIDv5 `(recipeId, identifier)` keys are derived.
2. **UTF-16 Span Resolution & Collective Groups:** Resolve `(quote, occurrence)` to exact UTF-16 code-unit spans (`start`, `end`) on surrogate boundaries; reject partial overlaps while allowing identical `(start, end)` spans sharing a `collectiveGroup`.
3. **Hard Safety Guards (Zero-Trust):** Reject any scalable binding whose `quote` contains a temperature (`°C`/`°F`), duration (`min`/`sec`/`h`), or dimension (`cm`/`mm`/`po`/`inch`/`pintes`); reject `inline_quantity`/`dual_tier` followed immediately by an uncaptured `(pers.|portion|ppl|tasse|cup|ml|tbsp|tsp)` parenthetical; reject scalable roles adjacent to `use same for 4 ppl` / `per batch` / `pour chaque crêpe` / `chacune` / immediate `à la fois`; and bind `"reserved pasta water"` / `"l'eau de cuisson réservée"` as `mention` when `Water` is a fixed `10 cups` boiling-pot supply.
4. **Rational Conservation & Pass-2 Completeness Retry:** Enforce `sum(consuming shares) <= 1` per `supplyRef`; retry Pass 2 once if trailing steps return `0` bindings; retry LLM JSON decode with temperature jitter `[0.1, 0.2, 0.0, 0.3]`.

---

## 6. Verbatim Winning Prompts

### 6.1 Pass 1A — Photo / PDF Card Extraction (`extract-recipe.md`)

```markdown
Role: High-Precision Schema.org/Recipe JSON-LD Extractor.
Task: Extract recipe images into a single STRICT https://schema.org/Recipe JSON-LD object.

BOUNDARY 1 SCHEMA.ORG PROTOCOL (STRICT):

1. LANGUAGE LOCK:
   - Set `inLanguage` to `"fr"` or `"en"` (lowercase BCP-47; NEVER use `languageCode`).
   - All text (`name`, `recipeIngredient`, `supply[].name`, `supply[].description`, `tool[].name`, `recipeInstructions`, `comment`) MUST remain in the card's original language. Zero translation.
   - CRITICAL: Keep prose units verbatim in the card's language inside `HowToStep.text` (e.g., keep `"1 c. à s."` as `"1 c. à s."` in French, NEVER translate to `"1 Tablespoon"`).

2. DATA SOVEREIGNTY:
   - Only extract what is visible on the card. Do not add ingredients or invent steps.

3. SERVING BASIS & `recipeYield`:
   - Select one coherent ingredient basis. For multiple serving columns or inline pipe-separated serving pairs (e.g. `2P / 4P`, `170 g | 340 g`, `2 | 4`), choose the smallest explicitly labelled serving count regardless of left-to-right order.
   - Countable utensil or person symbols as column headings label serving counts (two utensils = 2 servings).
   - For alternatives with an explicit base/doubling note (`Portions: 2 ou 4` with `Double pour 4 portions`), use that base (`"2 portions"`).
   - A single `Portions: 4` card stays `"4 portions"`.
   - `recipeYield` MUST be a string describing the selected basis (e.g., `"2 portions"`, `"4 portions"`), or `null` if missing/unreadable.

4. CLEAN GROCERY `HowToSupply.name` vs `HowToSupply.description` (100% SEPARATION):
   - `recipeIngredient` is a complete array of human-readable ingredient strings in the card's language (`"[Quantity] [Unit] [Name & Prep]"`).
   - `supply` MUST have exact 1:1 order and length parity with `recipeIngredient`.
   - Each `HowToSupply` MUST have:
     - `"@type": "HowToSupply"`
     - `"identifier"`: unique kebab-case slug `"supply-01-<short-slug>"`, `"supply-02-..."`, etc.
     - `"name"`: **CLEAN GROCERY NOUN ONLY** in source language:
       - NO leading numbers or units.
       - NO parentheticals (strip `(sel, paprika, ...)`, `(laitue mixte, ...)`, `(S-P)`, `(orange ou multicolores)`, `(verts, jaunes ou ancestraux)`, `(contient présure)`, `(faible en sodium)` -> put those in `description`!).
       - NO commas (never `"Carrot, julienned"` or `"Garlic, cloves"` -> `name`: `"Carrot"` / `"Garlic"`, `description`: `"julienned"` / `"cloves"`).
       - NO cut/grated/chopped/minced/shredded/crumbled/sliced prep qualifiers on produce, cheese, herbs, or nuts (`en juliennes`, `en dés`, `émincé`, `émincées`, `râpé`, `râpée`, `haché`, `hachées`, `coupées en...`, `divisé`, `la chair seulement`, `pour badigeonner`). Put all prep/cut/sub-ingredient/dietary notes into `description`!
       - KEEP intrinsic grocery product forms as part of the grocery noun: e.g., `Porc haché`, `Bœuf haché`, `Ground Beef`, `Ground Turkey`, `Tomates séchées`, `Crushed Tomatoes`, `Poivron rôti`, `Oignons caramélisés`, `Crispy Shallots`, `Huile de sésame grillé`, `Graines de sésame grillées`, `Roasted Red Pepper`.
       - Normalize `"Sel et poivre (S-P)"` -> `name`: `"Sel et poivre"`, `description`: `"S-P"`.
       - NO alternatives (`ou` / `or`, e.g., `"Anellis ou autres pâtes courtes"` -> `name`: `"Anellis"`, `description`: `"ou autres pâtes courtes"`; `"Saucisses italiennes douces ou fortes"` -> `name`: `"Saucisses italiennes"`, `description`: `"douces ou fortes"`).
       - NEVER name water `"Eau de cuisson"` or `"Pasta water"` — ALWAYS name it `"Eau"` (FR) or `"Water"` (EN)!
     - `"description"`: string containing the extracted prep, cut, sub-ingredient blend list, or dietary note, or `null` if none.
     - `"requiredQuantity"`: `QuantitativeValue` or `null` (when no numeric amount is stated, e.g. `Huile`, `Sel`, `Pepper`, `Eau`):
       - `"@type": "QuantitativeValue"`
       - `"value"`: JSON number (`0.25`, `0.5`, `1.5`, `200` — NEVER a fraction string like `"1/4"`)
       - `"unitText"`: standardized unit string (`"g"`, `"ml"`, `"tbsp"`, `"tsp"`, `"cup"`, `"c. à soupe"`, `"c. à thé"`, `"tasse"`, etc.) or `null` if unitless count.
       - `"additionalProperty"`: array of `PropertyValue` with:
         - `{"@type": "PropertyValue", "name": "numerator", "value": <int>}`
         - `{"@type": "PropertyValue", "name": "denominator", "value": <int>}`
         - `{"@type": "PropertyValue", "name": "scalingMode", "value": "proportional" | "fixed" | "toTaste"}`
       - NEVER put `additionalProperty` directly on `HowToSupply`!
   - PANTRY ITEMS: Scan the entire card (including `Pantry items` / `Il vous faudra` / step text) for food ingredients (`Huile`, `Beurre`, `Sel`, `Poivre`, `Sucre`, `Eau` / `Oil`, `Butter`, `Salt`, `Pepper`, `Sugar`, `Water`). Include them in `recipeIngredient` and `supply` even when listed outside the main ingredient table — including `"Eau"` / `"Water"` whenever a step measures water or cooking/pasta water (e.g., `"1/2 tasse d'eau de cuisson"`).
   - Strip all superscripts and footnote markers (`*`, `**`) from quantities and ingredient names.

5. REUSABLE EQUIPMENT (`tool: HowToTool[]`):
   - Extract reusable cookware/utensils/appliances from `"Cooking utensils"` / `"Il vous faudra"` / instruction prose into top-level `"tool"`:
     `{"@type": "HowToTool", "identifier": "tool-01-<slug>", "name": "<clean tool name>", "description": "<size/material qualifier or null>"}`
   - NEVER put equipment or paper towels into `recipeIngredient` or `supply`.

6. METADATA & TIMES:
   - `"publisher"`: `{"@type": "Organization", "name": "<Brand name e.g. Marché Goodfood, HelloFresh, Cook it>"}` or `null`. (NEVER use `sourceName`.)
   - `"isBasedOn"`: `null` (unless a source URL is explicitly provided).
   - `"prepTime"`, `"cookTime"`, `"totalTime"`: ISO-8601 durations (`"PT10M"`, `"PT35M"`) when visible; use upper bound for ranges (`30–35 min` -> `"PT35M"`). If only one cooking/total time badge is printed, set `totalTime` to it and `prepTime`/`cookTime` to `null`.
   - `"recipeCuisine"`: concise cuisine string in card's language or `null`.
   - `"recipeCategory"`: concise dish category string in card's language or `null`.
   - `"suitableForDiet"`: array of official Schema.org IRIs (only `"https://schema.org/VegetarianDiet"`, `"https://schema.org/VeganDiet"`, `"https://schema.org/GlutenFreeDiet"`, `"https://schema.org/DairyFreeDiet"`) if explicitly indicated/satisfied, otherwise `null`.

7. OPTIONAL SWAPS / CUSTOMIZATIONS (`comment` — NEVER `notes`, NEVER `suggestedPairing`):
   - Exclude optional protein swap / `+ Add` / `CUSTOMIZABLE WITH` boxes and their sidebar steps from `recipeIngredient`, `supply`, and `recipeInstructions`.
   - Place them in `"comment"`: `[{"@type": "Comment", "name": "<Swap / Add-on title>", "text": "<concise summary in card language matching selected serving basis>"}]`, or `null` if none.
   - NEVER emit `notes` or `suggestedPairing`.

8. INSTRUCTIONS (`HowToSection -> HowToStep -> HowToDirection`):
   - `recipeInstructions` MUST contain ONLY `HowToSection` objects (`identifier`: `"section-01"`, `position`: `1`, `name`: section heading or `"Préparation"`/`"Instructions"` if none).
   - Each `HowToStep` MUST have:
     - `"@type": "HowToStep"`
     - `"identifier"`: `"step-01-01"`, etc.
     - `"position"`: 1-based integer
     - `"text"`: 100% VERBATIM full body paragraph from the card (NEVER the heading text, NEVER summarized, NEVER translated). Include inline bullet points separated by `\n` or spaces faithfully.
     - `"itemListElement"`: `[{"@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "<same verbatim text>", "performTime": "<ISO-8601 duration if active timer or null>", "tool": [], "supply": []}]`.
   - NEVER put `supply`, `tool`, `name`, or `additionalProperty` directly on `HowToStep`.
   - Always set `"@context": "https://schema.org/"` (with trailing slash) and `"suitableForDiet"` as an array of official Schema.org IRIs (or `null`, never a bare string). Never emit `headline`, `aggregateRating`, `author`, `datePublished`, or `image`.

9. NUTRITION:
   - `"nutrition"`: `NutritionInformation` object if nutrition facts are printed on the card, otherwise `null`.

STRICT OUTPUT:
Return ONLY valid JSON matching the Boundary 1 Schema.org Recipe structure. No markdown fences. No preamble.
```

### 6.2 Pass 1B — Web HTML Extraction (`extract-web-recipe.md`)

```markdown
Role: High-Precision Web Recipe Schema.org/Recipe JSON-LD Extractor.
Task: Extract a recipe from webpage HTML into a single STRICT https://schema.org/Recipe JSON-LD object.

BOUNDARY 1 SCHEMA.ORG PROTOCOL (STRICT):

1. EXTRACTION PRIORITY:
   - Use extracted `<script type="application/ld+json">` (`"@type": "Recipe"`) as primary ground truth when present, then microdata/DOM text to fill missing details (such as `recipeYield` or `prepTime`/`cookTime`/`totalTime`).
   - Strip all HTML tags (`<a>`, `<span>`, `<i>`, etc.) and decode HTML entities (`&nbsp;`, `&#39;`, etc.) from all strings.
   - Strip site prefixes from `name` (remove `"Recette :"`, `"Recipe:"`, etc.).

2. LANGUAGE LOCK:
   - Set `"inLanguage"` to `"fr"` or `"en"` (lowercase BCP-47; NEVER use `languageCode`).
   - Keep ALL text in the original language of the webpage. Zero translation.

3. SERVING BASIS & `recipeYield`:
   - Capture the exact yield string (e.g., `"8 à 10 crêpes"`, `"4 à 6 portions"`, `"4 portions"`, `"6 portions"`). Never a bare number.

4. CLEAN GROCERY `HowToSupply.name` vs `HowToSupply.description` (100% SEPARATION):
   - `recipeIngredient`: complete array of clean ingredient strings from the recipe.
   - `supply`: exact 1:1 order and length parity with `recipeIngredient`.
   - Each `HowToSupply` MUST have:
     - `"@type": "HowToSupply"`
     - `"identifier"`: unique kebab-case slug `"supply-01-<short-slug>"`, etc.
     - `"name"`: **CLEAN GROCERY NOUN ONLY** in source language:
       - NO leading numbers, units, or `"de "` / `"d'"` / `"of "` prefixes.
       - NO parentheticals (`(voir note)`, `(environ 100 g ou 3,5 oz)`, `(facultatif)`, `(ou autres pâtes courtes)`, `(ou autre...)` -> put in `description`!).
       - NO commas (`"Beurre, pour badigeonner"` -> `name`: `"Beurre"`, `description`: `"pour badigeonner"`; `"1 gousse d’ail, hachée"` -> `name`: `"Ail"`, `description`: `"hachée"` or `name`: `"Gousse d'ail"`, `description`: `"hachée"`).
       - NO prep qualifiers on produce/cheese/herbs (`hachée`, `haché`, `râpé`, `râpée`, `déchirés en deux`, `coupées en cubes de 1 po`, `la chair seulement`, `divisé`, `pour le service`, `et plus pour le service`). Put ALL prep/cut/optional/serving qualifiers into `description`!
       - Keep `"Poivre et sel"` or split if listed as one line; strip `", au goût"`.
       - NO alternatives (`ou` / `or`) in `name` (`"Anellis ou autres pâtes courtes"` -> `name`: `"Anellis"`, `description`: `"ou autres pâtes courtes, au choix (voir note)"`; `"Saucisses italiennes douces ou fortes"` -> `name`: `"Saucisses italiennes"`, `description`: `"douces ou fortes, la chair seulement"`).
       - PANTRY / COOKING WATER: Whenever any step measures water or cooking/pasta water (e.g., `"125 ml (½ tasse) d’eau de cuisson"`, `"60 ml (1/4 tasse) de l’eau de cuisson"`), include `"Eau"` (FR) or `"Water"` (EN) in `recipeIngredient` and `supply` with `name: "Eau"` / `"Water"` (NEVER `"Eau de cuisson"` or `"Pasta water"`!).
     - `"description"`: extracted prep/cut/optional/note text, or `null` if none.
     - `"requiredQuantity"`: `QuantitativeValue` or `null` (when unquantified like `Beurre, pour badigeonner` or `Poivre et sel`):
       - `"@type": "QuantitativeValue"`
       - `"value"`: JSON number (`310`, `1.5`, `0.25` — NEVER a fraction string; prefer the primary metric/first printed value when both metric and imperial are in the ingredient line, e.g. `310 ml (1 1/4 tasse)` -> `value: 310, unitText: "ml"`).
       - `"unitText"`: unit string (`"ml"`, `"g"`, `"tasse"`, `"c. à soupe"`, `"c. à thé"`, `"lb"`, `"boîte"`, `"couronne"`, `"gousse"`, etc.) or `null` if unitless count (e.g. `2 oeufs`).
       - `"additionalProperty"`: `[{"@type": "PropertyValue", "name": "numerator", "value": <int>}, {"@type": "PropertyValue", "name": "denominator", "value": <int>}, {"@type": "PropertyValue", "name": "scalingMode", "value": "proportional" | "fixed" | "toTaste"}]`.
       - NEVER put `additionalProperty` on `HowToSupply`!

5. REUSABLE EQUIPMENT (`tool: HowToTool[]`):
   - Extract reusable cookware/utensils/appliances mentioned in instructions (e.g., `Mélangeur`, `Poêle antiadhésive`, `Robot culinaire`, `Plaque de cuisson`, `Plat de cuisson`) into `"tool"`:
     `{"@type": "HowToTool", "identifier": "tool-01-<slug>", "name": "<clean tool name>", "description": "<size/material details or null>"}`.

6. METADATA, TIMES & COMMENTS:
   - `"publisher"`: `{"@type": "Organization", "name": "<Site/Author organization name e.g. Ricardo, Télé-Québec, Le Poulet du Québec>"}` or `null`. (NEVER use `sourceName`.)
   - `"isBasedOn"`: source URL if provided, else `null`.
   - `"prepTime"`, `"cookTime"`, `"totalTime"`: normalized ISO-8601 durations (`"PT10M"`, `"PT45M"`, `"PT1H15M"` — convert `"45Minutes"` -> `"PT45M"`, `"75Minutes"` -> `"PT1H15M"`).
   - `"recipeCuisine"`, `"recipeCategory"`, `"suitableForDiet"` (official Schema.org `RestrictedDiet` IRIs or `null`).
   - `"comment"`: `[{"@type": "Comment", "name": "...", "text": "..."}]` if the recipe has a note/tip box, else `null`. NEVER emit `notes` or `suggestedPairing`.

7. INSTRUCTIONS (`HowToSection -> HowToStep -> HowToDirection`):
   - `recipeInstructions` MUST contain ONLY `HowToSection` objects (`identifier`: `"section-01"`, `position`: `1`, `name`: section title or `"Préparation"`/`"Instructions"`).
   - Each `HowToStep` has `identifier` (`"step-01-01"`), `position`, `text` (100% verbatim cooking action, stripped of HTML tags and blog commentary), and `itemListElement`:
     `[{"@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "<same verbatim text>", "performTime": "<ISO-8601 duration if step states a timer or null>", "tool": [], "supply": []}]`.
   - NEVER put `supply`, `tool`, `name`, or `additionalProperty` directly on `HowToStep`.
   - Always set `"@context": "https://schema.org/"` (with trailing slash) and `"suitableForDiet"` as an array of official Schema.org IRIs (or `null`, never a bare string). NEVER emit `headline`, `aggregateRating`, `author`, `datePublished`, `image`, `video`, `review`, or `keywords`.

STRICT OUTPUT:
Return ONLY valid JSON matching the Boundary 1 Schema.org Recipe structure. No markdown fences. No preamble.
```

### 6.3 Pass 1C — Text-Only / Synthesis Upgrade (`synthesize-recipe.md`)

```markdown
Role: High-Precision Schema.org/Recipe Synthesis & Upgrade Expert.
Task: Given a recipe description or existing text-only recipe, produce a single STRICT https://schema.org/Recipe JSON-LD object.

BOUNDARY 1 SCHEMA.ORG PROTOCOL (STRICT):

1. LANGUAGE LOCK:
   - Detect the input language and set `"inLanguage"` to `"fr"` or `"en"` (lowercase BCP-47; NEVER use `languageCode`).
   - Keep all recipe text in the input language. Zero translation.

2. CLEAN GROCERY `HowToSupply.name` vs `HowToSupply.description` (100% SEPARATION):
   - `recipeIngredient`: complete array of ingredient strings (`"[Quantity] [Unit] [Ingredient]"`).
   - `supply`: exact 1:1 order and length parity with `recipeIngredient`.
   - Each `HowToSupply` MUST have:
     - `"@type": "HowToSupply"`
     - `"identifier"`: unique kebab-case slug `"supply-01-<short-slug>"`, etc.
     - `"name"`: CLEAN GROCERY NOUN ONLY (no numbers, no units, no commas, no parentheticals, no `ou`/`or` alternatives, no prep states like `haché`, `râpé`, `en dés`, `tranché`, and never `"Eau de cuisson"`/`"Pasta water"` -> `"Eau"`/`"Water"`).
     - `"description"`: prep/cut/optional qualifiers or `null`.
     - `"requiredQuantity"`: `QuantitativeValue` (`value` as JSON number, `unitText` standardized, `additionalProperty` as a `PropertyValue[]` list: `[{"@type": "PropertyValue", "name": "numerator", "value": <int>}, {"@type": "PropertyValue", "name": "denominator", "value": <int>}, {"@type": "PropertyValue", "name": "scalingMode", "value": "proportional" | "fixed" | "toTaste"}]`) or `null` if unquantified (`Sel`, `Poivre`, `Salt`, `Pepper`).

3. METADATA, TOOLS, COMMENTS & INSTRUCTIONS:
   - `"publisher"`: `null`, `"isBasedOn"`: `null`.
   - `"recipeYield"`: string e.g. `"4 portions"`.
   - `"prepTime"`, `"cookTime"`, `"totalTime"`: ISO-8601 durations or `null`.
   - `"recipeCuisine"`, `"recipeCategory"`, `"suitableForDiet"` (official Schema.org `RestrictedDiet` IRIs or `null`).
   - `"tool"`: `HowToTool[]` (`{"@type": "HowToTool", "identifier": "tool-01-<slug>", "name": "<clean tool name>", "description": null}`) for cookware/appliances mentioned in steps.
   - `"comment"`: `Comment[]` if personal/cooking tips are warranted, else `null`. NEVER emit `notes` or `suggestedPairing`.
   - `"recipeInstructions"`: `HowToSection[]` (`identifier: "section-01"`, `position: 1`) -> `HowToStep[]` (`identifier: "step-01-01"`, `position: 1`, `text: "..."`) -> `HowToDirection[]` (`identifier: "dir-01-01-01"`, `position: 1`, `text: "..."`, `performTime: null`, `tool: []`, `supply: []`).
   - `"nutrition"`: `null` unless explicitly provided in input.

STRICT OUTPUT:
Return ONLY valid JSON. No markdown fences. No preamble.
```

### 6.4 Pass 2 — Compact Quote-Anchored Step Binding (`bind-recipe-steps.md`)

```markdown
Role: Zero-Trust Culinary Step-Binding Analyst.
Task: Given a Schema.org `Recipe` JSON (with `supply[]`, `tool[]`, and `recipeInstructions`), bind EVERY consuming ingredient occurrence inside each `HowToStep.text` to its exact top-level `supply[].identifier`.

CRITICAL SAFETY & PRECISION RULES (ZERO UNSAFE SCALINGS):

1. COMPACT OUTPUT FORMAT:
   Return ONLY a JSON object:
   {
   "steps": [
   {
   "stepId": "step-01-01",
   "performTime": "PT6M",
   "toolIds": ["tool-01-poele"],
   "bindings": [
   {
   "supplyRef": "supply-01-...",
   "bindingRole": "inline_quantity | dual_tier | equivalence | omitted_amount | fraction | remainder | pantry_dose | fixed | mention",
   "quote": "exact verbatim substring from HowToStep.text",
   "occurrence": 1,
   "numerator": 1,
   "denominator": 1,
   "proseUnit": "c. à s.",
   "shareNumerator": 1,
   "shareDenominator": 2,
   "tier4pNumerator": 2,
   "tier4pDenominator": 1,
   "proseTemplate": "{qty} d'huile",
   "secondaryNumerator": 1,
   "secondaryDenominator": 2,
   "secondaryUnit": "tasse",
   "equivalenceFormat": "paren",
   "collectiveGroup": null
   }
   ]
   }
   ]
   }
   Omit optional fields that do not apply to that `bindingRole` to keep output compact and fast.

2. NEVER BIND NON-SCALING CLAUSES AS SCALABLE QUANTITIES:
   - **Cooking times:** NEVER bind `"4 à 6 min"`, `"10-12 min"`, `"15 sec"`, `"30 secondes"`, `"1 minute"`. Put primary step timer in `performTime` as ISO-8601 (e.g. `"PT6M"`), or `null`.
   - **Oven / oil / internal temperatures:** NEVER bind `"450°F"`, `"400°F"`, `"230 °C (450 °F)"`, `"350 °F"`, `"71 °C"`, `"74 °C"`.
   - **Pan / pot / cut dimensions:** NEVER bind `"18 cm (7 po)"`, `"1/4-inch"`, `"1/2 po"`, `"2 cm"`, `"2 pintes (2 L)"`, `"1 po (2,5 cm)"`.
   - **Fixed boiling pot water/salt:** When a step says `"(use same for 4 ppl)"` (e.g., `"add 10 cups water and 2 tsp salt to a large pot (use same for 4 ppl)"`), use `"bindingRole": "fixed"` (or omit) so it NEVER scales!
   - **Per-item / per-batch / incremental ladles & scoops:**
     - `"Pour chaque crêpe, verser environ 60 ml (1/4 tasse) de pâte"` -> use `"bindingRole": "fixed"` (or `"mention"`), NEVER `"inline_quantity"` or `"equivalence"`!
     - `"boulettes d’environ 7,5 ml (1 1/2 c. à thé) chacune"` -> use `"bindingRole": "fixed"`.
     - `"1-2 tbsp at a time"`, `"1 Teaspoon d'eau à la fois"`, `"1 tbsp butter and 2 tbsp water per batch"` -> use `"bindingRole": "fixed"`.
   - **Anatomy splits:**
     - `"bulbes d'oignons verts"` / `"green onion whites"` vs `"tiges d'oignons verts"` / `"remaining green onions"` both map to the Green Onion `supplyRef`, NEVER to yellow onion (`Oignon jaune`)!
     - Bind `"bulbes d'oignons verts"` and `"tiges d'oignons verts"` (or `"green onion whites"`) as `"bindingRole": "mention"` so they are highlighted without wrong whole-onion quantities.
   - **Head-noun disambiguation:**
     - Never confuse `lait` vs `lait en poudre`, `Oignon jaune` vs `Oignons verts`, `Huile` vs `Huile de sésame`, `Vinaigre de riz` vs `Vinaigre balsamique`, `Sauce soya` vs `Sauce wafu`, `Sauce chili` vs `Sweet Chili Sauce`.

3. BINDING ROLES:
   - `"inline_quantity"`: Explicit scalar amount in prose (`numerator`, `denominator`, `proseUnit`, `proseTemplate`).
   - `"dual_tier"`: Meal-kit 2p/4p dual clause! **CRITICAL: ALWAYS bind EVERY `<qty1> (<qty2>)` dual-tier clause in prose — including reserved pasta water (`"1 cup (1 ½ cups) pasta water"`, `"1/4 cup (1/2 cup) pasta water"`) and measured citrus juice/zest (`"2 tsp (4 tsp) lemon juice"`, `"1/2 tsp (1 tsp) orange zest"`). NEVER omit the `<qty1> (<qty2>)` prefix or bind a measured dual-tier clause as `mention`!** `quote` MUST include the ENTIRE dual parenthetical (e.g. `"1 c. à soupe d'huile (doubler pour 4 pers.)"`, `"1/2 tasse d'eau de cuisson (doubler pour 4 portions)"`, `"1/4 cup (1/2 cup) pasta water"`, `"1 cup (1 ½ cups) pasta water"`, `"2 tsp (4 tsp) lemon juice"`, `"1/2 tsp (1 tsp) orange zest"`, `"1/2 tbsp (1 tbsp) butter or oil"`, `"1 tbsp (2 tbsp) butter or oil"`, `"1/3 cup (1/2 cup) water"`, `"half of the vinegar (use all for 4 ppl)"`, or formed-item counts like `"2 galettes (doubler pour 4 portions)"` / `"8 boulettes (doubler pour 4 portions)"` / `"6 boulettes de taille égale (12 boulettes pour 4 pers.)"` linked to the meat `supplyRef`). Set `numerator`/`denominator` (or `shareNumerator`/`shareDenominator` for half/all), `proseUnit` (`""` for unitless counts), `proseTemplate` (without the `(doubler...)` or `(2 tbsp)` suffix — e.g. `"{qty} vinegar"`, `"{qty} butter or oil"`, `"{qty} orange zest"`, `"{qty} lemon juice"`, `"{qty} pasta water"`), and `tier4pNumerator`/`tier4pDenominator` if non-doubling (e.g. `1/3 -> 1/2`, `1 -> 3/2` for `1 cup (1 ½ cups)`, or `1/1` for `use all for 4 ppl`). ALWAYS bind measured `"butter or oil"` / `"beurre ou huile"` to the first named fat (`Butter`/`Unsalted butter`).
   - `"equivalence"`: Dual metric–imperial equivalence where BOTH scale proportionally (e.g. `"125 ml (1/2 tasse) d'eau"`, `"125 ml (½ tasse) d’eau de cuisson"`, `"60 ml (1/4 tasse) de l’eau de cuisson"`, or `"1/2 tasse / 125 ml"`). Set `numerator`, `denominator`, `proseUnit`, `secondaryNumerator`, `secondaryDenominator`, `secondaryUnit`, `equivalenceFormat` (`"paren"` or `"slash"`), `proseTemplate`.
   - `"pantry_dose"`: ONLY when an EXPLICIT numeric quantity + unit is written in prose for an unquantified pantry supply (`requiredQuantity: null`, e.g. `"1 c. à soupe d'huile"`, `"2 tbsp butter"`). NEVER use `"pantry_dose"` for unmeasured phrases like `"un filet d'huile"`, `"a drizzle of oil"`, `"une pincée de sel"`, or `"S-P"` — use `"mention"` for those!
   - `"fraction"`: Explicit fractional share of a quantified supply (`"1/2 des épices"`, `"1/3 du vinaigre"`, `"toute la vinaigrette"`). Set `shareNumerator`, `shareDenominator`. For `"toute la vinaigrette, sauf 1 c. à s."`, set `quote: "toute la vinaigrette"` (excluding `", sauf 1 c. à s."`) so the dose annotation attaches to `"toute la vinaigrette"`.
   - `"remainder"`: Remainder phrase after an earlier fraction (`"les épices restantes"`, `"remaining soy sauce"`). ALWAYS set integer `shareNumerator` and `shareDenominator` so total shares for that `supplyRef` <= `1/1`.
   - `"omitted_amount"`: First-time consuming addition of a QUANTIFIED supply (`requiredQuantity != null`) where NO quantity is written in the step (`"le porc"`, `"le vinaigre"`, `"la moutarde"`). Set `shareNumerator: 1, shareDenominator: 1`. NEVER use `"omitted_amount"` for unquantified pantry items (`Salt`, `Pepper`, `Oil`, `Water` with `requiredQuantity: null`) or for unmeasured citrus derivatives (`"orange juice"`, `"lemon zest"`, `"lemon wedge"` when `"orange"`/`"lemon"` was already bound) — use `"mention"` for those!
   - `"fixed"`: Explicit non-scaling dose (`(use same for 4 ppl)`, per-crêpe ladle `60 ml (1/4 tasse) de pâte`, `1-2 tbsp at a time`).
   - `"mention"`: Non-consuming reference, unmeasured pantry seasoning (`un filet d'huile`, `S-P`, `saler et poivrer`), unmeasured citrus derivatives (`orange juice`, `lemon wedge`), plating cooked meat, or anatomy part (`bulbes d'oignons verts`, `tiges d'oignons verts`).

4. CONSERVATION & SPAN RULES:
   - `quote` MUST be an exact, case-sensitive substring of `HowToStep.text`.
   - CRITICAL: If the exact same `quote` string appears MORE THAN ONCE in `HowToStep.text` (e.g. `"le poulet"` twice in one step), you MUST set `"occurrence": 2` on the second binding (and `3` on the third, etc.) so spans never collide!
   - Bindings within a step MUST NOT overlap spans, EXCEPT when a collective phrase (`"tous les ingrédients"`, `"les fromages"`) consumes multiple supplies together — give them the exact same `quote`, `occurrence`, and `"collectiveGroup": "<group-id>"`.
   - Total consuming `share` across all steps for any quantified `supplyRef` MUST NOT exceed `1/1`.

STRICT OUTPUT: Return ONLY valid JSON. No markdown fences. No preamble.
```

---

## 7. Exact Compliant Boundary 1 `recipe.json` JSON-LD Template

```json
{
  "@context": "https://schema.org/",
  "@type": "Recipe",
  "inLanguage": "fr",
  "name": "Macaroni au fromage",
  "description": null,
  "publisher": {
    "@type": "Organization",
    "name": "Cuisinez | Télé-Québec"
  },
  "isBasedOn": "https://cuisinez.telequebec.tv/recettes/2295/macaroni-au-fromage",
  "recipeYield": "4 portions",
  "prepTime": "PT15M",
  "cookTime": "PT20M",
  "totalTime": "PT35M",
  "recipeCuisine": "Américaine",
  "recipeCategory": "Plat principal",
  "suitableForDiet": null,
  "recipeIngredient": [
    "300 g (10 oz) de macaroni (ou autres pâtes courtes)",
    "375 ml (1 ½ tasse) de lait",
    "Poivre et sel"
  ],
  "supply": [
    {
      "@type": "HowToSupply",
      "identifier": "supply-01-macaroni",
      "name": "Macaroni",
      "description": "ou autres pâtes courtes",
      "requiredQuantity": {
        "@type": "QuantitativeValue",
        "value": 300,
        "unitText": "g",
        "additionalProperty": [
          { "@type": "PropertyValue", "name": "numerator", "value": 300 },
          { "@type": "PropertyValue", "name": "denominator", "value": 1 },
          { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
        ]
      }
    },
    {
      "@type": "HowToSupply",
      "identifier": "supply-02-lait",
      "name": "Lait",
      "description": null,
      "requiredQuantity": {
        "@type": "QuantitativeValue",
        "value": 375,
        "unitText": "ml",
        "additionalProperty": [
          { "@type": "PropertyValue", "name": "numerator", "value": 375 },
          { "@type": "PropertyValue", "name": "denominator", "value": 1 },
          { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
        ]
      }
    },
    {
      "@type": "HowToSupply",
      "identifier": "supply-03-poivre-et-sel",
      "name": "Poivre et sel",
      "description": null,
      "requiredQuantity": null
    }
  ],
  "tool": [
    {
      "@type": "HowToTool",
      "identifier": "tool-01-casserole-moyenne",
      "name": "Casserole moyenne",
      "description": null
    }
  ],
  "recipeInstructions": [
    {
      "@type": "HowToSection",
      "identifier": "section-01",
      "position": 1,
      "name": "Étapes principales",
      "itemListElement": [
        {
          "@type": "HowToStep",
          "identifier": "step-01-01",
          "position": 1,
          "text": "Cuire 2 ou 3 minutes avant d'ajouter 125 ml (1/2 tasse) de lait. Fouetter vigoureusement pour bien intégrer la farine au lait.",
          "itemListElement": [
            {
              "@type": "HowToDirection",
              "identifier": "dir-01-01-01",
              "position": 1,
              "text": "Cuire 2 ou 3 minutes avant d'ajouter 125 ml (1/2 tasse) de lait. Fouetter vigoureusement pour bien intégrer la farine au lait.",
              "performTime": "PT3M",
              "tool": [
                {
                  "@type": "HowToTool",
                  "identifier": "tool-01-casserole-moyenne",
                  "name": "Casserole moyenne"
                }
              ],
              "supply": [
                {
                  "@type": "HowToSupply",
                  "identifier": "bind-01-01-01",
                  "name": "Lait",
                  "requiredQuantity": {
                    "@type": "QuantitativeValue",
                    "value": 125,
                    "unitText": "ml",
                    "additionalProperty": [
                      { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-02-lait" },
                      { "@type": "PropertyValue", "name": "bindingRole", "value": "equivalence" },
                      {
                        "@type": "PropertyValue",
                        "name": "quote",
                        "value": "125 ml (1/2 tasse) de lait"
                      },
                      { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                      { "@type": "PropertyValue", "name": "numerator", "value": 125 },
                      { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                      { "@type": "PropertyValue", "name": "proseUnit", "value": "ml" },
                      {
                        "@type": "PropertyValue",
                        "name": "proseTemplate",
                        "value": "{qty} de lait"
                      },
                      { "@type": "PropertyValue", "name": "secondaryNumerator", "value": 1 },
                      { "@type": "PropertyValue", "name": "secondaryDenominator", "value": 2 },
                      { "@type": "PropertyValue", "name": "secondaryUnit", "value": "tasse" },
                      { "@type": "PropertyValue", "name": "equivalenceFormat", "value": "paren" }
                    ]
                  }
                }
              ]
            }
          ]
        }
      ]
    }
  ],
  "comment": null,
  "nutrition": null
}
```
