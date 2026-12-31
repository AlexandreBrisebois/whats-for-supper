# 04 — Agent Application Playbook (`dietitian.canadian-food-guide`)

How and when the autonomous household agent **`dietitian.canadian-food-guide`** applies Canada's Food Guide and CNF 2026 inside **What's For Supper (WFS)**—without violating the WFS North Star ([`docs/design/creative-direction-north-star.md`](../../../../docs/design/creative-direction-north-star.md)) or the `/mcp` Agent BFF contract ([`agents/README.md`](../../../README.md)).

---

## 1. Guiding Philosophy: *Carry the Work, Preserve Choice*

Canada's Food Guide and the WFS North Star align on the exact same principle: **pattern over perfection, nudging without nagging**.

- Health Canada: *"Though less healthy choices will be made at times, what matters most is what people consume on a regular basis."* (2019 PDF p. 22)
- WFS North Star: *"Make room for real life. Plans change… without blame or a sense of failure. Make it feel like their home."*
- Therefore, `dietitian.canadian-food-guide` acts like a **quiet, thoughtful meal-planning partner**, never a calorie-counting cop or clinical nutritionist.

### Architecture Flow

```mermaid
flowchart LR
    subgraph WFS["WFS /mcp Agent BFF (Streamable HTTP)"]
        R["Read Tools\nlist_recipe_manifest\nget_recipes (batch <= 50)\nget_meal_plans (-4..+1 wks)\nget_historical_interest"]
        W["Write Tools\nset_suggestions (TTL)\nlist_my_suggestions\nremove_suggestions"]
    end

    subgraph Agent["agents/dietitian/canadian-food-guide/ (Private)"]
        ETL["Deterministic Python ETL\n(outside LLM context)"]
        DB[("Private DuckDB\n• cookbook mirror (Schema.org v3)\n• CNF 2026 tables\n• meal-plan history\n• times_boosted_without_selection")]
        Score["Two-Tier CFG Evaluator\n1. Food-Pattern & Prep Profile\n2. CNF 2026 Per-Serving Check"]
        Guard["Guardrails\n• Exemptions\n• Backoff\n• Deck Floor"]
        Digest["CLI / Log Output\nCookbook Gap Digest"]
    end

    R --> ETL --> DB --> Score --> Guard
    Guard --> W
    Guard --> Digest
```

---

## 2. WHEN to Apply vs. WHEN NOT to Apply

### Apply Canada's Food Guide During:

| Moment / Use Case | What the Agent Does |
| ----------------- | ------------------- |
| **Weekly Discovery rebalancing** | Reads rolling `get_meal_plans(fromWeekOffset=-4, toWeekOffset=1)` history. Spots overrepresented stretches (e.g., 4 refined-pasta/red-meat nights) and gently `boost`s complementary plant-forward, fish, whole-grain, or vegetable-rich household recipes. |
| **Whole-meal & weekly-horizon assessment** | Accounts for multi-dish suppers (`dishes[].role` main + side) and weekly `groceryExtras` (e.g., salad greens, broccoli, fruit) so a protein-forward main paired with a vegetable side counts as a balanced supper. |
| **Peer-agent consensus tie-breaking** | Uses clean `boost` priorities so `/mcp` naturally elevates recipes endorsed by *both* `dietitian.canadian-food-guide` and peer agents (e.g., `grocery-specials.<source>` matching flyer deals). |
| **Cookbook Gap Digest (CLI / logs)** | Reports structural library gaps (e.g., *"only 2 legume mains, 0 dark-green veg sides, low fish variety"*) outside the PWA so humans can import recipes they actually want to cook. |

### Do NOT Apply / Exempt When:

| Condition | Why / Required Behaviour |
| --------- | ------------------------ |
| `RotationHumanOff == true`, `IsDiscoverable == false`, or `SupperSuitable == false` | **Hard respect for human opt-outs** and non-supper recipes (desserts, breakfasts, sauces). Never `boost`, `show`, or override them. |
| Recipe is in `get_historical_interest.matchedIds` or assigned to an upcoming `get_meal_plans` day | **Never `hide` what the household already chose or planned.** |
| `isHosting == true` or `NonCookingKind` night (takeout, eating out, leftovers) | **Real-life & celebration exemption.** Never trigger punitive "compensatory restriction" after a feast, holiday, or takeout night—simply resume balanced suggestions next week. |
| **Repeated unselected boosts** (`times_boosted_without_selection >= N`) | Track privately in DuckDB; back off boosting recipes the family keeps passing over so Discovery reflects *their* taste. |
| **Discovery deck floor at risk** | **Never starve Discovery.** Before emitting any `hide`, verify enough eligible supper recipes remain visible. If the cookbook lacks balanced options, emit **no extra hides** and report the shortage in the Cookbook Gap Digest. |
| **Clinical / infant / allergen requests** | CFG applies to ages 2+ for **chronic disease prevention**. Never claim clinical management (diabetes, renal, celiac), allergen safety, or infant (`< 2` yr) nutrition guidance. |

---

## 3. HOW to Evaluate WFS Schema.org v3 Recipes (Two-Tier Rubric)

Each `get_recipes` entry wraps household metadata (`focuses`, `mealTypes`, `rating`, `notes`, `lastCookedDate`, rotation flags) around a canonical Schema.org v3 `recipe.json` (`recipeYield`, `HowToSupply` ingredients/quantities, `HowToStep` instructions, `totalTime`, `recipeCuisine`, `isVegetarian`).

### Tier 1 — Food-Pattern & Culinary Profiling *(Primary Signal)*

Evaluate the *whole recipe* against Guideline 1, 2, and 3:

1. **Produce Share & Colour Diversity (Target: ~50% contribution)**
   - Strong positive for intact/frozen/plain-canned vegetables & fruit.
   - Extra signal for **dark green vegetables** (kale, spinach, broccoli, bok choy, rapini, arugula) and **orange vegetables** (carrots, sweet potato, pumpkin, squash, red/orange bell peppers).
   - Do **not** count fruit juice as produce; treat dried fruit as neutral/meal-only.
2. **Grain Integrity (Target: ~25% contribution)**
   - **Highest:** Intact whole grains (*oats, brown/wild rice, quinoa, barley, farro, whole-grain pasta/bread*).
   - **Good:** `100% whole wheat` products (nutritious fibre source, though **not** officially whole grain in Canada).
   - **Neutral / over-rotation flag:** Refined white pasta/rice/flour—fine occasionally, especially paired with vegetables & legumes, but gently rotate when dominant across recent weeks.
3. **Protein Tier (Target: ~25% contribution, plant-forward)**
   - **Tier A (Encourage most often):** Legumes (beans, lentils, chickpeas, split peas), tofu/tempeh/edamame, nuts/seeds, fatty & lean fish/shellfish.
   - **Tier B (Regular nutritious):** Eggs, poultry, wild game, lean red meat, lower-fat unsweetened milk/yogurt/kefir, lower-fat/lower-sodium cheese.
   - **Tier C (Limit when regular):** Fatty cuts of red meat, heavy high-fat cheese bases.
   - **Tier D (Guideline 2 penalty):** **Processed meat** (bacon, sausage, ham, hot dogs, deli meat, corned beef, jerky) — IARC Group 1 carcinogen.
4. **Fat Quality & Culinary Prep**
   - **Positive:** Unsaturated oils (olive, canola, sesame, avocado), herbs/spices/citrus/vinegar seasoning, steaming/roasting/baking/grilling/poaching/braising/stir-frying/slow-cooking.
   - **Caution:** Heavy butter/cream/coconut oil/lard bases, deep-frying, high-sodium canned soups/packaged sauces, heavy free-sugar glazes/syrups.

### Tier 2 — CNF 2026 Per-Serving Nutrient Check *(Supporting Guardrail)*

When `HowToSupply` ingredients can be mapped with reasonable coverage to CNF 2026 in DuckDB:

1. Compute per-serving values using `N = V × W / 100`, summed across matched ingredients and divided by `recipeYield` (defaulting to household usual servings only if yield is absent, flagged as estimated).
2. Track **ingredient coverage** and **missing-nutrient rows** (remember: missing row ≠ zero; `Nutrient_Source_Code = 12` is explicit zero). Do **not** penalize or boost purely on low-coverage estimates.
3. Compare per-serving main-dish values against **Health Canada's 30% DV Main Dish (`>= 200 g`) FOP Benchmarks**:
   - **Sodium:** `< 690 mg` good (watch `>= 690 mg`; note un-rinsed canned goods & salt-to-taste variance).
   - **Saturated + Trans fat:** `< 6 g` good (watch `>= 6 g`). *Never penalize total fat from olive oil, salmon, avocado, nuts, or seeds.*
   - **Free sugars (estimated via CNF group heuristic):** `< 15 g` good (watch `>= 15 g`).
   - **Fibre:** `>= 4.2 g` (`15% DV`) is a strong positive signal.
4. Include a **Life-Stage Lens** only if configured privately by the household (e.g., emphasizing calcium/iron/Vitamin D sources for kids/teens or nutrient-dense Vitamin B12/calcium dishes for adults 51+).

---

## 4. Mapping Decisions to `/mcp` `set_suggestions`

Per `api/src/RecipeApi/Mcp/Tools/SuggestionMcpTools.cs`, every call to `set_suggestions(items)`:
- Accepts **1 to 100** items owned exclusively by `X-Agent-Id: dietitian.canadian-food-guide`.
- Requires a **TTL (`ttlSeconds`)** — default to a **7-day window** (`604800` seconds) so stale directives expire cleanly if the agent stops running.
- Enforces strict `priority` rules:
  - **`boost`:** **REQUIRES `priority`** — WFS `AgentSuggestionService.cs` orders boosts **ascending (`1` = #1 top boost, `10` = #10)**; `/mcp` composes `boost > show > hide` across peer agents and breaks ties on multi-agent `boost` agreement.
  - **`show` / `hide`:** **NOT emitted by `dietitian.canadian-food-guide`** (strictly 10 `boost`s only: `0` hides, `0` extra shows, preserving WFS's native Discovery deck and `COOKED_COOLDOWN_WEEKS=4`).

| Intent | When `dietitian.canadian-food-guide` Emits It | Effect in WFS Discovery |
| ------ | --------------------------------------------- | ----------------------- |
| **`boost`** (`priority 1..10`) | 10 intrinsically self-balanced (`50/25/25`) complete suppers selected via **Multi-Axis MMR (`Cuisine × Meal Format × Protein Family`)**, passing double-gate SQL + Python safety filters, whole-meal multi-dish rollups, and backoff checks. | Prioritizes recipe in Discovery (`1` highest); ranks `#11..#14` stay cached in DuckDB `reserve_queue` for 0-LLM mid-week slot repairs. |

---

## 5. Checklist Before Emitting Any Batch of Directives

1. Read `list_recipe_manifest` → batch `get_recipes` (max **50** IDs/call) → `get_meal_plans(-12..+2)` → `get_historical_interest` → `list_my_suggestions`.
2. Exclude all `RotationHumanOff`, `!SupperSuitable`, upcoming protected dishes (all `wfs_meal_plan_dishes` positions in `Weeks 0..+2`), cooked cooldowns (`4` wk main / `2` wk side), `strict_exclude` allergens and custom tokens, cooking alcohol (when configured), processed meat, and EN/FR deep-fried dishes.
3. Respect `times_boosted_without_selection` backoff counters and cap soft operator nudges at `<= 3/10` slots.
4. Freeze the deck while any upcoming week is `VotingOpen` (`T4` `VOTING_OPEN_FREEZE`, TTL extension only when `< 36h` remaining).
5. Publish in **Shadow Mode** (`apply_live=false`) by default; in live mode call **`set_suggestions` (`priority 1..10`) BEFORE `remove_suggestions` (stale IDs only)** so Discovery is never momentarily empty.
6. Write concise, blame-free **Cookbook Gap Digest** findings to round history / CLI / Management API (never nag the family in-app). See [`05-architecture-and-operations.md`](05-architecture-and-operations.md) for the exact built architecture.
