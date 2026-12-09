#!/usr/bin/env python3
"""Static design-contract checks for WFS design SVGs.

Checks what a renderer cannot be trusted to flag on its own:
  errors   (exit 1): XML, off-token colours, type below 12 px, banned copy
  warnings (exit 0): pill controls under 48 px, all-caps labels, overlapping text

Colour tokens are read from pwa/src/app/globals.css so the allowlist follows
the shipped palette. Banned copy lives in scripts/design/copy-rules.json; add a
rule whenever a design decision removes a phrase so it cannot creep back.

Usage: check_svgs.py [--strict-caps] [svg ...]
  Defaults to docs/design/visual-language/0[1-4]-*.svg + designs/*.svg.
"""
from __future__ import annotations

import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DESIGNS = ROOT / "docs/design/visual-language/designs"
VISUAL_LANGUAGE_REFERENCE = ROOT / "docs/design/visual-language-reference.md"
DEFAULT_FILES = [
    DESIGNS / "hosting-occasion-voting-guest-suite.svg",
    DESIGNS / "hosting-occasion-voting-suite.svg",
    DESIGNS / "hosting-occasion-voting-journeys.svg",
]
GLOBALS_CSS = ROOT / "pwa/src/app/globals.css"
COPY_RULES = Path(__file__).with_name("copy-rules.json")

# Ratcheted per-board legacy caps: counts may shrink toward zero, never grow.
# Clean hosting boards and any new boards default to 0.
LEGACY_SVG_ERROR_CAPS: dict[str, int] = {
    "capture-activity-recovery-suite.svg": 2,
    "capture-journeys.svg": 1,
    "capture-visual-design-suite.svg": 22,
    "grocery-aisle-order-suite.svg": 3,
    "hosting-occasion-voting-suite.svg": 4,
    "pass-the-phone-handoff-journeys.svg": 1,
    "pass-the-phone-handoff-suite.svg": 5,
    "pivot-recovery-sheet-suite.svg": 8,
    "planner-multi-dish-card-suite.svg": 10,
    "recipe-detail-day-picker-flow-suite.svg": 7,
    "recipe-detail-sheet-suite.svg": 8,
    "recipes-ux-suite.svg": 6,
}

LEGACY_SVG_PILL_CAPS: dict[str, int] = {
    "pass-the-phone-handoff-suite.svg": 5,
    "pivot-recovery-sheet-suite.svg": 1,
    "recipe-detail-day-picker-flow-suite.svg": 3,
    "recipe-detail-sheet-suite.svg": 1,
    "recipes-ux-suite.svg": 11,
}

# Illustration-only colours (photo placeholder gradients); allowed in <stop> only.
ILLUSTRATION_ONLY = {"#D97E54"}
NS = "{http://www.w3.org/2000/svg}"
TRANSLATE = re.compile(r"translate\(\s*([-\d.]+)[ ,]+([-\d.]+)\s*\)")
HEX = re.compile(r"#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b")


def norm(hex_value: str) -> str:
    h = hex_value.upper()
    if len(h) == 4:
        h = "#" + "".join(c * 2 for c in h[1:])
    return h


def token_palette() -> set[str]:
    return {norm(h) for h in HEX.findall(GLOBALS_CSS.read_text(encoding="utf-8"))}


def load_rules() -> list[dict]:
    if not COPY_RULES.exists():
        return []
    return json.loads(COPY_RULES.read_text(encoding="utf-8")).get("banned", [])


def text_of(el: ET.Element) -> str:
    return "".join(el.itertext()).strip()


def walk(el: ET.Element, dx: float = 0.0, dy: float = 0.0):
    """Yield (element, absolute x offset, absolute y offset) honouring <g translate>."""
    m = TRANSLATE.search(el.get("transform", "")) if el.tag == f"{NS}g" else None
    if m:
        dx, dy = dx + float(m.group(1)), dy + float(m.group(2))
    yield el, dx, dy
    for child in el:
        yield from walk(child, dx, dy)


def check(path: Path, palette: set[str], rules: list[dict]) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    rel = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
    raw = path.read_text(encoding="utf-8")
    try:
        root = ET.fromstring(raw)
    except ET.ParseError as exc:
        return [f"{rel}: not well-formed XML ({exc})"], []

    texts: list[tuple[float, float, float, str, str]] = []
    for el, dx, dy in walk(root):
        tag = el.tag.replace(NS, "")
        for attr in ("fill", "stroke", "flood-color", "stop-color"):
            value = el.get(attr, "")
            if value.startswith("#"):
                h = norm(value)
                if h in palette:
                    continue
                if h in ILLUSTRATION_ONLY and tag == "stop":
                    continue
                label = text_of(el)[:40] if tag == "text" else tag
                errors.append(f"{rel}: off-token colour {h} on <{label}> ({attr}); use a globals.css token")
        if tag == "text":
            content = text_of(el)
            size = float(el.get("font-size", "16"))
            if size < 12:
                errors.append(f"{rel}: '{content[:50]}' is {size:g}px; minimum is 12px")
            letters = re.sub(r"[^A-Za-z]", "", content)
            if len(letters) >= 10 and letters.isupper():
                warnings.append(f"{rel}: '{content[:50]}' is all caps; prefer sentence case")
            try:
                x = float(el.get("x", "0")) + dx
                y = float(el.get("y", "0")) + dy
            except ValueError:
                continue
            texts.append((x, y, size, el.get("text-anchor", "start"), content))
        if tag == "rect":
            try:
                rx = float(el.get("rx", "0"))
                h = float(el.get("height", "0"))
                w = float(el.get("width", "0"))
            except ValueError:
                continue
            # Pill controls (fully rounded, button-sized) must keep a 48 px target.
            if rx >= 20 and 60 <= w <= 420 and 0 < h < 48 and rx >= h / 2 - 1:
                errors.append(
                    f"{rel}: pill at ({float(el.get('x', 0)) + dx:g},{float(el.get('y', 0)) + dy:g}) "
                    f"is {h:g}px tall; interactive targets need >= 48px"
                )

    # Overlapping text: same anchor and x, baselines closer than the font size.
    texts.sort(key=lambda t: (t[3], round(t[0]), t[1]))
    for a, b in zip(texts, texts[1:]):
        if a[3] == b[3] and abs(a[0] - b[0]) < 1 and 0 <= b[1] - a[1] < min(a[2], b[2]) - 1:
            warnings.append(f"{rel}: text overlap near y={a[1]:g}: '{a[4][:30]}' / '{b[4][:30]}'")

    plain = " ".join(text_of(el) for el, _, _ in walk(root) if el.tag == f"{NS}text")
    for rule in rules:
        if "svg" not in rule.get("scope", ["svg"]):
            continue
        if rule.get("files") and path.name not in rule["files"]:
            continue
        if rule["phrase"] in plain:
            errors.append(f"{rel}: banned copy '{rule['phrase']}' ({rule.get('why', 'see copy-rules.json')})")
    return errors, warnings


def check_reference_index(files: list[Path]) -> list[str]:
    if not VISUAL_LANGUAGE_REFERENCE.is_file():
        return [f"{VISUAL_LANGUAGE_REFERENCE.relative_to(ROOT)}: missing visual language reference"]
    ref_text = VISUAL_LANGUAGE_REFERENCE.read_text(encoding="utf-8")
    errors: list[str] = []
    for f in files:
        if f.parent == DESIGNS and f.name not in ref_text:
            errors.append(
                f"docs/design/visual-language/designs/{f.name}: not referenced in docs/design/visual-language-reference.md"
            )
    return errors


def main(argv: list[str]) -> int:
    strict_caps = "--strict-caps" in argv
    raw_args = [a for a in argv if a != "--strict-caps"]
    using_default = not raw_args
    if raw_args:
        files = [Path(a).resolve() for a in raw_args]
    else:
        foundational = sorted(DESIGNS.parent.glob("0[1-4]-*.svg"))
        suites = sorted(DESIGNS.glob("*.svg"))
        files = foundational + suites or DEFAULT_FILES
    palette, rules = token_palette(), load_rules()
    all_errors: list[str] = []
    all_warnings: list[str] = []
    legacy_errors = 0

    if using_default or any(f.parent == DESIGNS for f in files):
        all_errors.extend(check_reference_index(files))

    for f in files:
        rel = f.relative_to(ROOT) if f.is_relative_to(ROOT) else f
        e, w = check(f, palette, rules)
        all_warnings += w
        pill_errs = [msg for msg in e if "interactive targets need >= 48px" in msg]
        other_errs = [msg for msg in e if "interactive targets need >= 48px" not in msg]

        other_cap = LEGACY_SVG_ERROR_CAPS.get(f.name, 0)
        pill_cap = LEGACY_SVG_PILL_CAPS.get(f.name, 0)
        if len(other_errs) > other_cap:
            all_errors.extend(other_errs[other_cap:])
            legacy_errors += other_cap
        else:
            legacy_errors += len(other_errs)
            if f.name in LEGACY_SVG_ERROR_CAPS and len(other_errs) < other_cap:
                msg = (
                    f"{rel}: legacy error cap ({other_cap}) exceeds actual count ({len(other_errs)}); "
                    "ratchet down in scripts/design/check_svgs.py"
                )
                (all_errors if strict_caps else all_warnings).append(msg)

        if len(pill_errs) > pill_cap:
            all_errors.extend(pill_errs[pill_cap:])
            legacy_errors += pill_cap
        else:
            legacy_errors += len(pill_errs)
            if f.name in LEGACY_SVG_PILL_CAPS and len(pill_errs) < pill_cap:
                msg = (
                    f"{rel}: legacy pill cap ({pill_cap}) exceeds actual count ({len(pill_errs)}); "
                    "ratchet down in scripts/design/check_svgs.py"
                )
                (all_errors if strict_caps else all_warnings).append(msg)

    for w in all_warnings:
        print(f"warning: {w}")
    for e in all_errors:
        print(f"error: {e}")
    print(
        f"design:check — {len(files)} file(s), {len(all_errors)} error(s), "
        f"{len(all_warnings)} warning(s), {legacy_errors} ratcheted legacy error(s)"
    )
    return 1 if all_errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
