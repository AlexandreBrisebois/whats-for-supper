# Household Agents (`agents/`)

Standalone autonomous household agents live under `agents/<family>/<agent>/`. Each leaf directory owns its own runtime, dependencies, container build, and private storage. There is no required shared language, library, or database across agents.

## Directory layout

```text
agents/
├── README.md
├── dietitian/
│   ├── canadian-food-guide/     # Python + Strands Agents SDK + private DuckDB
│   └── <other-guide>/           # Optional sibling dietitian (e.g., mediterranean)
└── grocery-specials/
    └── <source>/                # Optional peer family matching flyer specials
```

## Shared `/mcp` Agent BFF contract

All household agents communicate with What's For Supper exclusively over Streamable HTTP against the `/mcp` Agent BFF (`WFS_MCP_URL`, typically `http://api:9001/mcp` on the `wfs-internal` Docker network). Agents do not call non-MCP REST endpoints and do not connect directly to WFS PostgreSQL.

Every `/mcp` request carries:

- `X-Hearth-Secret`: shared household secret supplied via `HEARTH_SECRET`.
- `X-Agent-Id`: flat per-agent identity using `<family>.<agent>` naming (e.g., `dietitian.canadian-food-guide`, `grocery-specials.metro`), matching `^[A-Za-z0-9._-]+$`, max 64 characters, with no `/`.

## Cookbook sync pattern

For agents that mirror household recipes locally, prefer deterministic two-step sync outside LLM context:

1. Call `list_recipe_manifest(updatedSince?)` over MCP JSON-RPC to discover changed recipe IDs.
2. Batch-fetch canonical Schema.org v3 `recipe.json` documents with `get_recipes(recipeIds)` and store them in the agent's private database alongside any relevant `get_meal_plans` or `get_historical_interest` reads.

## Multi-agent `boost` / `show` / `hide` overlay composition

Agents shape Discovery suggestions through TTL-bounded `/mcp` overlay tools (`set_suggestions`, `list_my_suggestions`, `remove_suggestions`). Each agent manages only its own `X-Agent-Id` entries; `/mcp` composes overlays across peers (`boost` > `show` > `hide`) and breaks ties when multiple agents `boost` the same recipe.

## Private storage and networking

- Mount a dedicated volume per leaf agent (never share database files between siblings or peer families).
- Attach opt-in agent containers only to `wfs-internal` under `profiles: [agents]` in [`docker/compose/agents.yml`](../docker/compose/agents.yml).
- Keep all agent-specific rules, exclusions, and analytical state private to the agent directory and its own store.
