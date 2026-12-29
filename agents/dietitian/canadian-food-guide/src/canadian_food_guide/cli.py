from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path

from canadian_food_guide.agent import build_dietitian_agent
from canadian_food_guide.config import ConfigError, DietitianConfig
from canadian_food_guide.family_profile import FamilyProfileError, load_family_profile
from canadian_food_guide.mcp_client import McpProbeError, build_wfs_mcp_client, probe_mcp_tools
from canadian_food_guide.store import DietitianStore


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="dietitian-cfg",
        description="Canadian Food Guide Dietitian Agent CLI.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    hello_parser = subparsers.add_parser(
        "hello",
        help="Validate configuration, bootstrap DuckDB, and construct the Strands harness.",
    )
    hello_parser.add_argument(
        "--check-mcp",
        action="store_true",
        help="Connect to WFS /mcp over Streamable HTTP and list advertised tools (read-only).",
    )

    validate_parser = subparsers.add_parser(
        "validate-profile",
        help="Validate a deployment-time TOML family profile without printing personal values.",
    )
    validate_parser.add_argument(
        "--path",
        type=Path,
        default=None,
        help="Path to family profile TOML (defaults to DIETITIAN_FAMILY_PROFILE_PATH).",
    )
    return parser


def _run_validate_profile(
    profile_path: Path | None,
    *,
    env: Mapping[str, str] | None = None,
) -> int:
    try:
        resolved_path = profile_path
        if resolved_path is None:
            config = DietitianConfig.from_env(env, require_secret=False)
            resolved_path = config.family_profile_path
        if resolved_path is None:
            raise FamilyProfileError(
                "No family profile path provided; pass --path or set DIETITIAN_FAMILY_PROFILE_PATH."
            )
        profile = load_family_profile(resolved_path)
    except (ConfigError, FamilyProfileError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return 1

    print(json.dumps(profile.safe_summary()))
    return 0


def main(
    argv: Sequence[str] | None = None,
    *,
    env: Mapping[str, str] | None = None,
) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    if args.command == "validate-profile":
        return _run_validate_profile(args.path, env=env)

    if args.command != "hello":
        print(f"Unsupported command: {args.command}", file=sys.stderr)
        return 2

    try:
        config = DietitianConfig.from_env(env, require_secret=args.check_mcp)
        family_profile_summary: dict[str, object] = {"loaded": False}
        if config.family_profile_path is not None:
            profile = load_family_profile(config.family_profile_path)
            family_profile_summary = profile.safe_summary()

        with DietitianStore(config.db_path) as store:
            health = store.verify_health()
            agent = build_dietitian_agent(config, store=store)
            discovered_tools: list[str] = []
            if args.check_mcp:
                client = build_wfs_mcp_client(config)
                discovered_tools = probe_mcp_tools(client, secret=config.hearth_secret)
    except (ConfigError, McpProbeError, OSError, RuntimeError) as exc:
        print(str(exc), file=sys.stderr)
        return 1

    summary = {
        "agent_id": config.agent_id,
        "wfs_mcp_url": config.wfs_mcp_url,
        "db_path": str(config.db_path),
        "db_ok": bool(health["ok"]),
        "agent_tools": sorted(agent.tool_names),
        "mcp_checked": bool(args.check_mcp),
        "discovered_tools": discovered_tools,
        "family_profile": family_profile_summary,
    }
    print(json.dumps(summary))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
