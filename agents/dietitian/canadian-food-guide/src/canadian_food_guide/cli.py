from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path

from canadian_food_guide.agent import build_dietitian_agent
from canadian_food_guide.cli_parser import build_parser
from canadian_food_guide.config import ConfigError, DietitianConfig
from canadian_food_guide.db.cnf_loader import init_cnf
from canadian_food_guide.family_profile import FamilyProfileError, load_family_profile
from canadian_food_guide.mcp_client import McpProbeError, build_wfs_mcp_client, probe_mcp_tools
from canadian_food_guide.store import DietitianStore


def _cmd_validate_profile(profile_path: Path | None, env: Mapping[str, str] | None) -> int:
    resolved = profile_path
    if resolved is None:
        resolved = DietitianConfig.from_env(env, require_secret=False).family_profile_path
    if resolved is None:
        raise FamilyProfileError(
            "No family profile path provided; pass --path or set DIETITIAN_FAMILY_PROFILE_PATH."
        )
    print(json.dumps(load_family_profile(resolved).safe_summary()))
    return 0


def _cmd_hello(args: argparse.Namespace, env: Mapping[str, str] | None) -> int:
    config = DietitianConfig.from_env(env, require_secret=args.check_mcp)
    profile_summary: dict[str, object] = {"loaded": False}
    if config.family_profile_path is not None:
        profile_summary = load_family_profile(config.family_profile_path).safe_summary()
    with DietitianStore(config.db_path) as store:
        health = store.verify_health()
        agent = build_dietitian_agent(config, store=store)
        tools: list[str] = []
        if args.check_mcp:
            tools = probe_mcp_tools(build_wfs_mcp_client(config), secret=config.hearth_secret)
    print(
        json.dumps(
            {
                "agent_id": config.agent_id,
                "wfs_mcp_url": config.wfs_mcp_url,
                "db_path": str(config.db_path),
                "db_ok": bool(health["ok"]),
                "agent_tools": sorted(agent.tool_names),
                "mcp_checked": bool(args.check_mcp),
                "discovered_tools": tools,
                "family_profile": profile_summary,
            }
        )
    )
    return 0


def _cmd_sync(args: argparse.Namespace, config: DietitianConfig) -> int:
    from canadian_food_guide.enrichment.features_sql import enrich_recipes
    from canadian_food_guide.sync.wfs_sync import sync_wfs_state

    enrichment = None

    def _enrich(store: DietitianStore) -> None:
        nonlocal enrichment
        if not args.no_enrich and store.is_cnf_initialized():
            enrichment = enrich_recipes(store)

    client = build_wfs_mcp_client(config)
    with DietitianStore(config.db_path) as store:
        sync_s, attr = sync_wfs_state(
            store,
            client,
            full=args.full,
            from_week_offset=args.from_week,
            to_week_offset=args.to_week,
            secret=config.hearth_secret,
            enrich_fn=_enrich,
        )
    print(
        json.dumps(
            {
                "sync": sync_s.model_dump(),
                "enrichment": enrichment.model_dump() if enrichment else None,
                "attribution": attr.model_dump(),
            }
        )
    )
    return 0


def _cmd_eval(args: argparse.Namespace, config: DietitianConfig) -> int:
    from canadian_food_guide.curation.agent import build_gemini_model
    from canadian_food_guide.curation.evals import (
        build_golden_eval_cases,
        export_eval_snapshots,
        run_eval_suite,
    )
    from canadian_food_guide.curation.schemas import EvalSnapshotCase

    cases = build_golden_eval_cases()
    if args.snapshots:
        raw = json.loads(Path(args.snapshots).read_text(encoding="utf-8"))
        items = raw.get("items", raw) if isinstance(raw, dict) else raw
        cases.extend(EvalSnapshotCase.model_validate(item) for item in items)
    elif config.db_path.exists():
        with DietitianStore(config.db_path) as store:
            cases.extend(export_eval_snapshots(store, limit=25).items)
    model_a = None
    model_b = None
    if not args.offline and (args.model or config.gemini_api_key):
        model_a = build_gemini_model(config, model_id=args.model or config.gemini_model_id)
    if not args.offline and args.compare:
        model_b = build_gemini_model(config, model_id=args.compare)
    print(json.dumps(run_eval_suite(cases, model_a=model_a, model_b=model_b), default=str))
    return 0


def _dispatch(args: argparse.Namespace, env: Mapping[str, str] | None) -> int:
    if args.command == "validate-profile":
        return _cmd_validate_profile(args.path, env)
    if args.command == "hello":
        return _cmd_hello(args, env)
    config = DietitianConfig.from_env(env, require_secret=(args.command == "sync"))
    if args.command == "init-cnf":
        with DietitianStore(config.db_path) as store:
            print(json.dumps(init_cnf(store, config.cnf_dir, force=args.force)))
        return 0
    if args.command == "sync":
        return _cmd_sync(args, config)
    if args.command == "enrich":
        from canadian_food_guide.enrichment.features_sql import enrich_recipes

        with DietitianStore(config.db_path) as store:
            print(json.dumps(enrich_recipes(store, force=args.force).model_dump()))
        return 0
    if args.command == "status":
        with DietitianStore(config.db_path) as store:
            print(
                json.dumps(
                    {
                        "agent_id": config.agent_id,
                        "cnf_initialized": store.is_cnf_initialized(),
                        "settings": store.get_runtime_settings(config).model_dump(),
                        "table_counts": store.table_counts(),
                    }
                )
            )
        return 0
    if args.command == "preview":
        from canadian_food_guide.ops.preview import run_preview

        prev = run_preview(
            config,
            what_if_nudge=args.nudge,
            target_week_offset=args.week_offset,
            offline_deterministic=args.offline,
        )
        print(prev.model_dump_json() if args.as_json else prev.markdown)
        return 0
    if args.command in {"recommend", "tick"}:
        from canadian_food_guide.ops.scheduler import run_tick

        is_force = getattr(args, "force", False) or getattr(args, "force_refresh", False)
        client = build_wfs_mcp_client(config) if args.apply else None
        res = run_tick(
            config,
            mcp_client=client,
            mode="force_refresh" if is_force else "tick",
            apply_override=True if args.apply else None,
            override_voting_freeze=getattr(args, "override_voting_freeze", False),
            offline_deterministic=args.offline,
        )
        print(res.model_dump_json())
        return 0
    if args.command == "explain":
        from canadian_food_guide.curation.agent import explain_recipe

        with DietitianStore(config.db_path) as store:
            print(explain_recipe(config, store, args.recipe_id))
        return 0
    if args.command == "serve":
        import uvicorn

        from canadian_food_guide.api.app import create_app

        uvicorn.run(
            create_app(config, enable_scheduler=not args.no_scheduler),
            host=args.host or config.mgmt_host,
            port=args.port or config.mgmt_port,
        )
        return 0
    if args.command == "eval":
        return _cmd_eval(args, config)
    raise ConfigError(f"Unsupported command: {args.command}")


def main(argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return _dispatch(args, env)
    except (ConfigError, McpProbeError, OSError, RuntimeError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
