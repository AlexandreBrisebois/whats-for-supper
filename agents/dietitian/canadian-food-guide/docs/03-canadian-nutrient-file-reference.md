# 03 — Canadian Nutrient File (CNF 2026) & Health Infobase API Reference

Technical reference synthesized from:
- [`references/canadian-nutrient-file-users-guide-2026.pdf`](references/canadian-nutrient-file-users-guide-2026.pdf) (14th Edition, May 2026, Cat. `H164-189/2-2026E-PDF`)
- [`cnf_fcen_all-files-data_2026/Canadian nutrient file_database structure and file content description 2026.pdf`](cnf_fcen_all-files-data_2026/Canadian%20nutrient%20file_database%20structure%20and%20file%20content%20description%202026.pdf) (Cat. `H164-189/1-2026E-PDF`)
- Direct inspection of the 9 relational CSV files in [`cnf_fcen_all-files-data_2026/`](cnf_fcen_all-files-data_2026/)
- Health Infobase CNF SQL API (`https://health-infobase.canada.ca/api/cnf/`)

---

## 1. CNF 2026 Overview & Provenance

- **14th Edition (May 2026):** **5,993 foods**, up to **173 nutrients**, **565,409** nutrient rows, and **29,868** measure weight conversion rows.
- **Measured composition counts (`Food_Name.csv`):** **1,019** SNAP-CAN analytical foods (`Food_Source_Code = 37`), **212** Traditional Indigenous foods (`Food_Source_Code = 28`), **1,384** foods with `Alternate_Description_EN`, and **2,259** foods with `Alternate_Description_FR`.
- **Bilingual (EN/FR):** Official descriptions, alternate colloquial/brand search keywords, units, and food groups in both English and French.

> **Bilingual EN/FR matching note:** WFS recipes carry an `inLanguage` field (`en` or `fr`). Match French recipe ingredients directly against `Food_Description_FR` and `Alternate_Description_FR` alongside the `_EN` columns so French household recipes resolve without lossy translation.
- **Generic foods per 100 g edible portion:** Reflects national Canadian averages (except unique branded items like certain cereals or chocolate bars).
- **Primary data sources:**
  1. **SNAP-CAN** (`Food_Source_Code = 37`) — Health Canada's *Sampling and Nutrient Analysis Program for Canada* (market-share-weighted lab analyses; 2026 updates cover cheese, chicken strips, cookies, crackers, flatbreads, frozen entrees, frozen pizza, infant snacks, and plant-based beverages).
  2. **USDA SR Legacy** (`Food_Source_Code = 0, 1, 3, 4, 6, 10, 11, 12`) — Adapted to the Canadian food supply and fortification regulations.
  3. **Other sources** — Traditional Indigenous foods (`28`), CNF recipe compilations (`35`), international databases, and Canadian industry/label declarations.

---

## 2. Breaking Changes from CNF 2015 → CNF 2026

| Area | CNF 2015 | CNF 2026 |
| ---- | -------- | -------- |
| **Measure weights** | Separate Yield, Refuse, and Conversion Factor files; required multiplying factor **× 100** | Merged into single `Measure_Weight_Conversion.csv` containing **direct gram weights** (no `× 100`!) |
| **Searchability** | Formal hierarchical description only | New `Alternate_Description_EN`/`FR` (e.g., `pop, soda, soft drink, ginger beer, Canada Dry`) + `Comment_EN`/`FR` |
| **Primary/foreign keys** | Legacy `FoodID`, `NutrientID`, `CountryCode` | Standardized `Food_Code`, `Nutrient_Code`, `USDA_NDB_Code`, `CNF_Food_Group_Code`, plus `Nutrient_Source_Code` and `*_Last_Updated_Date` on main files |
| **Added nutrients (27)** | — | Vitamin D3 (`326`), 25(OH)D3 (`329`), 25(OH)D2 (`330`), Vitamin K forms MK4 (`428`) & VITK1D (`429`), Inulin/Fructans (`1001`), plus 21 specific cis/trans 18:1, 18:2, 20:1, and 22:5n-6 fatty acid isomers |
| **Removed nutrients (4)** | Present | **Removed:** `209` Starch (`STAR`), `245` Oxalic Acid (`OXAL`), `902` Total omega-3 (`TOmega n-3`), `903` Total omega-6 (`TOmega n-6`) |

---

## 3. Relational Schema & Ground-Truth CSV Errata

```mermaid
erDiagram
    FOOD_NAME ||--o{ NUTRIENT_AMOUNT : "Food_Code"
    FOOD_NAME ||--o{ MEASURE_WEIGHT_CONVERSION : "Food_Code"
    FOOD_SOURCE ||--o{ FOOD_NAME : "Food_Source_Code"
    CNF_FOOD_GROUP ||--o{ FOOD_NAME : "CNF_Food_Group_Code"
    NUTRIENT_NAME ||--o{ NUTRIENT_AMOUNT : "Nutrient_Code"
    NUTRIENT_SOURCE ||--o{ NUTRIENT_AMOUNT : "Nutrient_Source_Code"
    MEASURE_TYPE ||--o{ MEASURE_WEIGHT_CONVERSION : "Measure_Type_Code"
    MEASURE_NAME ||--o{ MEASURE_WEIGHT_CONVERSION : "Measure_Code"
```

### Exact Local CSV Files & Row Counts (`cnf_fcen_all-files-data_2026/`)

| File | Rows | Key Columns |
| ---- | ---- | ----------- |
| `Food_Name.csv` | 5,993 | `Food_Code`, `Food_Description_EN`, `Food_Description_FR`, `Alternate_Description_EN`, `Alternate_Description_FR`, `Food_Source_Code`, `USDA_NDB_Code`, `CNF_Food_Group_Code`, `Comment_EN`, `Comment_FR`, `ScientificName`, `Food_Last_Updated_Date` |
| `Nutrient_Amount.csv` | 565,409 | `Food_Code`, `Nutrient_Code`, `Nutrient_Amount`, `STD_Error`, `Observations`, `Nutrient_Source_Code`, `Nutrient_Last_Updated_Date` |
| `Measure_Weight_Conversion.csv` | 29,868 | `Food_Code`, `Measure_Type_Code`, `Measure_Code`, `Measure_Weight_Conversion`, `Measure_Weight_Conversion_Last_Updated_Date` |
| `CNF_Food_Group.csv` | 23 | `CNF_Food_Group_Code`, `CNF_Food_Group_Description_EN`, `CNF_Food_Group_Description_FR` |
| `Food_Source.csv` | 16 | `Food_Source_Code`, `Food_Source_Description_EN`, `Food_Source_Description_FR` |
| `Nutrient_Name.csv` | 173 | `Nutrient_Code`, `Nutrient_Symbol`, `Nutrient_Unit`, `Nutrient_Name_EN`, `Nutrient_Name_FR`, `Tagname`, `Nutrient_Decimals` |
| `Nutrient_Source.csv` | 21 | `Nutrient_Source_Code`, `Nutrient_Source_Description_EN`, `Nutrient_Source_Description_FR` |
| `Measure_Name.csv` | 1,494 | `Measure_Code`, `Measure_Description_and_Unit_EN`, `Measure_Description_and_Unit_FR` |
| `Measure_Type.csv` | 3 | `Measure_Type_Code`, `Measure_Type_Description_EN`, `Measure_Type_Description_FR` |

### Bundled Official 2026 PDF Manuals (4 Files)

| File | Language / Notes |
| ---- | ---------------- |
| [`Canadian nutrient file_users guide 2026.pdf`](cnf_fcen_all-files-data_2026/Canadian%20nutrient%20file_users%20guide%202026.pdf) | EN Users' Guide (identical copy archived at `references/canadian-nutrient-file-users-guide-2026.pdf`) |
| [`Canadian nutrient file_database structure and file content description 2026.pdf`](cnf_fcen_all-files-data_2026/Canadian%20nutrient%20file_database%20structure%20and%20file%20content%20description%202026.pdf) | EN Database Structure & File Content Description (Cat. `H164-189/1-2026E-PDF`) |
| [`Fichier canadien sur les éléments nutritifs_guide de l'utilisateur 2026.pdf`](cnf_fcen_all-files-data_2026/Fichier%20canadien%20sur%20les%20e%CC%81le%CC%81ments%20nutritifs_guide%20de%20l%27utilisateur%202026.pdf) | FR Users' Guide (*Guide de l'utilisateur*) |
| [`Fichier canadien sur les éléments nutritifs_structure de la base de données et description du contenu des fichiers2026.pdf`](cnf_fcen_all-files-data_2026/Fichier%20canadien%20sur%20les%20e%CC%81le%CC%81ments%20nutritifs_structure%20de%20la%20base%20de%20donne%CC%81es%20et%20description%20du%20contenu%20des%20fichiers2026.pdf) | FR Database Structure & File Content Description |

> [!WARNING]
> **Verified CSV-vs-PDF Errata (Critical for ETL / SQL):**
> 1. `Food_Name.csv` header uses **`ScientificName`** (the PDF manual prints `Scientific_Name`).
> 2. `Measure_Name.csv` headers use **`Measure_Description_and_Unit_EN`** / **`_FR`** (the PDF manual prints `Measure_Description_&_Unit_EN`).
> 3. `CNF_Food_Group.csv` has **23** rows numbered **`1..22` and `25`** (`25 = Snacks`). Codes `23` and `24` do **not** exist.
> 4. All 9 CSV files start with a **UTF-8 BOM** (`\ufeff`) and use **CRLF** (`\r\n`) line endings. DuckDB's `read_csv_auto()` strips the BOM and handles CRLF automatically—no preprocessing required.

---

## 4. Lookup Codes

### `CNF_Food_Group.csv` (All 23 Groups)

| Code | Description (EN) | Code | Description (EN) |
| ---: | ---------------- | ---: | ---------------- |
| `1` | Dairy and Egg Products | `13` | Beef Products |
| `2` | Spices and Herbs | `14` | Beverages |
| `3` | Babyfoods | `15` | Finfish and Shellfish Products |
| `4` | Fats and Oils | `16` | Legumes and Legume Products |
| `5` | Poultry Products | `17` | Lamb, Veal and Game |
| `6` | Soups, Sauces and Gravies | `18` | Baked Products |
| `7` | Sausages and Luncheon meats | `19` | Sweets |
| `8` | Breakfast cereals | `20` | Cereals, Grains and Pasta |
| `9` | Fruits and fruit juices | `21` | Fast Foods |
| `10` | Pork Products | `22` | Mixed Dishes |
| `11` | Vegetables and Vegetable Products | `25` | Snacks |
| `12` | Nuts and Seeds | | |

### Key `Nutrient_Source_Code` Values (Data Quality)

| Code | Meaning | Type |
| ---: | ------- | ---- |
| `3`, `7` | Analyzed in Canadian gov / documented non-gov lab | Analytical (highest quality) |
| `0`, `1` | USDA unchanged / adjusted for Canadian regulations | Reference / Adapted |
| `4`, `2`, `16`, `17`, `50` | Calculated field / unit or Canadian data calculation | Calculated |
| `5`, `15`, `10` | Imputed from similar food or scientific literature | Imputed |
| `9` | From label declaration | Label |
| `12` | **Assumed as zero** (e.g., cholesterol in plant foods, fibre in sugar) | Explicit Zero |
| `14` | **Provisional** (sampling/method verification pending) | Provisional |
| `51` | Calculated using a recipe (with retention/moisture adjustments) | Recipe |

### `Measure_Type_Code` Values

| Code | Meaning | How to Use |
| ---: | ------- | ---------- |
| `3` | **Refuse** | Inedible portion (bones, peel, core) |
| `6` | **User-defined** | Household measures (`250 mL`, `1 medium apple`, `1 cup`) — use for portion scaling |
| `9` | **Yield** | Cooked edible weight from raw state (accounts for refuse + moisture loss/gain). *Do **not** apply Yield to raw nutrient rows to "cook by calculation"—it ignores nutrient retention.* |

---

## 5. Core Canada's Food Guide Nutrients in CNF 2026

| Code | Symbol | INFOODS Tagname | Unit | Name | Coverage (2026) |
| ---: | ------ | --------------- | ---- | ---- | --------------: |
| `208` | `KCAL` | `ENERC_KCAL` | `kilocalorie` | Energy (kcal; `1 kcal = 4.184 kJ`) | 100.00% |
| `203` | `PROT` | `PROCNT` | `Gram` | Protein | 100.00% |
| `204` | `FAT` | `FAT` | `Gram` | Fat (total lipids) | 100.00% |
| `205` | `CARB` | `CHOCDF` | `Gram` | Carbohydrate, total (by difference; **includes fibre**) | 100.00% |
| `291` | `TDF` | `FIBTG` | `Gram` | Fibre, total dietary | 96.35% |
| `269` | `TSUG` | `SUGAR` | `Gram` | Sugars, total (`Glucose+Fructose+Galactose+Sucrose+Lactose+Maltose`) | 83.91% |
| `307` | `NA` | `NA` | `Milligram` | Sodium | 99.28% |
| `606` | `TSAT` | `FASAT` | `Gram` | Fatty acids, saturated, total | 96.23% |
| `605` | `TRFA` | `FATRN` | `Gram` | Fatty acids, trans, total | 84.57% |
| `645` | `MUFA` | `FAMS` | `Gram` | Fatty acids, monounsaturated, total | 94.76% |
| `646` | `PUFA` | `FAPU` | `Gram` | Fatty acids, polyunsaturated, total | 94.73% |
| `301` | `CA` | `CA` | `Milligram` | Calcium | 99.35% |
| `303` | `FE` | `FE` | `Milligram` | Iron | 99.35% |
| `306` | `K` | `K` | `Milligram` | Potassium | 97.36% |
| `320` | `RAE` | `VITA_RAE` | `Microgram` | Vitamin A (Retinol Activity Equivalents) | 94.51% |
| `328` | `D3+D2-µg` | `VITD` | `Microgram` | Vitamin D (D2 + D3; **`1 µg = 40 IU`**) | 88.05% |
| `324` | `D3+D2-IU` | `VITD_IU` | `International Unit` | Vitamin D (IU) | 88.05% |
| `401` | `VITC` | `VITC` | `Milligram` | Vitamin C | 96.55% |
| `418` | `B12` | `VITB12` | `Microgram` | Vitamin B-12 | 93.34% |
| `431` | `FOAC` | `FOLAC` | `Microgram` | Folic acid (synthetic) | 97.20% |
| `432` | `FOLN` | `FOLFD` | `Microgram` | Naturally occurring folate | 91.87% |
| `435` | `DFE` | `FOLDFE` | `Microgram` | Dietary Folate Equivalents (`1.7 × folic acid + food folate`) | 91.84% |
| `601` | `CHOL` | `CHOLE` | `Milligram` | Cholesterol | 95.85% |
| `221` | `ALCO` | `ALC` | `Gram` | Alcohol | 96.28% |
| `255` | `H2O` | `WATER` | `Gram` | Moisture (water) | 100.00% |

---

## 6. Portion Scaling & Critical Analytical Caveats

### Portion Conversion Formula (CNF 2026)

$$N = \frac{V \times W}{100}$$

- `N` = nutrient amount in the target portion
- `V` = `Nutrient_Amount` (per 100 g edible portion)
- `W` = `Measure_Weight_Conversion` (actual weight in **grams**, no `× 100`)

### Caveats Every Agent Must Respect

1. **Missing row ≠ zero.** An absent `(Food_Code, Nutrient_Code)` row means data is **unavailable**, not zero (true zero estimates carry `Nutrient_Source_Code = 12`). Always report nutrient coverage when aggregating recipe ingredients.
2. **No `Free Sugars` column exists in CNF 2026.** Code `269` is **Total Sugars**, which combines intrinsic and free sugars. Heuristic for classifying CNF rows:
   - *Mostly intrinsic sugars (NOT free):* intact/cut fruits & vegetables (`CNF_Food_Group_Code` `9`/`11` excluding juices, nectars, sweetened/candied products) and plain unsweetened milk/yogurt/kefir (`1`).
   - *Predominantly free sugars:* sweets/syrups/honey (`19`), soft drinks & fruit juices (`14`, juice rows in `9`), sweetened cereals (`8`), baked goods (`18`).
3. **Carbohydrate-by-difference includes fibre:** `CARB = 100 − (Moisture + Protein + Total Lipid + Ash + Alcohol)`, so `TDF (291)` is *inside* `CARB (205)`. Separate analytical measurements mean `TSUG + TDF + starch` may not sum identically to `CARB`.
4. **Fatty acid sums ≠ total lipids:** `TSAT`, `MUFA`, `PUFA`, and `TRFA` express free fatty acids (not triglycerides), and total lipids may be gravimetric crude fat or GC triglyceride equivalents.
5. **Bioavailability & energy:** Values are analytical totals, not bioavailable amounts. Energy uses Atwater factors (`4 kcal/g` protein/carbs, `9 kcal/g` fat, `7 kcal/g` alcohol).
6. **Protein nitrogen conversion:** Adjusted Jones factors apply to soy (`5.71`), cocoa/chocolate (`4.74`), coffee (`5.3`), mushrooms (`4.38`), yeast/white flour (`5.7`), whole wheat flour (`5.83`); default is `6.25`.

---

## 7. Health Canada Table of Daily Values & FOP Cutoffs (Ages 4+)

| Nutrient | Daily Value (DV) | 5% DV (*"a little"*) | 15% DV (*"a lot"* / FOP General) | 30% DV (FOP Main Dish `>= 200 g`) |
| -------- | ---------------: | -------------------: | -------------------------------: | --------------------------------: |
| **Saturated + Trans fat** | **20 g** | 1 g | **3 g** | **6 g** |
| **Sugars** | **100 g** | 5 g | **15 g** | **30 g** |
| **Sodium** | **2,300 mg** | 115 mg | **345 mg** | **690 mg** |
| **Fibre** | **28 g** | 1.4 g | 4.2 g | 8.4 g |
| **Calcium** | **1,300 mg** | 65 mg | 195 mg | 390 mg |
| **Iron** | **18 mg** | 0.9 mg | 2.7 mg | 5.4 mg |
| **Potassium** | **3,400 mg** | 170 mg | 510 mg | 1,020 mg |
| **Vitamin D** | **20 µg (800 IU)** | 1 µg | 3 µg | 6 µg |

*(Small-package FOP exception: reference amount `<= 30 g` or `<= 30 mL` triggers the symbol at `10% DV`.)*

---

## 8. Querying CNF in Practice

### A. Local DuckDB Materialization & Queries (Preferred — Offline, Fast, Deterministic)

Run from `agents/dietitian/canadian-food-guide/`. For repeated recipe evaluation, materialize all 9 CSVs once into the `cnf` schema inside `dietitian.duckdb` instead of re-parsing the 21 MB `Nutrient_Amount.csv` on every query:

```sql
CREATE SCHEMA IF NOT EXISTS cnf;

CREATE OR REPLACE TABLE cnf.cnf_food_group AS
    SELECT * FROM read_csv_auto('docs/cnf_fcen_all-files-data_2026/CNF_Food_Group.csv');
CREATE OR REPLACE TABLE cnf.food_source AS
    SELECT * FROM read_csv_auto('docs/cnf_fcen_all-files-data_2026/Food_Source.csv');
CREATE OR REPLACE TABLE cnf.food_name AS
    SELECT * FROM read_csv_auto('docs/cnf_fcen_all-files-data_2026/Food_Name.csv');
CREATE OR REPLACE TABLE cnf.nutrient_name AS
    SELECT * FROM read_csv_auto('docs/cnf_fcen_all-files-data_2026/Nutrient_Name.csv');
CREATE OR REPLACE TABLE cnf.nutrient_source AS
    SELECT * FROM read_csv_auto('docs/cnf_fcen_all-files-data_2026/Nutrient_Source.csv');
CREATE OR REPLACE TABLE cnf.nutrient_amount AS
    SELECT * FROM read_csv_auto('docs/cnf_fcen_all-files-data_2026/Nutrient_Amount.csv')
    ORDER BY Food_Code, Nutrient_Code;
CREATE OR REPLACE TABLE cnf.measure_type AS
    SELECT * FROM read_csv_auto('docs/cnf_fcen_all-files-data_2026/Measure_Type.csv');
CREATE OR REPLACE TABLE cnf.measure_name AS
    SELECT * FROM read_csv_auto('docs/cnf_fcen_all-files-data_2026/Measure_Name.csv');
CREATE OR REPLACE TABLE cnf.measure_weight_conversion AS
    SELECT * FROM read_csv_auto('docs/cnf_fcen_all-files-data_2026/Measure_Weight_Conversion.csv')
    ORDER BY Food_Code, Measure_Type_Code, Measure_Code;
```

Sorting `cnf.nutrient_amount` and `cnf.measure_weight_conversion` during materialization lets DuckDB's zonemaps prune row groups on `Food_Code` lookups without secondary indexes.

**DuckDB Notes & Gotchas (verified on DuckDB 2.0.1):**

- **Inferred types (`read_csv_auto`):** `Food_Code`, `Nutrient_Code`, `Measure_Code`, and `Nutrient_Decimals` → `BIGINT`; `Nutrient_Amount`, `STD_Error`, and `Measure_Weight_Conversion` → `DOUBLE`; `*_Last_Updated_Date` → `DATE`; `USDA_NDB_Code` → `VARCHAR` (preserves leading zeros); `Observations` → `DOUBLE` (not `BIGINT`).
- **`round()` precision cast:** `CAST(nn.Nutrient_Decimals AS INTEGER)` is required because `read_csv_auto` infers `Nutrient_Decimals` as `BIGINT`, whereas DuckDB's `round(DOUBLE, INTEGER)` expects a 32-bit `INTEGER`.
- **Missing row ≠ zero in aggregations:** DuckDB `SUM()` skips `NULL`s; avoid `COALESCE(na.Nutrient_Amount, 0)` when aggregating recipe ingredients—use `LEFT JOIN` and report coverage via `COUNT(na.Nutrient_Amount)` vs. total ingredients so unavailable nutrients are not silently treated as `0`.
- **Concurrency & container packaging:** DuckDB permits one read-write connection per `.duckdb` file (fine while `dietitian.duckdb` is owned solely by this agent; for multi-process read sharing, materialize `cnf.*` into a separate file and `ATTACH 'cnf.duckdb' (READ_ONLY)`). Note that `Dockerfile` does not currently bundle `docs/cnf_fcen_all-files-data_2026/`, so container deployments must copy/mount the CSVs or ship a pre-built DuckDB/Parquet snapshot.

Query examples against the materialized `cnf.*` tables (for one-off queries, swap `cnf.<table>` for `read_csv_auto('docs/cnf_fcen_all-files-data_2026/<File>.csv')`):

```sql
-- 1. Bilingual EN/FR search (case- and accent-insensitive) across formal & alternate descriptions
SELECT
    f.Food_Code,
    g.CNF_Food_Group_Description_EN,
    f.Food_Description_EN,
    f.Alternate_Description_EN,
    f.Food_Description_FR
FROM cnf.food_name f
JOIN cnf.cnf_food_group g
  ON f.CNF_Food_Group_Code = g.CNF_Food_Group_Code
WHERE strip_accents(f.Food_Description_EN) ILIKE strip_accents('%lentil%')
   OR strip_accents(coalesce(f.Alternate_Description_EN, '')) ILIKE strip_accents('%lentil%')
   OR strip_accents(f.Food_Description_FR) ILIKE strip_accents('%lentille%')
   OR strip_accents(coalesce(f.Alternate_Description_FR, '')) ILIKE strip_accents('%lentille%')
LIMIT 10;

-- 2. Long-format core CFG nutrients per user-defined household portion (N = V * W / 100)
WITH food_measures AS (
    SELECT
        m.Food_Code,
        mn.Measure_Description_and_Unit_EN AS measure_label,
        m.Measure_Weight_Conversion AS weight_g
    FROM cnf.measure_weight_conversion m
    JOIN cnf.measure_name mn
      ON m.Measure_Code = mn.Measure_Code
    WHERE m.Measure_Type_Code = 6
      AND m.Food_Code = 3392
    LIMIT 1
)
SELECT
    f.Food_Code,
    f.Food_Description_EN,
    fm.measure_label,
    fm.weight_g,
    nn.Nutrient_Code,
    nn.Nutrient_Symbol,
    round(na.Nutrient_Amount * fm.weight_g / 100.0, CAST(nn.Nutrient_Decimals AS INTEGER)) AS amount_per_portion,
    nn.Nutrient_Unit
FROM food_measures fm
JOIN cnf.food_name f
  ON fm.Food_Code = f.Food_Code
JOIN cnf.nutrient_amount na
  ON fm.Food_Code = na.Food_Code
JOIN cnf.nutrient_name nn
  ON na.Nutrient_Code = nn.Nutrient_Code
WHERE nn.Nutrient_Code IN (208, 203, 204, 205, 291, 269, 307, 606, 605, 645, 646, 301, 303, 306)
ORDER BY nn.Nutrient_Code;

-- 3. Optional wide PIVOT: one row per food/portion with core CFG nutrients as columns
WITH portion_nutrients AS (
    SELECT
        f.Food_Code,
        f.Food_Description_EN,
        mn.Measure_Description_and_Unit_EN AS measure_label,
        m.Measure_Weight_Conversion AS weight_g,
        nn.Nutrient_Symbol,
        round(na.Nutrient_Amount * m.Measure_Weight_Conversion / 100.0, CAST(nn.Nutrient_Decimals AS INTEGER)) AS amount_per_portion
    FROM (
        SELECT Food_Code, Measure_Code, Measure_Weight_Conversion
        FROM cnf.measure_weight_conversion
        WHERE Measure_Type_Code = 6 AND Food_Code = 3392
        LIMIT 1
    ) m
    JOIN cnf.measure_name mn ON m.Measure_Code = mn.Measure_Code
    JOIN cnf.food_name f ON m.Food_Code = f.Food_Code
    JOIN cnf.nutrient_amount na ON m.Food_Code = na.Food_Code
    JOIN cnf.nutrient_name nn ON na.Nutrient_Code = nn.Nutrient_Code
    WHERE nn.Nutrient_Code IN (208, 203, 204, 205, 291, 269, 307)
)
PIVOT portion_nutrients
ON Nutrient_Symbol IN ('KCAL', 'PROT', 'FAT', 'CARB', 'TDF', 'TSUG', 'NA')
USING first(amount_per_portion);
```

### B. Remote Health Infobase SQL API (Discovery & Spot-Checks)

- **List tables:** `GET https://health-infobase.canada.ca/api/cnf/`
- **Run SQL:** `GET https://health-infobase.canada.ca/api/cnf/query?q=<URL-encoded SELECT>`

Always include `LIMIT` when exploring large tables (`nutrient_amount`, `measure_weight_conversion`).

```bash
curl --get 'https://health-infobase.canada.ca/api/cnf/query' \
  --data-urlencode 'q=SELECT f.Food_Code, f.Food_Description_EN, nn.Nutrient_Symbol, a.Nutrient_Amount, nn.Nutrient_Unit FROM nutrient_amount AS a JOIN food_name AS f ON a.Food_Code = f.Food_Code JOIN nutrient_name AS nn ON a.Nutrient_Code = nn.Nutrient_Code WHERE f.Food_Description_EN LIKE '\''%lentil%'\'' AND a.Nutrient_Code IN (203, 291, 307) LIMIT 15'
```

```python
import httpx

sql = (
    "SELECT Food_Code, Food_Description_EN, CNF_Food_Group_Code "
    "FROM food_name WHERE Food_Description_EN LIKE '%salmon%' LIMIT 10"
)
resp = httpx.get(
    "https://health-infobase.canada.ca/api/cnf/query",
    params={"q": sql},
    timeout=15.0,
)
resp.raise_for_status()
rows = resp.json()
```

*Prefer loading the local CNF 2026 CSVs into DuckDB for batch recipe evaluation (zero network latency, deterministic snapshots, no rate limits).*

---

## 9. Copyright, Attribution & Limitations

Per the *Copyright Guidelines for the Canadian Nutrient File* (2026 Users' Guide, p. 45):
- Commercial and non-commercial use is permitted without further permission, provided:
  - You **cite the source**: `Canadian Nutrient File, Health Canada, 2026`.
  - You **do not modify the underlying per-100 g nutrient values** (scaling to serving sizes is explicitly permitted).
  - The data is provided **"as is"** without warranty, must **not** be represented as an official Health Canada product/endorsement, and is a **reference tool only—not medical advice**.
- **Not appropriate for nutrition labelling:** Generic CNF averages combine multiple brands/varieties and cannot replace product-specific lab analysis or formulation calculations for regulatory food labels.
