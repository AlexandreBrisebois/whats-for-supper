#!/usr/bin/env python3
"""Check which design boards and journeys may be stale relative to their owned PWA code.

Usage:
  check_stale_boards.py [--base REF] [--all] [--fail-on-stale]

Modes:
  default          Compare uncommitted/staged/HEAD-diff changes against board-owners.json.
  --base REF       Compare git diff --name-only REF...HEAD against board-owners.json.
  --all            Compare git log -1 commit timestamps of each board vs its owned files.
  --fail-on-stale  Exit 1 if any board is flagged stale (default exits 0).
"""
from __future__ import annotations

import argparse
import fnmatch
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OWNERS_PATH = Path(__file__).with_name("board-owners.json")


def load_board_owners(path: Path = OWNERS_PATH) -> dict[str, list[str]]:
    return json.loads(path.read_text(encoding="utf-8"))


def _matches_glob(file_path: str, pattern: str) -> bool:
    norm = file_path.replace("\\", "/")
    if pattern.endswith("/**"):
        prefix = pattern[:-3]
        return norm == prefix or norm.startswith(prefix + "/")
    return fnmatch.fnmatch(norm, pattern)


def find_affected_boards(
    changed_files: list[str],
    board_map: dict[str, list[str]],
) -> dict[str, list[str]]:
    """Return {board: [matched_changed_files]} for boards whose owned files changed but the board did not."""
    changed_set = {f.replace("\\", "/") for f in changed_files if f}
    stale: dict[str, list[str]] = {}
    for board, patterns in board_map.items():
        if board in changed_set:
            continue
        matched = sorted(
            f for f in changed_set if any(_matches_glob(f, pat) for pat in patterns)
        )
        if matched:
            stale[board] = matched
    return stale


def _git_lines(args: list[str]) -> list[str]:
    res = subprocess.run(
        ["git", *args],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        return []
    return [line.strip() for line in res.stdout.splitlines() if line.strip()]


def _changed_files_working_tree() -> list[str]:
    files: set[str] = set()
    for line in _git_lines(["status", "--porcelain"]):
        # porcelain: XY path (or XY old -> new)
        raw = line[3:] if len(line) > 3 else line
        if " -> " in raw:
            raw = raw.split(" -> ", 1)[1]
        files.add(raw.strip().strip('"'))
    files.update(_git_lines(["diff", "--name-only", "HEAD"]))
    return sorted(files)


def _last_commit_ts(paths: list[str]) -> int:
    if not paths:
        return 0
    lines = _git_lines(["log", "-1", "--format=%ct", "--", *paths])
    return int(lines[0]) if lines and lines[0].isdigit() else 0


def _stale_by_history(board_map: dict[str, list[str]]) -> dict[str, list[str]]:
    tracked = _git_lines(["ls-files", "pwa/src"])
    stale: dict[str, list[str]] = {}
    for board, patterns in board_map.items():
        board_ts = _last_commit_ts([board])
        if board_ts == 0:
            continue
        owned = [f for f in tracked if any(_matches_glob(f, pat) for pat in patterns)]
        newer = [f for f in owned if _last_commit_ts([f]) > board_ts]
        if newer:
            stale[board] = sorted(newer)
    return stale


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check stale design boards and journeys against owned code.")
    parser.add_argument("--base", help="Git ref to diff against (REF...HEAD)")
    parser.add_argument("--all", action="store_true", help="Compare last commit timestamps across all boards")
    parser.add_argument("--fail-on-stale", action="store_true", help="Exit 1 if any board is stale")
    args = parser.parse_args(argv)

    board_map = load_board_owners()
    if args.all:
        stale = _stale_by_history(board_map)
        mode_label = "history"
    elif args.base:
        changed = _git_lines(["diff", "--name-only", f"{args.base}...HEAD"])
        stale = find_affected_boards(changed, board_map)
        mode_label = f"diff {args.base}...HEAD"
    else:
        changed = _changed_files_working_tree()
        stale = find_affected_boards(changed, board_map)
        mode_label = "working-tree"

    if not stale:
        print(f"design:stale ({mode_label}) — 0 potentially stale board(s)")
        return 0

    for board, files in sorted(stale.items()):
        preview = ", ".join(files[:3])
        more = f" (+{len(files) - 3} more)" if len(files) > 3 else ""
        print(f"stale: {board} ← {preview}{more}")
    print(f"design:stale ({mode_label}) — {len(stale)} potentially stale board(s)")
    return 1 if args.fail_on_stale else 0


if __name__ == "__main__":
    sys.exit(main())
