"""Load root Taskfile.yml merged with all included taskfiles."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2]


def taskfile_paths(root: Path = ROOT) -> list[Path]:
    """Return Taskfile.yml followed by all existing included taskfiles in declaration order."""
    root_resolved = root.resolve()
    root_file = root / "Taskfile.yml"
    paths = [root_file]
    if not root_file.is_file():
        return paths
    try:
        data = yaml.safe_load(root_file.read_text(encoding="utf-8"))
    except (OSError, yaml.YAMLError):
        return paths
    if not isinstance(data, dict):
        return paths
    includes = data.get("includes")
    if not isinstance(includes, dict):
        return paths
    for entry in includes.values():
        raw = entry.get("taskfile") if isinstance(entry, dict) else entry
        if not isinstance(raw, str):
            continue
        candidate = (root_resolved / raw).resolve()
        if candidate.is_file() and candidate.is_relative_to(root_resolved):
            normalized = root / candidate.relative_to(root_resolved)
            if normalized not in paths:
                paths.append(normalized)
    return paths


def load_taskfile_data(root: Path = ROOT) -> dict[str, Any]:
    """Load Taskfile.yml and merge tasks from all included taskfiles."""
    root_file = root / "Taskfile.yml"
    data: dict[str, Any] = yaml.safe_load(root_file.read_text(encoding="utf-8")) or {}
    merged_tasks: dict[str, Any] = {}
    includes = data.get("includes") or {}
    for namespace, entry in includes.items():
        if isinstance(entry, str):
            raw_path, flatten = entry, False
        elif isinstance(entry, dict):
            raw_path = entry.get("taskfile")
            flatten = bool(entry.get("flatten", False))
        else:
            continue
        if not isinstance(raw_path, str):
            continue
        inc_path = (root / raw_path).resolve()
        if not inc_path.is_file():
            continue
        inc_data = yaml.safe_load(inc_path.read_text(encoding="utf-8")) or {}
        for name, definition in (inc_data.get("tasks") or {}).items():
            key = name if flatten else f"{namespace}:{name}"
            merged_tasks[key] = definition
    merged_tasks.update(data.get("tasks") or {})
    merged = dict(data)
    merged["tasks"] = merged_tasks
    return merged


def load_taskfile_tasks(root: Path = ROOT) -> dict[str, Any]:
    """Return the merged tasks dictionary from Taskfile.yml and its includes."""
    return load_taskfile_data(root)["tasks"]
