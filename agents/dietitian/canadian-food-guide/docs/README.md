# Canadian Food Guide & CNF 2026 Reference (`dietitian.canadian-food-guide`)

Authoritative, dual-audience documentation for **humans** (household members, engineers, reviewers) and **AI agents** (coding assistants and the runtime `dietitian.canadian-food-guide` Strands agent) explaining Health Canada's **Canada's Food Guide (2019+)**, the **Canadian Nutrient File (CNF 2026)**, and exactly **how and when** to apply them inside What's For Supper (WFS).

> **Quick boundary note:** All guidance here is owned privately by `agents/dietitian/canadian-food-guide/`. It shapes weekly Discovery suggestions via `/mcp` (`boost` / `show` / `hide`) and CLI/log **Cookbook Gap Digests**—it is **not** medical advice, clinical nutrition therapy, or food-labelling compliance software, and it never lives in WFS PostgreSQL or PWA nag UI.

---

## Core Mental Model: 2019+ Canada's Food Guide vs. Legacy 2007 Myths

Many LLM priors and informal summaries still leak the retired **2007** Food Guide. Use the current **2019+** model:

| Retired 2007 Concept (Do NOT Use) | Current 2019+ Canada's Food Guide (Use This) |
| --------------------------------- | -------------------------------------------- |
| 4 rigid food groups (Milk & Alternatives separate from Meat & Alternatives) | **3 visual Plate pillars**: Vegetables & Fruit (**50%**), Whole Grain Foods (**25%**), Protein Foods (**25%**, merging legumes/nuts/soy, fish/meat/eggs, and lower-fat dairy) |
| Prescribed daily serving counts & gram quotas for consumers | **Habitual patterns of eating** guided by visual proportions and regular variety; no consumer serving-count math |
| "Low-fat" / reducing total fat | **Fat quality over total fat**: replace mostly saturated fat with mostly unsaturated fat |
| 100% fruit juice counted as a fruit serving | **100% fruit juice is classified as a sugary drink (free sugars)**; **water** is the beverage of choice |
| *What* you eat only | **How, where, when, and with whom you eat**: mindfulness, cooking more often, food labels, enjoying food, cultural traditions, eating together |
| "100% whole wheat" assumed identical to whole grain | **Canadian regulatory nuance**: 100% whole wheat flour is **not** classified as a whole grain in Canada (germ is largely removed in milling), though it remains a nutritious fibre choice |

---

## Progressive Loading Table (For Agents)

Load only the document relevant to the current task:

| Document | Load When | Primary Contents |
| -------- | --------- | ---------------- |
| [`01-dietary-guidelines-and-plate-model.md`](01-dietary-guidelines-and-plate-model.md) | Designing dietary rubrics, evaluating ingredients/beverages, classifying sugars/fats/processed meat, or writing prompts | Guidelines 1–3, 50/25/25 Plate, fat replacement, free/added/total sugars, quantitative limits (`<2,300 mg` sodium, `<10%` free sugars, `<10%` sat fat), Indigenous traditional foods, alcohol, sugar substitutes |
| [`02-meal-planning-kitchen-and-life-stages.md`](02-meal-planning-kitchen-and-life-stages.md) | Evaluating cooking methods, suggesting recipe swaps, checking life-stage nuances, or aligning with meal-planning habits | 4-step meal planning framework, recipe adjustment matrix, cooking-method taxonomy, `% DV` & FOP symbol rules, life-stage matrix (ages 2+ through 51+ & pregnancy), Food Guide-Friendly 3 action areas |
| [`03-canadian-nutrient-file-reference.md`](03-canadian-nutrient-file-reference.md) | Writing DuckDB ETL/SQL, calling the Health Infobase CNF API, converting household measures, or auditing nutrient coverage | CNF 2026 schema (9 CSVs, 5,993 foods, 173 nutrients), 2015→2026 breaking changes, CSV errata, core `Nutrient_Code` table, `N = V * W / 100` formula, Health Canada Daily Values, DuckDB & HTTP API snippets |
| [`04-agent-application-playbook.md`](04-agent-application-playbook.md) | Implementing or reviewing `dietitian.canadian-food-guide` curation logic, `/mcp` reads/writes, guardrails, or Cookbook Gap Digests | When to apply vs. exempt, two-tier recipe scoring rubric, whole-meal & weekly-horizon logic, backoff memory, minimum deck floor, `/mcp` `set_suggestions` (`boost`/`show`/`hide`) contract |

---

## Local Reference Assets

All offline source material lives inside this `docs/` directory:

| Asset | Details |
| ----- | ------- |
| [`references/canadas-dietary-guidelines-2019.pdf`](references/canadas-dietary-guidelines-2019.pdf) | *Canada's Dietary Guidelines for Health Professionals and Policy Makers* (Health Canada, Jan 2019, Cat. `H164-231/2019E-PDF`, ISBN `978-0-660-25310-7`, 62 pages) |
| [`references/canadian-nutrient-file-users-guide-2026.pdf`](references/canadian-nutrient-file-users-guide-2026.pdf) | *Canadian Nutrient File: Users' Guide 2026* (Health Canada, May 2026, Cat. `H164-189/2-2026E-PDF`, ISBN `978-0-660-99741-4`, 45 pages) |
| [`cnf_fcen_all-files-data_2026/`](cnf_fcen_all-files-data_2026/) | Complete CNF 2026 relational dataset (13 files: 9 CSV tables + 4 official EN/FR PDFs):<br>• [`Canadian nutrient file_users guide 2026.pdf`](cnf_fcen_all-files-data_2026/Canadian%20nutrient%20file_users%20guide%202026.pdf) *(EN Users' Guide, identical to `references/canadian-nutrient-file-users-guide-2026.pdf`)*<br>• [`Canadian nutrient file_database structure and file content description 2026.pdf`](cnf_fcen_all-files-data_2026/Canadian%20nutrient%20file_database%20structure%20and%20file%20content%20description%202026.pdf) *(EN DB Structure, Cat. `H164-189/1-2026E-PDF`)*<br>• [`Fichier canadien sur les éléments nutritifs_guide de l'utilisateur 2026.pdf`](cnf_fcen_all-files-data_2026/Fichier%20canadien%20sur%20les%20e%CC%81le%CC%81ments%20nutritifs_guide%20de%20l%27utilisateur%202026.pdf) *(FR Users' Guide)*<br>• [`Fichier canadien sur les éléments nutritifs_structure de la base de données et description du contenu des fichiers2026.pdf`](cnf_fcen_all-files-data_2026/Fichier%20canadien%20sur%20les%20e%CC%81le%CC%81ments%20nutritifs_structure%20de%20la%20base%20de%20donne%CC%81es%20et%20description%20du%20contenu%20des%20fichiers2026.pdf) *(FR DB Structure)* |

---

## Official Online Source Directory

### Primary Resources Provided for This Reference

- [Canada's Food Guide (Home)](https://www.canada.ca/en/health-canada/services/food-guide.html) — Central portal for consumers, educators, and professionals.
- [Food Guide Snapshot](https://www.canada.ca/en/health-canada/services/food-guide/explore/snapshot.html) — Visual summary of the 50/25/25 plate and core healthy eating habits.
- [Healthy Eating Recommendations](https://www.canada.ca/en/health-canada/services/food-guide/explore/healthy-eating-recommendations.html) — Plain-language translation of Canada's Dietary Guidelines (Appendix A).
- [Canada's Dietary Guidelines](https://www.canada.ca/en/health-canada/services/food-guide/explore/dietary-guidelines.html) — Web version of the 2019 technical report for health professionals and policy makers.
- [Canada's Food Guide Kitchen](https://www.canada.ca/en/health-canada/services/food-guide/eating-support/kitchen.html) — Recipes, videos, and practical food-skills hub.
- [Meal Planning & Grocery Shopping](https://www.canada.ca/en/health-canada/services/food-guide/eating-support/meal-planning-grocery-shopping.html) — Budgeting, flyers, unit pricing, and healthy pantry staples.
- [Healthy Eating at Different Life Stages](https://www.canada.ca/en/health-canada/services/food-guide/eating-support/life-stages.html) — Tailored guidance for children, teens, adults, pregnancy/breastfeeding, and older adults.
- [Healthy Eating Anywhere](https://www.canada.ca/en/health-canada/services/food-guide/eating-support/healthy-eating-anywhere.html) — Eating well at home, work, school, on the go, and when dining out.
- [Cooking Skills](https://www.canada.ca/en/health-canada/services/food-guide/eating-support/kitchen/cooking-skills.html) — Adjusting recipes, healthier cooking methods, herbs/spices, and food safety.
- [Meal Planning from Start to Finish in 4 Steps](https://www.canada.ca/en/health-canada/services/food-guide/eating-support/kitchen/cooking-skills/meal-planning-start-finish-4-steps.html) — Decide what to eat → Make grocery list → Go shopping → Start cooking.
- [Food Guide-Friendly Initiative](https://www.canada.ca/en/health-canada/services/food-guide/educators-professionals/friendly.html) — 3 action areas for supportive institutional, workplace, recreation, and school food environments.
- [Resources & Downloads](https://www.canada.ca/en/health-canada/services/canada-food-guide/resources/resources-download.html) — Downloadable Snapshot PDFs (including multilingual & Indigenous translations), fact sheets, and posters.
- [Canadian Nutrient File (CNF) Portal](https://health-infobase.canada.ca/nutrition/canadian-nutrient-file/) — Interactive explorer, documentation, and open data downloads.
- [CNF SQL Query API](https://health-infobase.canada.ca/api/cnf/query?q=SELECT+*+FROM+food_name+LIMIT+10) — Live SQL-over-HTTP JSON endpoint (table discovery at [https://health-infobase.canada.ca/api/cnf/](https://health-infobase.canada.ca/api/cnf/)).

### Companion Health Canada References Discovered

- **Applying Canada's Dietary Guidelines** (health professionals) — Daily dark green vegetables, regular orange vegetables, unsaturated fat, calcium, vitamin D, iron, folic acid (`400 mcg`), vitamin B12 (50+), and supplement guidance.
- **Front-of-Package (FOP) Nutrition Symbol** — Mandatory "High in" magnifying-glass symbol thresholds (`10%`, `15%`, and `30% DV`) for saturated fat, sugars, and sodium.
- **Table of Daily Values** — Reference DVs for ages 4+ used on Canadian Nutrition Facts tables.
- **Toolkit for Educators** — Age-specific (4–11) food-skills activities, cultural safety, and feeding roles.
- **Nutrition for Healthy Term Infants** — Authoritative guidance for infants under age 2 (out of scope for CFG).
- **Canada's Low-Risk Alcohol Drinking Guidelines** — Referenced in Section 2 of the 2019 Guidelines (limits, not targets).

---

## Related Repository Documents

- [`04-agent-application-playbook.md`](04-agent-application-playbook.md) — Guiding philosophy, strictly-10-boosts policy (`priority 1..10`, ascending), and self-balanced MMR variety strategy.
- [`05-architecture-and-operations.md`](05-architecture-and-operations.md) — Implemented architecture, 17-table DuckDB schema, `T4` gatekeeper, contract-first Management API (`openapi.yaml`), Strands Box vs. Synology multi-arch deployment, and `strands-agents-evals` frozen snapshots.
- [`agents/README.md`](../../../README.md) — Shared `/mcp` Agent BFF contract, flat `X-Agent-Id` naming, overlay composition, and private per-agent storage.
- [`config/family-profile.example.toml`](../config/family-profile.example.toml) — Deployment-time family profile template (copy to a private host path outside git and validate with `dietitian-cfg validate-profile --path <file>`).
- [`config/family-profile.reference.toml`](../config/family-profile.reference.toml) — Fictional multi-generational reference fixture exercising CFG life stages, allergies/intolerances, and medical focuses for testing and demos.
- [`docs/design/creative-direction-north-star.md`](../../../../docs/design/creative-direction-north-star.md) — WFS product North Star (*Carry the work, preserve choice*).
