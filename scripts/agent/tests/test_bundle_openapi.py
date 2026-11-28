"""Tests for scripts/agent/bundle_openapi.py."""

from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bundle_openapi  # noqa: E402


def _write_minimal_partials(
    root: Path,
    *,
    schema_a: str | None = None,
    schema_b: str | None = None,
    path_a: str | None = None,
    path_b: str | None = None,
) -> tuple[Path, Path]:
    spec_dir = root / "openapi"
    (spec_dir / "components").mkdir(parents=True, exist_ok=True)
    (spec_dir / "schemas").mkdir(parents=True, exist_ok=True)
    (spec_dir / "paths").mkdir(parents=True, exist_ok=True)

    (spec_dir / "base.yaml").write_text(
        "openapi: 3.1.0\n"
        "info:\n"
        "  title: Test API\n"
        "  version: 0.1.0\n",
        encoding="utf-8",
    )
    (spec_dir / "components" / "meta.yaml").write_text(
        "components:\n"
        "  parameters:\n"
        "    ItemId:\n"
        "      name: id\n"
        "      in: path\n"
        "      required: true\n"
        "      schema: { type: string }\n",
        encoding="utf-8",
    )
    (spec_dir / "schemas" / "a.yaml").write_text(
        schema_a
        if schema_a is not None
        else (
            "    # --- Section A ---\n"
            "    AlphaDto:\n"
            "      type: object\n"
            "      properties:\n"
            "        id: { type: string }\n"
        ),
        encoding="utf-8",
    )
    (spec_dir / "schemas" / "b.yaml").write_text(
        schema_b
        if schema_b is not None
        else (
            "    # --- Section B ---\n"
            "    BetaDto:\n"
            "      type: object\n"
            "      properties:\n"
            "        alpha: { $ref: '#/components/schemas/AlphaDto' }\n"
        ),
        encoding="utf-8",
    )
    (spec_dir / "paths" / "a.yaml").write_text(
        path_a
        if path_a is not None
        else (
            "  /api/alpha:\n"
            "    get:\n"
            "      operationId: getAlpha\n"
            "      responses:\n"
            "        '200':\n"
            "          description: OK\n"
            "          content: { application/json: { schema: { $ref: '#/components/schemas/AlphaDto' } } }\n"
        ),
        encoding="utf-8",
    )
    (spec_dir / "paths" / "b.yaml").write_text(
        path_b
        if path_b is not None
        else (
            "  /api/beta/{id}:\n"
            "    get:\n"
            "      operationId: getBeta\n"
            "      parameters:\n"
            "        - $ref: '#/components/parameters/ItemId'\n"
            "      responses:\n"
            "        '200':\n"
            "          description: OK\n"
            "          content: { application/json: { schema: { $ref: '#/components/schemas/BetaDto' } } }\n"
        ),
        encoding="utf-8",
    )

    manifest_path = spec_dir / "manifest.yaml"
    manifest_path.write_text(
        "base: base.yaml\n"
        "components_meta: components/meta.yaml\n"
        "schemas:\n"
        "  - schemas/a.yaml\n"
        "  - schemas/b.yaml\n"
        "paths:\n"
        "  - paths/a.yaml\n"
        "  - paths/b.yaml\n",
        encoding="utf-8",
    )
    return manifest_path, root / "openapi.yaml"


class BundleOpenApiTests(unittest.TestCase):
    def test_repo_bundle_and_check_match_byte_for_byte(self) -> None:
        self.assertEqual(bundle_openapi.main(["check"]), 0)

        with tempfile.TemporaryDirectory() as tmp_dir:
            temp_output = Path(tmp_dir) / "openapi.yaml"
            rc = bundle_openapi.main(["bundle", "--output", str(temp_output)])
            self.assertEqual(rc, 0)
            self.assertEqual(
                temp_output.read_bytes(),
                bundle_openapi.DEFAULT_OUTPUT.read_bytes(),
            )
            self.assertEqual(
                bundle_openapi.main(["check", "--output", str(temp_output)]),
                0,
            )

    def test_bundle_preserves_comments_and_flow_style_and_check_detects_stale(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_dir:
            manifest_path, output_path = _write_minimal_partials(Path(tmp_dir))

            # Missing output fails check
            self.assertEqual(
                bundle_openapi.main(
                    ["check", "--manifest", str(manifest_path), "--output", str(output_path)]
                ),
                1,
            )

            self.assertEqual(
                bundle_openapi.main(
                    ["bundle", "--manifest", str(manifest_path), "--output", str(output_path)]
                ),
                0,
            )
            bundled_text = output_path.read_text(encoding="utf-8")
            self.assertIn("    # --- Section A ---\n", bundled_text)
            self.assertIn("        id: { type: string }\n", bundled_text)
            self.assertEqual(
                bundle_openapi.main(
                    ["check", "--manifest", str(manifest_path), "--output", str(output_path)]
                ),
                0,
            )

            # Mutate output so it is stale
            output_path.write_text(bundled_text + "# stale\n", encoding="utf-8")
            self.assertEqual(
                bundle_openapi.main(
                    ["check", "--manifest", str(manifest_path), "--output", str(output_path)]
                ),
                1,
            )

    def test_rejects_duplicate_schema_key_across_and_within_partials(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_dir:
            manifest_path, output_path = _write_minimal_partials(
                Path(tmp_dir),
                schema_b=(
                    "    AlphaDto:\n"
                    "      type: object\n"
                    "    BetaDto:\n"
                    "      type: object\n"
                ),
            )
            with self.assertRaisesRegex(ValueError, "Duplicate schema key 'AlphaDto'"):
                bundle_openapi.run_bundle(manifest_path, output_path)
            self.assertFalse(output_path.exists())

        with tempfile.TemporaryDirectory() as tmp_dir:
            manifest_path, output_path = _write_minimal_partials(
                Path(tmp_dir),
                schema_a=(
                    "    AlphaDto:\n"
                    "      type: object\n"
                    "    AlphaDto:\n"
                    "      type: string\n"
                ),
            )
            with self.assertRaisesRegex(ValueError, "Duplicate YAML key 'AlphaDto'"):
                bundle_openapi.run_bundle(manifest_path, output_path)
            self.assertFalse(output_path.exists())

    def test_rejects_duplicate_path_key_across_and_within_partials(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_dir:
            manifest_path, output_path = _write_minimal_partials(
                Path(tmp_dir),
                path_b=(
                    "  /api/alpha:\n"
                    "    post:\n"
                    "      operationId: postAlpha\n"
                    "      responses:\n"
                    "        '204': { description: No Content }\n"
                ),
            )
            with self.assertRaisesRegex(ValueError, "Duplicate path key '/api/alpha'"):
                bundle_openapi.run_bundle(manifest_path, output_path)
            self.assertFalse(output_path.exists())

        with tempfile.TemporaryDirectory() as tmp_dir:
            manifest_path, output_path = _write_minimal_partials(
                Path(tmp_dir),
                path_a=(
                    "  /api/alpha:\n"
                    "    get:\n"
                    "      responses:\n"
                    "        '200': { description: OK }\n"
                    "  /api/alpha:\n"
                    "    post:\n"
                    "      responses:\n"
                    "        '201': { description: Created }\n"
                ),
            )
            with self.assertRaisesRegex(ValueError, "Duplicate YAML key '/api/alpha'"):
                bundle_openapi.run_bundle(manifest_path, output_path)
            self.assertFalse(output_path.exists())

    def test_rejects_unresolved_internal_ref(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_dir:
            manifest_path, output_path = _write_minimal_partials(
                Path(tmp_dir),
                schema_b=(
                    "    BetaDto:\n"
                    "      type: object\n"
                    "      properties:\n"
                    "        missing: { $ref: '#/components/schemas/MissingDto' }\n"
                ),
            )
            with self.assertRaisesRegex(
                ValueError, "Unresolved internal \\$ref target\\(s\\): #/components/schemas/MissingDto"
            ):
                bundle_openapi.run_bundle(manifest_path, output_path)
            self.assertFalse(output_path.exists())

        with tempfile.TemporaryDirectory() as tmp_dir:
            manifest_path, output_path = _write_minimal_partials(
                Path(tmp_dir),
                path_b=(
                    "  /api/beta:\n"
                    "    get:\n"
                    "      parameters:\n"
                    "        - $ref: '#/components/parameters/MissingParam'\n"
                    "      responses:\n"
                    "        '200': { description: OK }\n"
                ),
            )
            with self.assertRaisesRegex(
                ValueError, "#/components/parameters/MissingParam"
            ):
                bundle_openapi.run_bundle(manifest_path, output_path)
            self.assertFalse(output_path.exists())

    def test_bundle_does_not_overwrite_existing_output_on_validation_failure(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_dir:
            manifest_path, output_path = _write_minimal_partials(Path(tmp_dir))
            bundle_openapi.run_bundle(manifest_path, output_path)
            original = output_path.read_text(encoding="utf-8")

            # Introduce invalid YAML in a partial
            (Path(tmp_dir) / "openapi" / "schemas" / "a.yaml").write_text(
                "    AlphaDto: [unclosed\n", encoding="utf-8"
            )
            self.assertEqual(
                bundle_openapi.main(
                    ["bundle", "--manifest", str(manifest_path), "--output", str(output_path)]
                ),
                1,
            )
            self.assertEqual(output_path.read_text(encoding="utf-8"), original)


if __name__ == "__main__":
    unittest.main()
