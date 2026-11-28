#!/usr/bin/env python3
"""Bundle and validate modular OpenAPI partials into specs/openapi.yaml."""

from __future__ import annotations

import argparse
from pathlib import Path
import sys
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MANIFEST = ROOT / "specs" / "openapi" / "manifest.yaml"
DEFAULT_OUTPUT = ROOT / "specs" / "openapi.yaml"


class UniqueKeyLoader(yaml.SafeLoader):
    """SafeLoader that rejects duplicate mapping keys within a YAML document."""


def _construct_unique_mapping(
    loader: UniqueKeyLoader, node: yaml.MappingNode, deep: bool = False
) -> dict[Any, Any]:
    mapping: dict[Any, Any] = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        if key in mapping:
            line = key_node.start_mark.line + 1
            raise ValueError(f"Duplicate YAML key {key!r} at line {line}")
        mapping[key] = loader.construct_object(value_node, deep=deep)
    return mapping


UniqueKeyLoader.add_constructor(
    yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, _construct_unique_mapping
)


def _read_utf8(path: Path) -> str:
    with open(path, "r", encoding="utf-8", newline="") as f:
        return f.read()


def _write_utf8(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(content)


def _parse_yaml(text: str, source: Path) -> Any:
    try:
        return yaml.load(text, Loader=UniqueKeyLoader)
    except Exception as exc:
        raise ValueError(f"Invalid YAML in {source}: {exc}") from exc


def _resolve_pointer(doc: dict[str, Any], ref: str) -> bool:
    if not ref.startswith("#/"):
        return False
    cur: Any = doc
    for raw_part in ref[2:].split("/"):
        part = raw_part.replace("~1", "/").replace("~0", "~")
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        elif isinstance(cur, list):
            try:
                idx = int(part)
            except ValueError:
                return False
            if idx < 0 or idx >= len(cur):
                return False
            cur = cur[idx]
        else:
            return False
    return True


def _collect_internal_refs(node: Any, location: str = "$") -> list[tuple[str, str]]:
    refs: list[tuple[str, str]] = []
    if isinstance(node, dict):
        ref_val = node.get("$ref")
        if isinstance(ref_val, str) and ref_val.startswith("#"):
            refs.append((location, ref_val))
        for key, value in node.items():
            refs.extend(_collect_internal_refs(value, f"{location}.{key}"))
    elif isinstance(node, list):
        for idx, item in enumerate(node):
            refs.extend(_collect_internal_refs(item, f"{location}[{idx}]"))
    return refs


def _load_manifest(manifest_path: Path) -> dict[str, Any]:
    if not manifest_path.is_file():
        raise ValueError(f"Manifest file not found: {manifest_path}")
    data = _parse_yaml(_read_utf8(manifest_path), manifest_path)
    if not isinstance(data, dict):
        raise ValueError(f"Manifest must be a YAML mapping: {manifest_path}")

    for key in ("base", "components_meta", "schemas", "paths"):
        if key not in data:
            raise ValueError(f"Manifest missing required key {key!r}: {manifest_path}")

    if not isinstance(data["base"], str) or not data["base"]:
        raise ValueError("Manifest 'base' must be a non-empty string path")
    if not isinstance(data["components_meta"], str) or not data["components_meta"]:
        raise ValueError("Manifest 'components_meta' must be a non-empty string path")
    for list_key in ("schemas", "paths"):
        items = data[list_key]
        if not isinstance(items, list) or not all(
            isinstance(item, str) and item for item in items
        ):
            raise ValueError(
                f"Manifest {list_key!r} must be a list of non-empty string paths"
            )
    return data


def build_bundle(manifest_path: Path) -> tuple[str, dict[str, Any], int, int]:
    """Validate all partials referenced by manifest_path and return bundled text + parsed spec."""
    manifest = _load_manifest(manifest_path)
    manifest_dir = manifest_path.parent

    base_path = manifest_dir / manifest["base"]
    meta_path = manifest_dir / manifest["components_meta"]
    if not base_path.is_file():
        raise ValueError(f"Base partial not found: {base_path}")
    if not meta_path.is_file():
        raise ValueError(f"Components meta partial not found: {meta_path}")

    base_text = _read_utf8(base_path)
    base_data = _parse_yaml(base_text, base_path)
    if not isinstance(base_data, dict):
        raise ValueError(f"Base partial must parse to a YAML mapping: {base_path}")

    meta_text = _read_utf8(meta_path)
    meta_data = _parse_yaml(meta_text, meta_path)
    if not isinstance(meta_data, dict) or not isinstance(
        meta_data.get("components"), dict
    ):
        raise ValueError(
            f"Components meta partial must define top-level 'components' mapping: {meta_path}"
        )

    seen_schemas: dict[str, Path] = {}
    schema_texts: list[str] = []
    for rel_path in manifest["schemas"]:
        partial_path = manifest_dir / rel_path
        if not partial_path.is_file():
            raise ValueError(f"Schema partial not found: {partial_path}")
        raw_text = _read_utf8(partial_path)
        parsed = _parse_yaml(raw_text, partial_path)
        if not isinstance(parsed, dict):
            raise ValueError(
                f"Schema partial must parse to a YAML mapping of schemas: {partial_path}"
            )
        for schema_name in parsed:
            if schema_name in seen_schemas:
                raise ValueError(
                    f"Duplicate schema key {schema_name!r} in {partial_path} "
                    f"(already defined in {seen_schemas[schema_name]})"
                )
            seen_schemas[schema_name] = partial_path
        schema_texts.append(raw_text)

    seen_paths: dict[str, Path] = {}
    path_texts: list[str] = []
    for rel_path in manifest["paths"]:
        partial_path = manifest_dir / rel_path
        if not partial_path.is_file():
            raise ValueError(f"Path partial not found: {partial_path}")
        raw_text = _read_utf8(partial_path)
        parsed = _parse_yaml(raw_text, partial_path)
        if not isinstance(parsed, dict):
            raise ValueError(
                f"Path partial must parse to a YAML mapping of paths: {partial_path}"
            )
        for path_key in parsed:
            if path_key in seen_paths:
                raise ValueError(
                    f"Duplicate path key {path_key!r} in {partial_path} "
                    f"(already defined in {seen_paths[path_key]})"
                )
            seen_paths[path_key] = partial_path
        path_texts.append(raw_text)

    schemas_block = "\n".join(text.rstrip("\n") + "\n" for text in schema_texts)
    paths_block = "\n".join(text.rstrip("\n") + "\n" for text in path_texts)

    bundled = (
        base_text.rstrip("\n")
        + "\n\n"
        + meta_text.rstrip("\n")
        + "\n\n"
        + "  schemas:\n"
        + schemas_block
        + "\n"
        + "paths:\n"
        + paths_block
    )

    bundled_doc = _parse_yaml(bundled, Path("<bundled-openapi>"))
    if not isinstance(bundled_doc, dict):
        raise ValueError("Bundled OpenAPI document must parse to a YAML mapping")

    unresolved: list[str] = []
    for location, ref in _collect_internal_refs(bundled_doc):
        if not _resolve_pointer(bundled_doc, ref):
            unresolved.append(f"{ref} (at {location})")
    if unresolved:
        details = "; ".join(unresolved)
        raise ValueError(f"Unresolved internal $ref target(s): {details}")

    return bundled, bundled_doc, len(seen_schemas), len(seen_paths)


def run_bundle(manifest_path: Path, output_path: Path) -> tuple[int, int]:
    """Validate partials and write the bundled OpenAPI file."""
    bundled, _, schema_count, path_count = build_bundle(manifest_path)
    _write_utf8(output_path, bundled)
    return schema_count, path_count


def run_check(manifest_path: Path, output_path: Path) -> tuple[int, int]:
    """Validate partials and verify output_path matches the deterministic bundle byte-for-byte."""
    bundled, _, schema_count, path_count = build_bundle(manifest_path)
    if not output_path.is_file():
        raise ValueError(
            f"Bundled OpenAPI file does not exist: {output_path}. "
            "Run `bundle_openapi.py bundle` to generate it."
        )
    existing = output_path.read_bytes()
    expected = bundled.encode("utf-8")
    if existing != expected:
        raise ValueError(
            f"Bundled OpenAPI file {output_path} is out of date with {manifest_path}. "
            "Run `.venv/bin/python -B scripts/agent/bundle_openapi.py bundle` to update it."
        )
    return schema_count, path_count


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Bundle and validate modular OpenAPI partials."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    for cmd in ("bundle", "check"):
        sub = subparsers.add_parser(cmd)
        sub.add_argument(
            "--manifest",
            type=Path,
            default=DEFAULT_MANIFEST,
            help=f"Path to OpenAPI manifest.yaml (default: {DEFAULT_MANIFEST})",
        )
        sub.add_argument(
            "--output",
            type=Path,
            default=DEFAULT_OUTPUT,
            help=f"Path to bundled openapi.yaml (default: {DEFAULT_OUTPUT})",
        )

    args = parser.parse_args(argv)
    try:
        if args.command == "bundle":
            schema_count, path_count = run_bundle(args.manifest, args.output)
            print(
                f"Bundled {args.output} ({schema_count} schemas, {path_count} paths)."
            )
        else:
            schema_count, path_count = run_check(args.manifest, args.output)
            print(
                f"OK: {args.output} matches bundle ({schema_count} schemas, {path_count} paths)."
            )
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
