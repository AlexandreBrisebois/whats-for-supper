#!/usr/bin/env python3
"""Static design-contract checks for WFS HTML boards and Mermaid journey docs.

Validates:
  - Embedded HTML CSS tokens match pwa/src/app/globals.css verbatim (AA + AAA).
  - Hex colours in HTML/CSS/SVG belong to the globals.css palette (#D97E54 only in <stop>).
  - CSS/SVG font-size values are >= 12px.
  - Interactive controls (<button>, .btn, role="button") declare height or min-height >= 48px.
  - Mermaid journey docs contain balanced fences, supported diagram types,
    balanced subgraph/end blocks, and quoted parentheses/brackets inside node labels.
  - Banned copy rules from scripts/design/copy-rules.json are respected.
  - Default repo run verifies reference indexing and rejects stray .svg files.

Usage:
  check_designs.py [path ...]
  Defaults to docs/design/visual-language/0[1-4]-*.html, designs/*.html,
  and designs/*-journeys.md.
"""
from __future__ import annotations

from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
VISUAL_LANGUAGE_DIR = ROOT / "docs/design/visual-language"
DESIGNS_DIR = VISUAL_LANGUAGE_DIR / "designs"
VISUAL_LANGUAGE_REFERENCE = ROOT / "docs/design/visual-language-reference.md"
GLOBALS_CSS = ROOT / "pwa/src/app/globals.css"
COPY_RULES = Path(__file__).with_name("copy-rules.json")

ILLUSTRATION_ONLY = frozenset({"#D97E54"})
SUPPORTED_MERMAID_HEADERS = (
    "flowchart",
    "graph",
    "stateDiagram-v2",
    "sequenceDiagram",
)
SEQ_BLOCK_OPENERS = frozenset({"alt", "opt", "loop", "par", "rect", "critical", "break"})
COLOR_ATTRS = frozenset({"fill", "stroke", "flood-color", "stop-color"})

HEX_RE = re.compile(r"#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b")
DECL_RE = re.compile(r"(--[a-z0-9-]+)\s*:\s*([^;]+);", re.IGNORECASE)
CSS_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
FONT_SIZE_RE = re.compile(r"(?:^|[;\s{])font-size\s*:\s*([0-9.]+)\s*(px|rem|pt)\b", re.IGNORECASE)
HEIGHT_DECL_RE = re.compile(
    r"(?:^|[;\s{])(min-height|height)\s*:\s*([0-9.]+)\s*(px|rem|pt)\b",
    re.IGNORECASE,
)
STYLE_BLOCK_RE = re.compile(r"<style\b[^>]*>(.*?)</style>", re.IGNORECASE | re.DOTALL)
CSS_PROP_HEX_RE = re.compile(r":\s*([^;{}]+)")
FENCE_RE = re.compile(r"^\s*```([^\s`]*)\s*$")
EDGE_PIPE_RE = re.compile(r"\|[^|]*\|")
FLOW_SKIP_PREFIXES = (
    "subgraph",
    "end",
    "classDef",
    "class ",
    "style ",
    "click ",
    "direction ",
    "linkStyle ",
    "accTitle:",
    "accDescr",
)
LABEL_PAIR_OPENERS = (
    ("((", "))"),
    ("([", "])"),
    ("[[", "]]"),
    ("[(", ")]"),
    ("[{", "}]"),
    ("[", "]"),
    ("(", ")"),
    ("{", "}"),
)


def norm_hex(hex_value: str) -> str:
    """Normalize a 3-digit or 6-digit hex colour string to uppercase #RRGGBB."""
    h = hex_value.upper()
    if len(h) == 4:
        h = "#" + "".join(c * 2 for c in h[1:])
    return h


def norm_css_value(value: str) -> str:
    """Normalize CSS token values for verbatim comparison across stylesheets."""
    collapsed = re.sub(r"\s+", " ", value.strip()).lower()
    collapsed = re.sub(r"\s*,\s*", ", ", collapsed)
    if re.fullmatch(r"#[0-9a-f]{3}|#[0-9a-f]{6}", collapsed):
        return norm_hex(collapsed).lower()
    return collapsed


def to_px(amount: float, unit: str) -> float:
    """Convert px, rem, or pt measurements into CSS px."""
    u = unit.lower()
    if u == "rem":
        return amount * 16.0
    if u == "pt":
        return amount * (96.0 / 72.0)
    return amount


def iter_css_blocks(css_text: str) -> list[tuple[str, str]]:
    """Return top-level (selector, body) blocks after stripping CSS comments."""
    cleaned = CSS_COMMENT_RE.sub("", css_text)
    blocks: list[tuple[str, str]] = []
    i = 0
    n = len(cleaned)
    while i < n:
        brace = cleaned.find("{", i)
        if brace == -1:
            break
        selector = cleaned[i:brace].strip()
        depth = 1
        j = brace + 1
        while j < n and depth > 0:
            if cleaned[j] == "{":
                depth += 1
            elif cleaned[j] == "}":
                depth -= 1
            j += 1
        body = cleaned[brace + 1 : j - 1]
        blocks.append((selector, body))
        i = j
    return blocks


def flatten_css_rules(css_text: str) -> list[tuple[str, str]]:
    """Return leaf (selector, declarations) CSS rules, descending into @media/@supports."""
    result: list[tuple[str, str]] = []
    for selector, body in iter_css_blocks(css_text):
        sel_norm = re.sub(r"\s+", " ", selector.strip())
        if sel_norm.startswith(("@media", "@supports", "@layer")):
            result.extend(flatten_css_rules(body))
        elif sel_norm.startswith("@keyframes") or sel_norm.startswith("@font-face"):
            continue
        else:
            result.append((sel_norm, body))
    return result


def parse_declarations(body: str, prefix: str = "") -> dict[str, str]:
    """Parse CSS custom property declarations from a block body."""
    tokens: dict[str, str] = {}
    for name, value in DECL_RE.findall(body):
        if name.startswith(prefix):
            tokens[name] = norm_css_value(value)
    return tokens


def extract_globals_tokens(
    css_path: Path = GLOBALS_CSS,
) -> tuple[dict[str, str], dict[str, str], dict[str, str], set[str]]:
    """Extract @theme --color-*, :root --role-*, high-contrast --role-*, and hex palette."""
    text = css_path.read_text(encoding="utf-8")
    theme_colors: dict[str, str] = {}
    root_roles: dict[str, str] = {}
    high_roles: dict[str, str] = {}

    for selector, body in iter_css_blocks(text):
        sel = re.sub(r"\s+", " ", selector.strip())
        if sel == "@theme":
            theme_colors.update(parse_declarations(body, "--color-"))
        elif sel == ":root":
            root_roles.update(parse_declarations(body, "--role-"))
        elif re.fullmatch(r":root\[data-contrast=['\"]high['\"]\]", sel):
            high_roles.update(parse_declarations(body, "--role-"))

    palette = {norm_hex(h) for h in HEX_RE.findall(text)}
    return theme_colors, root_roles, high_roles, palette


def load_rules(copy_rules_path: Path = COPY_RULES) -> list[dict]:
    """Load banned copy rules from scripts/design/copy-rules.json."""
    if not copy_rules_path.exists():
        return []
    return json.loads(copy_rules_path.read_text(encoding="utf-8")).get("banned", [])


def extract_embedded_tokens(style_text: str) -> tuple[dict[str, str], dict[str, str]]:
    """Extract embedded :root and :root[data-contrast='high'] custom properties."""
    root_tokens: dict[str, str] = {}
    high_tokens: dict[str, str] = {}
    for selector, body in flatten_css_rules(style_text):
        for part in selector.split(","):
            sel = part.strip()
            if sel == ":root":
                root_tokens.update(parse_declarations(body, "--"))
            elif re.fullmatch(r":root\[data-contrast=['\"]high['\"]\]", sel):
                high_tokens.update(parse_declarations(body, "--"))
    return root_tokens, high_tokens


def verify_token_parity(
    rel: Path,
    style_text: str,
    theme_colors: dict[str, str],
    root_roles: dict[str, str],
    high_roles: dict[str, str],
) -> list[str]:
    """Verify embedded HTML CSS tokens match globals.css verbatim for AA and AAA."""
    errors: list[str] = []
    root_tokens, high_tokens = extract_embedded_tokens(style_text)
    expected_root = {**theme_colors, **root_roles}

    if not root_tokens:
        errors.append(f"{rel}: missing embedded :root token block matching globals.css")
    else:
        for key, expected in sorted(expected_root.items()):
            actual = root_tokens.get(key)
            if actual is None:
                errors.append(f"{rel}: missing :root token {key} (expected {expected})")
            elif actual != expected:
                errors.append(f"{rel}: token {key} is '{actual}', expected '{expected}'")

    if not high_tokens:
        errors.append(
            f"{rel}: missing embedded :root[data-contrast='high'] token block matching globals.css"
        )
    else:
        for key, expected in sorted(high_roles.items()):
            actual = high_tokens.get(key)
            if actual is None:
                errors.append(
                    f"{rel}: missing high-contrast token {key} (expected {expected})"
                )
            elif actual != expected:
                errors.append(
                    f"{rel}: high-contrast token {key} is '{actual}', expected '{expected}'"
                )

    return errors


def _simple_selector_matches(
    simple: str,
    tag: str,
    classes: set[str],
    attrs: dict[str, str],
) -> bool:
    """Match a simple compound selector (tag, .class, [role='button'])."""
    s = simple.strip()
    if not s or ":" in s:
        return False
    tag_match = re.match(r"^[a-zA-Z][a-zA-Z0-9-]*", s)
    if tag_match and tag_match.group(0).lower() != tag:
        return False
    for cls in re.findall(r"\.([A-Za-z0-9_-]+)", s):
        if cls not in classes:
            return False
    for attr_name, attr_val in re.findall(
        r"""\[([a-zA-Z0-9_-]+)(?:=['"]?([^'"\]]+)['"]?)?\]""",
        s,
    ):
        actual = attrs.get(attr_name.lower())
        if actual is None:
            return False
        if attr_val is not None and actual != attr_val:
            return False
    return bool(tag_match or re.search(r"\.|\[", s))


def _selector_matches_chain(
    selector: str,
    chain: list[tuple[str, set[str], dict[str, str]]],
) -> bool:
    """Match a single CSS selector (including descendant combinators) against an element stack."""
    tokens = [t for t in selector.strip().split() if t]
    if not tokens or not chain:
        return False
    target_tag, target_classes, target_attrs = chain[-1]
    if not _simple_selector_matches(tokens[-1], target_tag, target_classes, target_attrs):
        return False
    if len(tokens) == 1:
        return True
    idx = len(tokens) - 2
    for anc_tag, anc_classes, anc_attrs in reversed(chain[:-1]):
        if _simple_selector_matches(tokens[idx], anc_tag, anc_classes, anc_attrs):
            idx -= 1
            if idx < 0:
                return True
    return False


class DesignHTMLInspector(HTMLParser):
    """Inspect HTML boards for off-token colours, micro-type, <48px controls, and text."""

    def __init__(
        self,
        rel: Path,
        palette: set[str],
        height_rules: list[tuple[str, dict[str, float]]],
    ) -> None:
        super().__init__(convert_charrefs=True)
        self.rel = rel
        self.palette = palette
        self.height_rules = height_rules
        self.errors: list[str] = []
        self.text_chunks: list[str] = []
        self._skip_depth = 0
        self._stack: list[tuple[str, set[str], dict[str, str]]] = []

    def _check_inline_style(self, tag: str, style_val: str) -> dict[str, float]:
        inline_heights: dict[str, float] = {}
        for prop_val in CSS_PROP_HEX_RE.findall(style_val):
            for hex_hit in HEX_RE.findall(prop_val):
                h = norm_hex(hex_hit)
                if h in self.palette:
                    continue
                if h in ILLUSTRATION_ONLY and tag == "stop":
                    continue
                self.errors.append(
                    f"{self.rel}: off-token colour {h} in inline style on <{tag}>; use a globals.css token"
                )
        for amount_s, unit in FONT_SIZE_RE.findall(style_val):
            px = to_px(float(amount_s), unit)
            if px < 12:
                self.errors.append(
                    f"{self.rel}: inline font-size {amount_s}{unit} ({px:g}px) on <{tag}>; minimum is 12px"
                )
        for prop, amount_s, unit in HEIGHT_DECL_RE.findall(style_val):
            inline_heights[prop.lower()] = to_px(float(amount_s), unit)
        return inline_heights

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        classes = {c for c in attr_map.get("class", "").split() if c}
        self._stack.append((t, classes, attr_map))

        if t in ("style", "script"):
            self._skip_depth += 1

        for attr_name in COLOR_ATTRS:
            val = attr_map.get(attr_name, "").strip()
            if val.startswith("#"):
                h = norm_hex(val)
                if h in self.palette:
                    continue
                if h in ILLUSTRATION_ONLY and t == "stop" and attr_name == "stop-color":
                    continue
                self.errors.append(
                    f"{self.rel}: off-token colour {h} on <{t}> ({attr_name}); use a globals.css token"
                )

        if "font-size" in attr_map:
            raw_fs = attr_map["font-size"].strip()
            m = re.fullmatch(r"([0-9.]+)\s*(px|rem|pt)?", raw_fs, re.IGNORECASE)
            if m:
                px = to_px(float(m.group(1)), m.group(2) or "px")
                if px < 12:
                    self.errors.append(
                        f"{self.rel}: font-size {raw_fs} ({px:g}px) on <{t}>; minimum is 12px"
                    )

        inline_heights: dict[str, float] = {}
        if "style" in attr_map:
            inline_heights = self._check_inline_style(t, attr_map["style"])

        is_interactive = t == "button" or "btn" in classes or attr_map.get("role") == "button"
        if is_interactive:
            resolved: dict[str, float] = {}
            for sel, heights in self.height_rules:
                if _selector_matches_chain(sel, self._stack):
                    resolved.update(heights)
            resolved.update(inline_heights)
            effective = max(resolved.get("min-height", 0.0), resolved.get("height", 0.0))
            if not resolved:
                self.errors.append(
                    f"{self.rel}: interactive <{t}> missing height or min-height >= 48px"
                )
            elif effective < 48.0:
                self.errors.append(
                    f"{self.rel}: interactive <{t}> is {effective:g}px tall; minimum is 48px"
                )

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("style", "script") and self._skip_depth > 0:
            self._skip_depth -= 1
        while self._stack:
            popped = self._stack.pop()
            if popped[0] == t:
                break

    def handle_data(self, data: str) -> None:
        if self._skip_depth == 0:
            self.text_chunks.append(data)


def collect_css_height_rules(style_text: str) -> list[tuple[str, dict[str, float]]]:
    """Collect height and min-height declarations per selector from stylesheet text."""
    rules: list[tuple[str, dict[str, float]]] = []
    for selector, body in flatten_css_rules(style_text):
        heights: dict[str, float] = {}
        for prop, amount_s, unit in HEIGHT_DECL_RE.findall(body):
            heights[prop.lower()] = to_px(float(amount_s), unit)
        if not heights:
            continue
        for part in selector.split(","):
            sel = part.strip()
            if sel:
                rules.append((sel, heights))
    return rules


def check_css_colours_and_fonts(
    rel: Path,
    style_text: str,
    palette: set[str],
) -> list[str]:
    """Check stylesheet property values for off-token hex colours and font-size < 12px."""
    errors: list[str] = []
    cleaned = CSS_COMMENT_RE.sub("", style_text)
    for selector, body in flatten_css_rules(cleaned):
        for prop_val in CSS_PROP_HEX_RE.findall(body):
            for hex_hit in HEX_RE.findall(prop_val):
                h = norm_hex(hex_hit)
                if h not in palette:
                    errors.append(
                        f"{rel}: off-token colour {h} in CSS rule '{selector}'; use a globals.css token"
                    )
        for amount_s, unit in FONT_SIZE_RE.findall(body):
            px = to_px(float(amount_s), unit)
            if px < 12:
                errors.append(
                    f"{rel}: CSS font-size {amount_s}{unit} ({px:g}px) in '{selector}'; minimum is 12px"
                )
    return errors


def check_copy_rules(path: Path, rel: Path, text: str, rules: list[dict]) -> list[str]:
    """Enforce copy-rules.json banned phrases scoped to design/svg."""
    errors: list[str] = []
    for rule in rules:
        scope = rule.get("scope", ["design"])
        if "design" not in scope and "svg" not in scope:
            continue
        files = rule.get("files")
        if files and path.name not in files:
            continue
        if rule["phrase"] in text:
            errors.append(
                f"{rel}: banned copy '{rule['phrase']}' ({rule.get('why', 'see copy-rules.json')})"
            )
    return errors


def check_html_file(
    path: Path,
    theme_colors: dict[str, str],
    root_roles: dict[str, str],
    high_roles: dict[str, str],
    palette: set[str],
    rules: list[dict],
) -> tuple[list[str], list[str]]:
    """Run token parity, colour, typography, 48px target, and copy checks on an HTML board."""
    rel = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
    raw = path.read_text(encoding="utf-8")
    styles = "\n".join(STYLE_BLOCK_RE.findall(raw))
    errors: list[str] = []
    warnings: list[str] = []

    errors.extend(verify_token_parity(rel, styles, theme_colors, root_roles, high_roles))
    errors.extend(check_css_colours_and_fonts(rel, styles, palette))

    height_rules = collect_css_height_rules(styles)
    inspector = DesignHTMLInspector(rel, palette, height_rules)
    inspector.feed(raw)
    inspector.close()
    errors.extend(inspector.errors)

    plain = " ".join(inspector.text_chunks)
    errors.extend(check_copy_rules(path, rel, plain, rules))
    return errors, warnings


def _iter_mermaid_node_labels(line: str):
    """Yield (node_id, opener, label, closer) for Mermaid flowchart node declarations."""
    i = 0
    n = len(line)
    while i < n:
        ch = line[i]
        if ch.isalnum() or ch == "_":
            if i > 0 and (line[i - 1].isalnum() or line[i - 1] in ("_", "-")):
                i += 1
                continue
            start = i
            while i < n and (line[i].isalnum() or line[i] == "_"):
                i += 1
            node_id = line[start:i]
            matched_pair = None
            for opener, closer in LABEL_PAIR_OPENERS:
                if line.startswith(opener, i):
                    matched_pair = (opener, closer)
                    break
            if matched_pair is None:
                continue
            opener, closer = matched_pair
            label_start = i + len(opener)
            j = label_start
            in_quotes = False
            while j < n:
                if line[j] == '"' and (j == 0 or line[j - 1] != "\\"):
                    in_quotes = not in_quotes
                    j += 1
                    continue
                if not in_quotes and line.startswith(closer, j):
                    label = line[label_start:j]
                    yield node_id, opener, label, closer
                    i = j + len(closer)
                    break
                j += 1
            else:
                i = label_start
        else:
            i += 1


def _find_unquoted_label_delims(label: str) -> bool:
    """Return True if a Mermaid node label contains unquoted parentheses or brackets."""
    stripped = label.strip()
    if stripped.startswith('"') and stripped.endswith('"') and len(stripped) >= 2:
        inner = stripped[1:-1]
        return False if '"' not in inner else True
    return any(ch in stripped for ch in ("(", ")", "[", "]"))


def lint_mermaid_block(block: str, rel: Path, block_index: int) -> list[str]:
    """Lint a single Mermaid fenced block without external dependencies."""
    errors: list[str] = []
    lines = [
        line.strip()
        for line in block.splitlines()
        if line.strip() and not line.strip().startswith("%%")
    ]
    if not lines:
        return [f"{rel}: mermaid block #{block_index} is empty"]

    header = lines[0]
    diagram_kind = header.split()[0]
    if diagram_kind not in SUPPORTED_MERMAID_HEADERS:
        return [
            f"{rel}: mermaid block #{block_index} uses unsupported type '{diagram_kind}'; "
            f"expected one of {', '.join(SUPPORTED_MERMAID_HEADERS)}"
        ]

    is_sequence = diagram_kind == "sequenceDiagram"
    is_flow = diagram_kind in ("flowchart", "graph")

    block_depth = 0
    for offset, line in enumerate(lines[1:], start=2):
        first_word = line.split()[0]
        if first_word == "subgraph" or (is_sequence and first_word in SEQ_BLOCK_OPENERS):
            block_depth += 1
            continue
        if first_word == "end":
            if block_depth == 0:
                errors.append(
                    f"{rel}: mermaid block #{block_index} line {offset} has unmatched 'end'"
                )
            else:
                block_depth -= 1
            continue

        if is_flow:
            if line.startswith(FLOW_SKIP_PREFIXES):
                continue
            sanitized = EDGE_PIPE_RE.sub("", line)
            for node_id, opener, label, closer in _iter_mermaid_node_labels(sanitized):
                if _find_unquoted_label_delims(label):
                    errors.append(
                        f"{rel}: mermaid block #{block_index} node '{node_id}' has unquoted "
                        f"parentheses/brackets in label {opener}{label}{closer}; wrap label in double quotes"
                    )

    if block_depth != 0:
        errors.append(
            f"{rel}: mermaid block #{block_index} has {block_depth} unclosed block(s) (missing 'end')"
        )
    return errors


def check_markdown_file(path: Path, rules: list[dict]) -> tuple[list[str], list[str]]:
    """Verify balanced fences, valid Mermaid blocks, and banned copy rules in a journey doc."""
    rel = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
    raw = path.read_text(encoding="utf-8")
    errors: list[str] = []
    warnings: list[str] = []

    in_fence = False
    fence_lang = ""
    fence_lines: list[str] = []
    mermaid_blocks: list[str] = []

    for line in raw.splitlines():
        m = FENCE_RE.match(line)
        if m:
            lang = m.group(1).lower()
            if not in_fence:
                in_fence = True
                fence_lang = lang
                fence_lines = []
            else:
                if fence_lang == "mermaid":
                    mermaid_blocks.append("\n".join(fence_lines))
                in_fence = False
                fence_lang = ""
                fence_lines = []
        elif in_fence:
            fence_lines.append(line)

    if in_fence:
        errors.append(f"{rel}: unbalanced code fence (missing closing ```)")

    if not mermaid_blocks:
        errors.append(f"{rel}: missing required ```mermaid fenced block")
    else:
        for idx, block in enumerate(mermaid_blocks, start=1):
            errors.extend(lint_mermaid_block(block, rel, idx))

    errors.extend(check_copy_rules(path, rel, raw, rules))
    return errors, warnings


def discover_default_files() -> list[Path]:
    """Return the canonical list of live HTML boards and Markdown journey docs."""
    foundational = sorted(VISUAL_LANGUAGE_DIR.glob("0[1-4]-*.html"))
    suite_htmls = sorted(DESIGNS_DIR.glob("*.html"))
    journeys = sorted(DESIGNS_DIR.glob("*-journeys.md"))
    return foundational + suite_htmls + journeys


def check_reference_index(files: list[Path]) -> list[str]:
    """Ensure every live HTML board and journey doc is indexed in visual-language-reference.md."""
    if not VISUAL_LANGUAGE_REFERENCE.is_file():
        return [f"{VISUAL_LANGUAGE_REFERENCE.relative_to(ROOT)}: missing visual language reference"]
    ref_text = VISUAL_LANGUAGE_REFERENCE.read_text(encoding="utf-8")
    errors: list[str] = []
    for f in files:
        if f.name not in ref_text:
            rel = f.relative_to(ROOT) if f.is_relative_to(ROOT) else f
            errors.append(
                f"{rel}: not referenced in docs/design/visual-language-reference.md"
            )
    return errors


def check_no_stray_svgs() -> list[str]:
    """Fail if any retired .svg file remains under docs/design/visual-language/."""
    strays = sorted(VISUAL_LANGUAGE_DIR.rglob("*.svg"))
    return [
        f"{p.relative_to(ROOT)}: retired SVG file remains; migrate to HTML/Mermaid and delete"
        for p in strays
    ]


def main(argv: list[str]) -> int:
    """CLI entry point for WFS design checks."""
    raw_args = list(argv)
    using_default = not raw_args
    files = [Path(a).resolve() for a in raw_args] if raw_args else discover_default_files()

    theme_colors, root_roles, high_roles, palette = extract_globals_tokens()
    rules = load_rules()
    all_errors: list[str] = []
    all_warnings: list[str] = []

    if using_default:
        all_errors.extend(check_reference_index(files))
        all_errors.extend(check_no_stray_svgs())

    for f in files:
        rel = f.relative_to(ROOT) if f.is_relative_to(ROOT) else f
        if not f.is_file():
            all_errors.append(f"{rel}: file not found")
            continue
        if f.suffix.lower() == ".html":
            e, w = check_html_file(f, theme_colors, root_roles, high_roles, palette, rules)
        elif f.suffix.lower() == ".md":
            e, w = check_markdown_file(f, rules)
        else:
            all_errors.append(f"{rel}: unsupported design file type '{f.suffix}'")
            continue
        all_errors.extend(e)
        all_warnings.extend(w)

    for w in all_warnings:
        print(f"warning: {w}")
    for e in all_errors:
        print(f"error: {e}")
    print(
        f"design:check — {len(files)} file(s), {len(all_errors)} error(s), "
        f"{len(all_warnings)} warning(s)"
    )
    return 1 if all_errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
