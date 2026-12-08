#!/usr/bin/env python3
import os
import re
import sys

import yaml

# GUID Regex
GUID_PATTERN = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', re.I)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
SPEC_PATH = os.path.join(ROOT, "specs/openapi.yaml")
E2E_DIR = 'pwa/e2e'


def get_strict_uuid_fields(spec_path: str = SPEC_PATH) -> set[str]:
    if not os.path.isfile(spec_path):
        return {"id"}
    with open(spec_path, "r") as f:
        spec = yaml.safe_load(f) or {}
    schemas = spec.get("components", {}).get("schemas", {})
    with_uuid: set[str] = set()
    without_uuid: set[str] = set()
    for schema in schemas.values():
        props = schema.get("properties") if isinstance(schema, dict) else None
        if not isinstance(props, dict):
            continue
        for prop_name, prop_def in props.items():
            if isinstance(prop_def, dict) and prop_def.get("format") == "uuid":
                with_uuid.add(prop_name)
            else:
                without_uuid.add(prop_name)
    return (with_uuid - without_uuid) | {"id"}


def build_hardcoded_id_pattern(uuid_fields: set[str]) -> re.Pattern[str]:
    fields = "|".join(re.escape(name) for name in sorted(uuid_fields))
    return re.compile(rf'\b({fields}):\s*[\'"]([^\'"]+)[\'"]')


def audit_file(filepath, uuid_fields: set[str] | None = None):
    errors = []
    fields = uuid_fields if uuid_fields is not None else get_strict_uuid_fields()
    pattern = build_hardcoded_id_pattern(fields)
    with open(filepath, 'r') as f:
        content = f.read()
        lines = content.splitlines()

        for i, line in enumerate(lines):
            # Check for hardcoded string IDs that aren't GUIDs
            for match in pattern.finditer(line):
                field_name, val = match.group(1), match.group(2)
                if not GUID_PATTERN.match(val) and not val.startswith('MOCK_IDS.'):
                    # It might be a variable or a standard MOCK_IDS reference, but let's be strict
                    # If it's a string literal like "recipe-1", it's an error.
                    errors.append(f"Line {i+1}: Found non-GUID hardcoded {field_name} '{val}'")

    return errors

def main():
    all_errors = {}
    uuid_fields = get_strict_uuid_fields()

    if not os.path.exists(E2E_DIR):
        print(f"Error: Directory {E2E_DIR} not found.")
        sys.exit(1)

    for root, _, files in os.walk(E2E_DIR):
        rel_root = os.path.relpath(root, E2E_DIR)
        in_mock_api = rel_root == 'mock-api' or rel_root.startswith(f'mock-api{os.sep}')
        for file in files:
            if file.endswith('.spec.ts') or file == 'mock-api.ts' or (in_mock_api and file.endswith('.ts')):
                path = os.path.join(root, file)
                file_errors = audit_file(path, uuid_fields)
                if file_errors:
                    all_errors[path] = file_errors

    builders_dir = os.path.normpath(os.path.join(E2E_DIR, "../src/testing/builders"))
    if os.path.isdir(builders_dir):
        for root, _, files in os.walk(builders_dir):
            for file in files:
                if file.endswith('.ts'):
                    path = os.path.join(root, file)
                    file_errors = audit_file(path, uuid_fields)
                    if file_errors:
                        all_errors[path] = file_errors

    if all_errors:
        print("❌ Mock Drift Detected! The following files contain non-compliant IDs:")
        for path, errors in all_errors.items():
            print(f"\n[{path}]")
            for err in errors:
                print(f"  - {err}")
        sys.exit(1)
    else:
        print("✅ No mock drift detected. All hardcoded IDs follow GUID patterns.")
        sys.exit(0)

if __name__ == "__main__":
    main()
