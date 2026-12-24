"""Verify skill/prompt frontmatter, Markdown links, cited code symbols, and design artifact contracts."""
from __future__ import annotations

import contextlib
import importlib.util
import io
from pathlib import Path
import re
import sys
import tempfile
import unittest
from unittest import mock

import yaml

ROOT = Path(__file__).resolve().parents[3]
SCRIPTS_AGENT = ROOT / "scripts/agent"
SCRIPTS_DESIGN = ROOT / "scripts/design"
if str(SCRIPTS_AGENT) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_AGENT))

import finish  # noqa: E402


class _UniqueKeyLoader(yaml.SafeLoader):
    pass


def _construct_mapping_no_duplicates(loader, node, deep=False):
    mapping = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        if key in mapping:
            raise yaml.constructor.ConstructorError(
                "while constructing a mapping",
                node.start_mark,
                f"found duplicate key {key!r}",
                key_node.start_mark,
            )
        mapping[key] = loader.construct_object(value_node, deep=deep)
    return mapping


_UniqueKeyLoader.add_constructor(
    yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG,
    _construct_mapping_no_duplicates,
)


def _load_check_designs():
    spec = importlib.util.spec_from_file_location("check_designs", SCRIPTS_DESIGN / "check_designs.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _parse_frontmatter(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    if not text.startswith("---\n"):
        raise AssertionError(f"{path.relative_to(ROOT)}: missing opening '---' frontmatter block")
    end = text.find("\n---\n", 4)
    if end == -1:
        if text.endswith("\n---"):
            end = len(text) - 4
        else:
            raise AssertionError(f"{path.relative_to(ROOT)}: missing closing '---' frontmatter block")
    data = yaml.load(text[4:end], Loader=_UniqueKeyLoader)
    if not isinstance(data, dict):
        raise AssertionError(f"{path.relative_to(ROOT)}: frontmatter must parse to a mapping")
    return data


def _resolved_relative_links(md_path: Path) -> list[tuple[str, Path]]:
    text = md_path.read_text(encoding="utf-8")
    resolved = []
    for raw_link in finish.markdown_links(text):
        if raw_link.startswith(("#", "/")) or re.match(r"^(?:https?://|mailto:)", raw_link):
            continue
        target = raw_link.split("#", 1)[0]
        if not target:
            continue
        resolved.append((raw_link, (md_path.parent / target).resolve()))
    return resolved


class SkillIntegrityTests(unittest.TestCase):
    def test_skill_and_prompt_frontmatter_is_valid(self):
        skill_files = sorted((ROOT / ".agents/skills").glob("*/SKILL.md"))
        prompt_files = sorted(
            p for p in (ROOT / ".agents/prompts").glob("*.md")
            if p.name not in {"README.md", "review-context.md"}
        )
        self.assertGreater(len(skill_files), 0)
        self.assertGreater(len(prompt_files), 0)

        for md_path in [*skill_files, *prompt_files]:
            with self.subTest(path=md_path.relative_to(ROOT).as_posix()):
                data = _parse_frontmatter(md_path)
                name = data.get("name")
                description = data.get("description")
                self.assertIsInstance(name, str)
                self.assertTrue(name.strip(), f"{md_path}: 'name' must be non-empty")
                self.assertIsInstance(description, str)
                self.assertTrue(description.strip(), f"{md_path}: 'description' must be non-empty")

    def test_skills_and_prompts_are_indexed_in_readmes(self):
        skills_readme = ROOT / ".agents/skills/README.md"
        skill_targets = {target for _, target in _resolved_relative_links(skills_readme)}
        for skill_dir in sorted((ROOT / ".agents/skills").iterdir()):
            if not skill_dir.is_dir() or skill_dir.name.startswith("openspec"):
                continue
            skill_md = (skill_dir / "SKILL.md").resolve()
            with self.subTest(skill=skill_dir.name):
                self.assertTrue(
                    skill_md in skill_targets or skill_dir.resolve() in skill_targets,
                    f"{skill_dir.name} is not linked in .agents/skills/README.md",
                )

        prompts_readme = ROOT / ".agents/prompts/README.md"
        prompt_targets = {target for _, target in _resolved_relative_links(prompts_readme)}
        for prompt_md in sorted((ROOT / ".agents/prompts").glob("*.md")):
            if prompt_md.name in {"README.md", "review-context.md"}:
                continue
            with self.subTest(prompt=prompt_md.name):
                self.assertIn(
                    prompt_md.resolve(),
                    prompt_targets,
                    f"{prompt_md.name} is not linked in .agents/prompts/README.md",
                )

    def test_all_relative_markdown_links_in_agent_docs_resolve(self):
        md_files = [
            ROOT / "AGENT.md",
            *sorted((ROOT / ".agents/adapters").glob("*.md")),
            *sorted((ROOT / ".agents/core").glob("*.md")),
            *sorted((ROOT / ".agents/prompts").glob("*.md")),
        ]
        for skill_dir in sorted((ROOT / ".agents/skills").iterdir()):
            if skill_dir.is_dir() and not skill_dir.name.startswith("openspec"):
                md_files.extend(sorted(skill_dir.rglob("*.md")))

        for md_path in md_files:
            for raw_link, target in _resolved_relative_links(md_path):
                with self.subTest(file=md_path.relative_to(ROOT).as_posix(), link=raw_link):
                    self.assertTrue(
                        target.exists(),
                        f"Broken relative link {raw_link!r} in {md_path.relative_to(ROOT)}",
                    )

    def test_cited_code_symbols_exist_in_source_and_database_skill_is_accurate(self):
        contracts_dir = ROOT / "api/src/RecipeApi.Tests/Contracts"
        for filename in (
            "WorkflowDefinitionValidationTests.cs",
            "OpenApiDocumentParityTests.cs",
            "SchemaParityTests.cs",
            "SseEventContractTests.cs",
        ):
            with self.subTest(contract_test=filename):
                self.assertTrue((contracts_dir / filename).is_file())

        di_file = ROOT / "api/src/RecipeApi/Infrastructure/DependencyInjection/WorkflowServiceCollectionExtensions.cs"
        self.assertIn("DemoBypassProcessorNames", di_file.read_text(encoding="utf-8"))

        snapshot_file = ROOT / "api/src/RecipeApi/Services/Recovery/RecoveryDemoBaselineCoordinator.cs"
        self.assertIn(" DemoDispositions =", snapshot_file.read_text(encoding="utf-8"))

        db_skill = (ROOT / ".agents/skills/database/SKILL.md").read_text(encoding="utf-8")
        self.assertIn("RecoveryDemoBaselineCoordinator.DemoDispositions", db_skill)

    def test_design_artifacts_indexed_and_check_designs_enforces_contracts(self):
        check_designs = _load_check_designs()
        reference_md = ROOT / "docs/design/visual-language-reference.md"
        ref_text = reference_md.read_text(encoding="utf-8")
        live_artifacts = check_designs.discover_default_files()
        self.assertEqual(len(live_artifacts), 21)
        for artifact in live_artifacts:
            with self.subTest(artifact=artifact.name):
                self.assertIn(
                    artifact.name,
                    ref_text,
                    f"{artifact.name} is not indexed in docs/design/visual-language-reference.md",
                )

        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(check_designs.main([]), 0)

        globals_text = (ROOT / "pwa/src/app/globals.css").read_text(encoding="utf-8")
        theme_colors, root_roles, high_roles, _ = check_designs.extract_globals_tokens(
            ROOT / "pwa/src/app/globals.css"
        )
        root_block = "\n".join(f"  {k}: {v};" for k, v in {**theme_colors, **root_roles}.items())
        high_block = "\n".join(f"  {k}: {v};" for k, v in high_roles.items())
        valid_style = (
            f":root {{\n{root_block}\n}}\n"
            f":root[data-contrast='high'] {{\n{high_block}\n}}\n"
            "button { min-height: 48px; }\n"
        )

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            vl_dir = root / "docs/design/visual-language"
            designs_dir = vl_dir / "designs"
            designs_dir.mkdir(parents=True)
            (root / "pwa/src/app").mkdir(parents=True)
            (root / "pwa/src/app/globals.css").write_text(globals_text, encoding="utf-8")
            temp_ref = root / "docs/design/visual-language-reference.md"
            temp_ref.write_text(
                "# Ref\n- [Indexed](visual-language/01-foundations-roles-and-type.html)\n",
                encoding="utf-8",
            )

            valid_html = vl_dir / "01-foundations-roles-and-type.html"
            valid_html.write_text(
                f"<html><head><style>{valid_style}</style></head>"
                "<body><button>Ok</button>"
                '<svg><linearGradient><stop stop-color="#D97E54"/></linearGradient></svg>'
                "</body></html>",
                encoding="utf-8",
            )
            missing_token_html = designs_dir / "missing-token-suite.html"
            missing_token_html.write_text(
                "<html><head><style>:root { --color-cream: #fdfcf0; } button { min-height: 48px; }</style></head>"
                "<body><button>Ok</button></body></html>",
                encoding="utf-8",
            )
            off_token_html = designs_dir / "off-token-suite.html"
            off_token_html.write_text(
                f"<html><head><style>{valid_style} .bad {{ color: #123456; }}</style></head>"
                "<body><button>Ok</button></body></html>",
                encoding="utf-8",
            )
            tiny_font_html = designs_dir / "tiny-font-suite.html"
            tiny_font_html.write_text(
                f"<html><head><style>{valid_style} .tiny {{ font-size: 11px; }}</style></head>"
                "<body><p class='tiny'>x</p></body></html>",
                encoding="utf-8",
            )
            small_btn_html = designs_dir / "small-btn-suite.html"
            small_btn_html.write_text(
                f"<html><head><style>{valid_style} .small {{ min-height: 40px; }}</style></head>"
                "<body><button class='small'>x</button></body></html>",
                encoding="utf-8",
            )
            bad_mermaid_unquoted = designs_dir / "unquoted-journeys.md"
            bad_mermaid_unquoted.write_text(
                "```mermaid\nflowchart LR\n  A[Label (oops)] --> B[Done]\n```\n",
                encoding="utf-8",
            )
            bad_mermaid_unbalanced = designs_dir / "unbalanced-journeys.md"
            bad_mermaid_unbalanced.write_text(
                "```mermaid\nflowchart LR\n  subgraph One\n  A[Start]\n```\n",
                encoding="utf-8",
            )
            valid_mermaid = designs_dir / "good-journeys.md"
            valid_mermaid.write_text(
                '```mermaid\nflowchart LR\n  subgraph One\n  A["Label (ok)"] --> B[Done]\n  end\n```\n',
                encoding="utf-8",
            )

            with mock.patch.object(check_designs, "ROOT", root), \
                 mock.patch.object(check_designs, "VISUAL_LANGUAGE_DIR", vl_dir), \
                 mock.patch.object(check_designs, "DESIGNS_DIR", designs_dir), \
                 mock.patch.object(check_designs, "VISUAL_LANGUAGE_REFERENCE", temp_ref), \
                 mock.patch.object(check_designs, "GLOBALS_CSS", root / "pwa/src/app/globals.css"), \
                 contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(check_designs.main([str(valid_html)]), 0)
                self.assertEqual(check_designs.main([str(missing_token_html)]), 1)
                self.assertEqual(check_designs.main([str(off_token_html)]), 1)
                self.assertEqual(check_designs.main([str(tiny_font_html)]), 1)
                self.assertEqual(check_designs.main([str(small_btn_html)]), 1)
                self.assertEqual(check_designs.main([str(bad_mermaid_unquoted)]), 1)
                self.assertEqual(check_designs.main([str(bad_mermaid_unbalanced)]), 1)
                self.assertEqual(check_designs.main([str(valid_mermaid)]), 0)

                stray_svg = designs_dir / "stray.svg"
                stray_svg.write_text('<svg xmlns="http://www.w3.org/2000/svg"/>', encoding="utf-8")
                temp_ref.write_text(
                    "# Ref\n"
                    "- 01-foundations-roles-and-type.html\n"
                    "- good-journeys.md\n",
                    encoding="utf-8",
                )
                for p in (missing_token_html, off_token_html, tiny_font_html, small_btn_html, bad_mermaid_unquoted, bad_mermaid_unbalanced):
                    p.unlink()
                self.assertEqual(check_designs.main([]), 1)
                stray_svg.unlink()
                self.assertEqual(check_designs.main([]), 0)

    def test_check_stale_boards_detects_owned_changes(self):
        spec = importlib.util.spec_from_file_location("check_stale_boards", SCRIPTS_DESIGN / "check_stale_boards.py")
        stale_mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(stale_mod)
        board_map = {
            "docs/design/visual-language/designs/cooks-mode-journeys.md": [
                "pwa/src/components/planner/CooksMode.tsx",
                "pwa/src/components/planner/cooks-mode/**",
            ]
        }
        flagged = stale_mod.find_affected_boards(
            ["pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx"],
            board_map,
        )
        self.assertIn("docs/design/visual-language/designs/cooks-mode-journeys.md", flagged)

        cleared = stale_mod.find_affected_boards(
            [
                "pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx",
                "docs/design/visual-language/designs/cooks-mode-journeys.md",
            ],
            board_map,
        )
        self.assertEqual(cleared, {})


if __name__ == "__main__":
    unittest.main()
