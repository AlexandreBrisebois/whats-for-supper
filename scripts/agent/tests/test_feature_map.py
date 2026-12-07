"""Verify deterministic user-facing feature-map generation and fail-closed spec coverage."""

from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import feature_map  # noqa: E402


MINI_CATALOG: dict[str, tuple[str, str, str, str, tuple[str, ...]]] = {
    "tonight-meal-decisions": (
        "tonight-and-cooking",
        "Tonight Command Center",
        "`/home`",
        "`ScheduleController`",
        ("tonight",),
    ),
    "grocery-shopping": (
        "grocery-and-vocabulary",
        "Weekly Grocery List",
        "`GroceryList.tsx`",
        "`GroceryRecomputeService`",
        ("planning", "household"),
    ),
}


def seed_specs(root: Path, names: dict[str, str]) -> None:
    for cap, purpose in names.items():
        spec_file = root / "openspec/specs" / cap / "spec.md"
        spec_file.parent.mkdir(parents=True, exist_ok=True)
        spec_file.write_text(
            f"# {cap} Specification\n\n## Purpose\n\n{purpose}\n",
            encoding="utf-8",
        )


class FeatureMapTests(unittest.TestCase):
    def test_repository_feature_map_is_current_and_covers_all_specs(self):
        self.assertEqual(feature_map.sync(feature_map.ROOT, check=True), [])
        rendered = (feature_map.ROOT / feature_map.OUTPUT_REL).read_text(encoding="utf-8")
        for expected in (
            "## Quick Journey Index",
            "`tonight-meal-decisions`",
            "`grocery-shopping`",
            "`HostingController`",
            "ontology.md",
            "route-map.md",
        ):
            self.assertIn(expected, rendered)

    def test_fails_closed_on_unassigned_or_stale_openspec_capabilities(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            seed_specs(
                root,
                {
                    "tonight-meal-decisions": "Help households decide supper tonight.",
                    "grocery-shopping": "Derive weekly shopping rows.",
                    "brand-new-capability": "Unmapped capability added without catalog entry.",
                },
            )
            problems = feature_map.sync(root, check=True, catalog=MINI_CATALOG)
            self.assertEqual(len(problems), 1)
            self.assertIn("Unassigned OpenSpec capabilities: brand-new-capability", problems[0])

    def test_check_detects_missing_and_stale_files_and_ignores_draft_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            seed_specs(
                root,
                {
                    "tonight-meal-decisions": "Help households decide supper tonight.",
                    "grocery-shopping": "Derive weekly shopping rows.",
                },
            )
            self.assertEqual(
                feature_map.sync(root, check=True, catalog=MINI_CATALOG),
                ["docs/generated/feature-map.md is missing"],
            )
            self.assertEqual(
                len(feature_map.sync(root, check=False, catalog=MINI_CATALOG)), 1
            )
            self.assertEqual(feature_map.sync(root, check=True, catalog=MINI_CATALOG), [])

            # Adding an in-flight draft under openspec/changes/ never invalidates feature-map.md
            draft = root / "openspec/changes/parallel-agent-draft/proposal.md"
            draft.parent.mkdir(parents=True)
            draft.write_text("# Proposal\n\nWork in progress by another agent.\n", encoding="utf-8")
            self.assertEqual(feature_map.sync(root, check=True, catalog=MINI_CATALOG), [])
            self.assertEqual(
                feature_map.list_active_changes(root),
                [("parallel-agent-draft", "Work in progress by another agent.")],
            )

            # Changing a canonical spec's Purpose marks feature-map.md stale without writing in --check mode
            seed_specs(
                root,
                {
                    "tonight-meal-decisions": "Updated purpose sentence for tonight.",
                    "grocery-shopping": "Derive weekly shopping rows.",
                },
            )
            self.assertEqual(
                feature_map.sync(root, check=True, catalog=MINI_CATALOG),
                ["docs/generated/feature-map.md is stale"],
            )


if __name__ == "__main__":
    unittest.main()
