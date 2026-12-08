import argparse
import json
import os
import re
import sys

import yaml

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
SPEC_PATH = os.path.join(ROOT, "specs/openapi.yaml")
DTO_DIR = os.path.join(ROOT, "api/src/RecipeApi/Dto")
GENERATED_API_URL = os.environ.get("GENERATED_API_URL", "http://127.0.0.1:5001/openapi/v1.json")

LEGACY_UNDOCUMENTED_DTO_PROPS = frozenset({
    ("RecipeSearchResultDto", "description"),
    ("RecipeSearchResultDto", "score"),
    ("WorkflowTaskDto", "result"),
})


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------

def load_spec():
    with open(SPEC_PATH, "r") as f:
        return yaml.safe_load(f)


def _spec_paths(spec):
    """Return a set of (METHOD, /path) tuples from an OpenAPI dict."""
    result = set()
    for path, methods in spec.get("paths", {}).items():
        for method in methods:
            if method.lower() in {"get", "post", "put", "delete", "patch"}:
                result.add((method.upper(), path))
    return result


# ---------------------------------------------------------------------------
# Tier 0 — endpoint diff (generated spec vs hand-written spec)
# ---------------------------------------------------------------------------

def run_endpoint_diff(verbose=True):
    """Fetch the .NET-generated spec and diff its paths against specs/openapi.yaml.

    Returns the number of mismatches found.
    """
    try:
        import urllib.request
        import json as _json
        with urllib.request.urlopen(GENERATED_API_URL, timeout=3) as resp:
            generated = _json.loads(resp.read())
    except Exception as exc:
        if verbose:
            print(f"⏭️  blocked: Tier 0 — API not reachable at {GENERATED_API_URL} ({exc})")
        return None

    if verbose:
        print("🌐 Tier 0: Endpoint diff (generated vs spec/openapi.yaml)")

    generated_paths = _spec_paths(generated)
    spec_paths = _spec_paths(load_spec())

    issues = 0

    in_generated_not_spec = generated_paths - spec_paths
    for method, path in sorted(in_generated_not_spec):
        print(f"  ⚠️  {method} {path} — in generated API but missing from specs/openapi.yaml")
        issues += 1

    in_spec_not_generated = spec_paths - generated_paths
    for method, path in sorted(in_spec_not_generated):
        print(f"  ⚠️  {method} {path} — in specs/openapi.yaml but missing from generated API")
        issues += 1

    if issues == 0 and verbose:
        print("  ✅ All endpoints match")

    return issues


# ---------------------------------------------------------------------------
# Tier 1 — DTO schema drift (spec schemas vs C# DTOs)
# ---------------------------------------------------------------------------

def _split_record_params(params_str):
    """Split a record constructor parameter list by commas, respecting angle-bracket nesting.

    Handles generic types like Dictionary<string, bool>? that contain commas.
    """
    params = []
    depth = 0
    current = []
    for ch in params_str:
        if ch == "<":
            depth += 1
            current.append(ch)
        elif ch == ">":
            depth -= 1
            current.append(ch)
        elif ch == "," and depth == 0:
            params.append("".join(current).strip())
            current = []
        else:
            current.append(ch)
    if current:
        params.append("".join(current).strip())
    return params


def extract_cs_type_blocks(content: str) -> dict[str, str]:
    """Extract top-level C# type declarations keyed by exact type name."""
    blocks: dict[str, str] = {}
    decl_re = re.compile(
        r"^[ \t]*(?:public\s+)?(?:(?:sealed|partial|abstract|static)\s+)*"
        r"(?:class|record(?:\s+class|\s+struct)?|struct)\s+(\w+)\b",
        re.M,
    )
    matches = list(decl_re.finditer(content))
    n = len(content)
    for idx, m in enumerate(matches):
        name = m.group(1)
        start = m.start()
        pos = m.end()
        brace_pos = -1
        semi_pos = -1
        paren_depth = 0
        while pos < n:
            ch = content[pos]
            if ch == "(":
                paren_depth += 1
            elif ch == ")":
                paren_depth = max(0, paren_depth - 1)
            elif paren_depth == 0:
                if ch == "{":
                    brace_pos = pos
                    break
                if ch == ";":
                    semi_pos = pos
                    break
            pos += 1
        if semi_pos != -1:
            end = semi_pos + 1
        elif brace_pos != -1:
            depth = 0
            p = brace_pos
            end = n
            while p < n:
                if content[p] == "{":
                    depth += 1
                elif content[p] == "}":
                    depth -= 1
                    if depth == 0:
                        end = p + 1
                        break
                p += 1
        else:
            end = matches[idx + 1].start() if idx + 1 < len(matches) else n
        blocks[name] = content[start:end]
    return blocks


def parse_cs_dto_text(content: str):
    props = {}
    jpn_cs_names = set()

    # Properties with [JsonPropertyName("...")]
    # Capture everything between public/required and the property name (last word before { or =>)
    json_pattern = (
        r'\[(?:property:\s*)?JsonPropertyName\("([^"]+)"\)([^\]]*)\]'
        r'((?:[\s\n]*\[[^\]]*\])*)'
        r'[\s\n]*(?:public\s+)?(?:required\s+)?([\w.<>, ?\[\]]+?)\s+(\w+)\s*(?:\{|=>)'
    )
    for m in re.finditer(json_pattern, content):
        name = m.group(1)
        all_attrs = m.group(2) + m.group(3)
        type_name = m.group(4).strip()
        cs_prop_name = m.group(5)
        jpn_cs_names.add(cs_prop_name)
        if re.search(r"\bJsonIgnore\b(?!\s*\(\s*Condition\s*=)", all_attrs):
            continue
        is_nullable = type_name.endswith("?") or bool(re.search(r'>\s*\?', type_name))
        is_required = "required" in m.group(0) or not is_nullable
        if re.search(r'JsonIgnore\(\s*Condition\s*=\s*JsonIgnoreCondition\.WhenWritingDefault\s*\)', all_attrs):
            is_required = False
        props[name] = {"required": is_required}

    # Public properties without [JsonPropertyName]
    prop_pattern = (
        r"((?:\s*\[[^\]]+\]\s*)*)public\s+(?:required\s+)?([^\n]+?)\s+(\w+)\s+\{\s*get;\s*set;\s*\}"
    )
    for m in re.finditer(prop_pattern, content):
        attrs = m.group(1)
        type_name = m.group(2).strip()
        prop_name = m.group(3)
        if prop_name in jpn_cs_names or re.search(r"\bJsonPropertyName\s*\(", attrs):
            continue
        if re.search(r"\bJsonIgnore\b(?!\s*\(\s*Condition\s*=)", attrs):
            continue
        if prop_name not in props:
            # A type is nullable if it ends with ? or contains a nullable generic e.g. List<Foo>?
            is_nullable = type_name.endswith("?") or bool(re.search(r'>\s*\?', type_name))
            is_required = "required" in m.group(0) or not is_nullable
            props[prop_name] = {"required": is_required}

    # Record constructor parameters
    record_pattern = r"public\s+(?:sealed\s+)?record\s+\w+\((.*?)\)\s*(?:;|\{)"
    for rm in re.finditer(record_pattern, content, re.DOTALL):
        for p in _split_record_params(rm.group(1)):
            p = p.strip()
            if re.search(r"\bJsonIgnore\b(?!\s*\(\s*Condition\s*=)", p):
                continue
            jpn = re.search(r'JsonPropertyName\("([^"]+)"\)', p)
            if jpn:
                # Use the JSON name from [property: JsonPropertyName("x")]
                name = jpn.group(1)
                # Handle optional default values e.g. string? Intent = "swap"
                type_match = re.search(r'\)\]\s+([\w<>?, \[\]]+?)\s+\w+(?:\s*=.*)?$', p)
                type_name = type_match.group(1).strip() if type_match else ""
                is_nullable = type_name.endswith("?") or bool(re.search(r'>\s*\?', type_name))
                props[name] = {"required": not is_nullable}
            else:
                # Handle optional default values e.g. int weekOffset = 0
                m = re.search(r"([\w<>?\[\]]+)\s+(\w+)(?:\s*=.*)?$", p)
                if m:
                    type_name, prop_name = m.group(1), m.group(2)
                    if prop_name not in props:
                        props[prop_name] = {"required": "?" not in type_name}

            default_match = re.search(r"\s=\s*(.+)$", p)
            property_name = name if jpn else (m.group(2) if m else None)
            if default_match and property_name in props:
                try:
                    props[property_name]["default"] = json.loads(default_match.group(1))
                except (ValueError, TypeError):
                    pass  # Non-JSON C# expressions are not evidence of a matching API default.

    return props


def parse_cs_dto(file_path):
    with open(file_path, "r") as f:
        return parse_cs_dto_text(f.read())


def run_schema_drift(verbose=True):
    """Compare spec component schemas against C# DTO files.

    Returns the number of mismatches found.
    """
    if verbose:
        print("\n📐 Tier 1: Schema drift (specs/openapi.yaml vs C# DTOs)")

    spec = load_spec()
    schemas = spec.get("components", {}).get("schemas", {})
    issues = 0

    type_blocks: dict[str, tuple[str, str]] = {}
    if os.path.isdir(DTO_DIR):
        for fn in sorted(os.listdir(DTO_DIR)):
            if not fn.endswith(".cs"):
                continue
            with open(os.path.join(DTO_DIR, fn), "r") as f:
                for type_name, block in extract_cs_type_blocks(f.read()).items():
                    type_blocks[type_name] = (fn, block)

    for schema_name, schema_data in schemas.items():
        dto_path = os.path.join(DTO_DIR, f"{schema_name}.cs")
        if not os.path.exists(dto_path):
            alt = os.path.join(DTO_DIR, f"{schema_name}Dto.cs")
            if os.path.exists(alt):
                dto_path = alt
            else:
                dto_path = None

        type_key = (
            schema_name
            if schema_name in type_blocks
            else (f"{schema_name}Dto" if f"{schema_name}Dto" in type_blocks else None)
        )
        if not dto_path and not type_key:
            continue

        spec_props = schema_data.get("properties", {})
        spec_required = schema_data.get("required", [])

        if dto_path:
            if verbose:
                print(f"\n  Checking {schema_name} ↔ {os.path.basename(dto_path)}")
            cs_props = parse_cs_dto(dto_path)
            for p in spec_props:
                pascal_p = p[0].upper() + p[1:] if p else p
                match = p if p in cs_props else (pascal_p if pascal_p in cs_props else None)

                if not match:
                    print(f"    ⚠️  `{p}` in spec but missing in C#")
                    issues += 1
                else:
                    cs_required = cs_props[match]["required"]
                    # A required JSON member may carry null. This static checker
                    # infers C# nullability; it cannot infer serializer presence.
                    spec_type = spec_props[p].get("type")
                    if (p in spec_required and not cs_required
                            and isinstance(spec_type, list) and "null" in spec_type):
                        continue
                    if (p not in spec_required and "default" in spec_props[p]
                            and "default" in cs_props[match]
                            and type(spec_props[p]["default"]) is type(cs_props[match]["default"])
                            and spec_props[p]["default"] == cs_props[match]["default"]):
                        cs_required = False
                    if (p in spec_required) != cs_required:
                        print(
                            f"    ⚠️  `{p}` nullability mismatch — "
                            f"spec required={p in spec_required}, C# required={cs_props[match]['required']}"
                        )
                        issues += 1

        if spec_props and type_key:
            _, block = type_blocks[type_key]
            exact_cs_props = parse_cs_dto_text(block)
            for cs_name in exact_cs_props:
                camel_name = cs_name[0].lower() + cs_name[1:] if cs_name else cs_name
                if cs_name not in spec_props and camel_name not in spec_props:
                    wire_name = camel_name if cs_name and cs_name[0].isupper() else cs_name
                    if (schema_name, wire_name) in LEGACY_UNDOCUMENTED_DTO_PROPS:
                        continue
                    print(f"    ⚠️  `{wire_name}` in C# ({type_key}) but missing in specs/openapi.yaml")
                    issues += 1

    if issues == 0 and verbose:
        print("  ✅ No schema drift detected")

    return issues


# ---------------------------------------------------------------------------
# Entrypoint
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="OpenAPI drift detector")
    parser.add_argument(
        "--endpoint-diff",
        action="store_true",
        help="Tier 0 only: diff generated API endpoints against specs/openapi.yaml (requires API running)",
    )
    parser.add_argument(
        "--schema-only",
        action="store_true",
        help="Tier 1 only: compare spec schemas against C# DTOs (skip endpoint diff)",
    )
    args = parser.parse_args()

    print("🔍 OpenAPI Drift Detector\n")
    total = 0

    blocked = False
    if not args.schema_only:
        live = run_endpoint_diff()
        blocked = live is None
        total += live or 0
    if not args.endpoint_diff:
        total += run_schema_drift()
    if blocked:
        print("blocked: live endpoint parity unavailable; static checks do not prove API/database availability.")
        sys.exit(1 if total else 2)

    print()
    if total == 0:
        print("passed: requested drift checks only; no database behavior claim.")
    else:
        print(f"⚠️  {total} issue(s) found — update specs/openapi.yaml or C# DTOs to resolve.")
        sys.exit(1)


if __name__ == "__main__":
    main()
