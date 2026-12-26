#!/usr/bin/env python3
"""Provision, inspect, and clean up isolated multi-agent Git worktrees and ports."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import shlex
import subprocess

ROOT = Path(__file__).resolve().parents[2]
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
METADATA_REL = Path(".task/swarm-worktree.json")


def validate_slug(name: str) -> str:
    slug = name.strip()
    if not SLUG_RE.fullmatch(slug):
        raise ValueError(
            f"Invalid worktree name {name!r}; use 1-40 lowercase [a-z0-9_-] chars."
        )
    return slug


def derive_ports(slug: str) -> dict[str, int]:
    digest = hashlib.sha256(slug.encode("utf-8")).digest()
    offset = int.from_bytes(digest[:2], "big") % 400
    return {
        "pwa_port": 3100 + offset,
        "api_port": 9100 + offset,
    }


def git_run(cwd: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args], cwd=cwd, capture_output=True, text=True, check=check
    )


def worktrees_base_dir(root: Path, custom_dir: Path | None = None) -> Path:
    return (custom_dir or (root / ".task" / "worktrees")).resolve()


def build_metadata(slug: str, branch: str, wt_path: Path, base_ref: str) -> dict[str, object]:
    ports = derive_ports(slug)
    return {
        "name": slug,
        "branch": branch,
        "path": str(wt_path),
        "base_ref": base_ref,
        "pwa_port": ports["pwa_port"],
        "api_port": ports["api_port"],
        "env": {
            "WFS_ISOLATED_RUNNER": "1",
            "WFS_PWA_PORT": str(ports["pwa_port"]),
            "WFS_API_PORT": str(ports["api_port"]),
            "PWA_PORT": str(ports["pwa_port"]),
            "API_PORT": str(ports["api_port"]),
        },
    }


def write_worktree_scaffold(meta: dict[str, object]) -> None:
    wt_path = Path(str(meta["path"]))
    meta_file = wt_path / METADATA_REL
    meta_file.parent.mkdir(parents=True, exist_ok=True)
    meta_file.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")


def create_worktree(
    root: Path,
    name: str,
    *,
    base: str = "HEAD",
    branch: str | None = None,
    worktrees_dir: Path | None = None,
    reuse_branch: bool = False,
) -> dict[str, object]:
    slug = validate_slug(name)
    branch_name = branch or f"swarm/{slug}"
    target_dir = worktrees_base_dir(root, worktrees_dir) / slug
    if target_dir.exists():
        raise FileExistsError(f"Worktree path already exists: {target_dir}")
    target_dir.parent.mkdir(parents=True, exist_ok=True)
    git_run(root, "worktree", "prune", "--expire=now", check=False)

    base_sha = git_run(root, "rev-parse", "--verify", f"{base}^{{commit}}").stdout.strip()
    branch_exists = git_run(
        root, "show-ref", "--verify", "--quiet", f"refs/heads/{branch_name}", check=False
    ).returncode == 0
    if branch_exists:
        if not reuse_branch:
            raise RuntimeError(
                f"Branch {branch_name!r} already exists; pass --reuse-branch or pick another name."
            )
        res = git_run(root, "worktree", "add", str(target_dir), branch_name, check=False)
    else:
        res = git_run(root, "worktree", "add", "-b", branch_name, str(target_dir), base_sha, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"git worktree add failed: {res.stderr.strip()}")

    meta = build_metadata(slug, branch_name, target_dir, base_sha)
    write_worktree_scaffold(meta)
    return meta


def list_worktrees(root: Path) -> list[dict[str, object]]:
    out = git_run(root, "worktree", "list", "--porcelain").stdout
    items: list[dict[str, object]] = []
    current: dict[str, object] = {}
    for line in [*out.splitlines(), ""]:
        if not line.strip():
            if "path" in current:
                wt_path = Path(str(current["path"]))
                meta_file = wt_path / METADATA_REL
                if meta_file.is_file():
                    saved = json.loads(meta_file.read_text(encoding="utf-8"))
                    current["name"] = saved.get("name")
                    current["pwa_port"] = saved.get("pwa_port")
                    current["api_port"] = saved.get("api_port")
                else:
                    current["name"] = "main" if wt_path == root.resolve() else wt_path.name
                    ports = {"pwa_port": 3000, "api_port": 9001} if wt_path == root.resolve() else derive_ports(wt_path.name)
                    current.update(ports)
                if wt_path.is_dir():
                    status = git_run(wt_path, "status", "--porcelain", check=False)
                    current["dirty_files"] = len([ln for ln in status.stdout.splitlines() if ln.strip()])
                else:
                    current["dirty_files"] = 0
                items.append(current)
            current = {}
            continue
        key, _, val = line.partition(" ")
        if key == "worktree":
            current["path"] = val
        elif key == "HEAD":
            current["head"] = val
        elif key == "branch":
            current["branch"] = val.removeprefix("refs/heads/")
        elif key == "detached":
            current["branch"] = "(detached)"
    return items


def read_worktree_env(root: Path, name: str | None = None, worktrees_dir: Path | None = None) -> dict[str, str]:
    if name:
        slug = validate_slug(name)
        wt_path = worktrees_base_dir(root, worktrees_dir) / slug
    else:
        wt_path = root.resolve()
    meta_file = wt_path / METADATA_REL
    if meta_file.is_file():
        saved = json.loads(meta_file.read_text(encoding="utf-8"))
        return dict(saved["env"])
    slug = wt_path.name
    meta = build_metadata(validate_slug(re.sub(r"[^a-z0-9_-]", "-", slug.lower())[:40] or "worker"), "HEAD", wt_path, "HEAD")
    return dict(meta["env"])


def remove_worktree(
    root: Path, name: str, *, force: bool = False, worktrees_dir: Path | None = None
) -> Path:
    slug = validate_slug(name)
    wt_path = worktrees_base_dir(root, worktrees_dir) / slug
    if not wt_path.exists():
        raise FileNotFoundError(f"Worktree does not exist: {wt_path}")
    if not force:
        status = git_run(wt_path, "status", "--porcelain", check=False)
        dirty = [ln for ln in status.stdout.splitlines() if ln.strip()]
        if dirty:
            raise RuntimeError(
                f"Worktree {slug!r} has {len(dirty)} uncommitted change(s); integrate or pass --force."
            )
    args = ["worktree", "remove", *(["--force"] if force else []), str(wt_path)]
    res = git_run(root, *args, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"git worktree remove failed: {res.stderr.strip()}")
    git_run(root, "worktree", "prune", "--expire=now", check=False)
    return wt_path


def audit_worktrees(root: Path, *, base: str = "HEAD") -> list[dict[str, object]]:
    """Classify non-main worktrees by merge state, dirty status (wip vs scratch), and prune safety."""
    rows: list[dict[str, object]] = []
    root_resolved = root.resolve()
    for item in list_worktrees(root):
        wt_path = Path(str(item["path"]))
        if wt_path.resolve() == root_resolved:
            continue
        head = str(item.get("head") or "")
        merged = bool(
            head
            and git_run(root, "merge-base", "--is-ancestor", head, base, check=False).returncode == 0
        )
        porcelain = (
            git_run(wt_path, "status", "--porcelain", check=False).stdout.splitlines()
            if wt_path.is_dir()
            else []
        )
        tracked_dirty = [ln for ln in porcelain if ln.strip() and not ln.startswith("??")]
        untracked = [ln for ln in porcelain if ln.startswith("??")]
        if tracked_dirty:
            dirty_kind = f"wip:{len(tracked_dirty)}"
            bucket = "hold-wip"
        elif untracked:
            dirty_kind = f"scratch:{len(untracked)}"
            bucket = "safe" if merged else "review"
        else:
            dirty_kind = "clean"
            bucket = "safe" if merged else "review"
        rows.append(
            {
                "name": item.get("name"),
                "branch": item.get("branch"),
                "merged": merged,
                "dirty": dirty_kind,
                "pwa_port": item.get("pwa_port"),
                "api_port": item.get("api_port"),
                "bucket": bucket,
                "path": str(wt_path),
            }
        )
    return rows


def prune_worktrees(
    root: Path, *, base: str = "HEAD", dry_run: bool = False
) -> dict[str, list[dict[str, object]]]:
    """Prune stale git worktree metadata and remove merged safe worktrees."""
    if not dry_run:
        git_run(root, "worktree", "prune", "--expire=now", check=False)
    rows = audit_worktrees(root, base=base)
    removed: list[dict[str, object]] = []
    would_remove: list[dict[str, object]] = []
    kept: list[dict[str, object]] = []
    for row in rows:
        if row.get("bucket") != "safe":
            kept.append(row)
            continue
        if dry_run:
            would_remove.append(row)
            continue
        wt_path = Path(str(row["path"]))
        force = row.get("dirty") != "clean"
        args = ["worktree", "remove", *(["--force"] if force else []), str(wt_path)]
        res = git_run(root, *args, check=False)
        if res.returncode != 0:
            kept.append(row)
            continue
        branch = str(row.get("branch") or "")
        if branch.startswith("swarm/"):
            git_run(root, "branch", "-d", branch, check=False)
        removed.append(row)
    if not dry_run:
        git_run(root, "worktree", "prune", "--expire=now", check=False)
    return {"removed": removed, "would_remove": would_remove, "kept": kept}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="Repository root")
    sub = parser.add_subparsers(dest="action", required=True)

    p_create = sub.add_parser("create", help="Create an isolated swarm worktree")
    p_create.add_argument("name", help="Worker slug (lowercase [a-z0-9_-])")
    p_create.add_argument("--base", default="HEAD", help="Base commit/ref (default: HEAD)")
    p_create.add_argument("--branch", help="Custom branch name (default: swarm/<name>)")
    p_create.add_argument("--reuse-branch", action="store_true", help="Attach existing branch")
    p_create.add_argument("--dir", type=Path, help="Override worktrees parent directory")
    p_create.add_argument("--json", action="store_true")

    p_list = sub.add_parser("list", help="List active worktrees and assigned ports")
    p_list.add_argument("--json", action="store_true")

    p_audit = sub.add_parser("audit", help="Read-only prune safety audit for non-main worktrees")
    p_audit.add_argument("--base", default="HEAD", help="Base ref for merge-base check (default: HEAD)")
    p_audit.add_argument("--json", action="store_true")

    p_prune = sub.add_parser("prune", help="Prune stale metadata and remove merged safe worktrees")
    p_prune.add_argument("--base", default="HEAD", help="Base ref for merge-base check (default: HEAD)")
    p_prune.add_argument("--dry-run", action="store_true", help="Report removable worktrees without deleting")
    p_prune.add_argument("--json", action="store_true")

    p_env = sub.add_parser("env", help="Print isolated environment exports for a worktree")
    p_env.add_argument("name", nargs="?", help="Optional worker slug")
    p_env.add_argument("--dir", type=Path, help="Override worktrees parent directory")
    p_env.add_argument("--json", action="store_true")

    p_remove = sub.add_parser("remove", help="Remove an isolated swarm worktree")
    p_remove.add_argument("name", help="Worker slug")
    p_remove.add_argument("--force", action="store_true", help="Discard uncommitted changes")
    p_remove.add_argument("--dir", type=Path, help="Override worktrees parent directory")

    args = parser.parse_args(argv)
    repo_root = args.root.resolve()

    if args.action == "create":
        meta = create_worktree(
            repo_root,
            args.name,
            base=args.base,
            branch=args.branch,
            worktrees_dir=args.dir,
            reuse_branch=args.reuse_branch,
        )
        if args.json:
            print(json.dumps(meta, indent=2))
        else:
            print(f"✓ Created isolated worktree '{meta['name']}' on branch '{meta['branch']}'")
            print(f"  Path:     {meta['path']}")
            print(f"  Ports:    WFS_PWA_PORT={meta['pwa_port']} | WFS_API_PORT={meta['api_port']}")
            print(f"  Activate: cd {shlex.quote(str(meta['path']))} && eval \"$(task agent:worktree -- env)\"")
        return 0

    if args.action == "list":
        rows = list_worktrees(repo_root)
        if args.json:
            print(json.dumps(rows, indent=2))
        else:
            for item in rows:
                print(
                    f"- {item['name']}: branch={item.get('branch')} | "
                    f"PWA={item.get('pwa_port')} API={item.get('api_port')} | "
                    f"dirty={item.get('dirty_files')} | {item['path']}"
                )
        return 0

    if args.action == "audit":
        rows = audit_worktrees(repo_root, base=args.base)
        if args.json:
            print(json.dumps(rows, indent=2))
        elif not rows:
            print("No non-main worktrees found.")
        else:
            for item in rows:
                print(
                    f"- {item['name']}: bucket={item['bucket']} merged={item['merged']} "
                    f"dirty={item['dirty']} PWA={item['pwa_port']} API={item['api_port']} "
                    f"branch={item['branch']} | {item['path']}"
                )
        return 0

    if args.action == "prune":
        result = prune_worktrees(repo_root, base=args.base, dry_run=args.dry_run)
        if args.json:
            print(json.dumps(result, indent=2))
        else:
            targets = result["would_remove"] if args.dry_run else result["removed"]
            verb = "Would remove" if args.dry_run else "Removed"
            if not targets:
                print("No merged safe worktrees to prune.")
            else:
                for item in targets:
                    print(f"✓ {verb} worktree '{item['name']}' ({item['branch']}) | {item['path']}")
            for item in result["kept"]:
                print(
                    f"• Kept '{item['name']}' (bucket={item['bucket']}, merged={item['merged']}, "
                    f"dirty={item['dirty']})"
                )
        return 0

    if args.action == "env":
        env_map = read_worktree_env(repo_root, args.name, worktrees_dir=args.dir)
        if args.json:
            print(json.dumps(env_map, indent=2))
        else:
            for k, v in sorted(env_map.items()):
                print(f"export {k}={shlex.quote(v)}")
        return 0

    if args.action == "remove":
        removed = remove_worktree(repo_root, args.name, force=args.force, worktrees_dir=args.dir)
        print(f"✓ Removed worktree: {removed}")
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
