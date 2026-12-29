from __future__ import annotations

import json
from pathlib import Path

import pytest

from canadian_food_guide import (
    DietitianConfig,
    FamilyProfile,
    FamilyProfileError,
    cli,
    load_family_profile,
)

REPO_AGENT_DIR = Path(__file__).resolve().parent.parent
EXAMPLE_PROFILE_PATH = REPO_AGENT_DIR / "config" / "family-profile.example.toml"
REFERENCE_PROFILE_PATH = REPO_AGENT_DIR / "config" / "family-profile.reference.toml"

SENTINELS = (
    "SENTINEL_PERSON_ALICE_987",
    "SENTINEL_ALLERGY_BRAZILNUT_654",
    "SENTINEL_INTOLERANCE_FRUCTOSE_321",
    "SENTINEL_CONDITION_DYSLIPIDEMIA_111",
    "SENTINEL_NOTE_PRIVATE_DOCTOR_222",
    "SENTINEL_PREF_PICKLED_BEETS_333",
    "SENTINEL_SWAP_OAT_MILK_444",
)


def _write_profile(tmp_path: Path, content: str, name: str = "family-profile.toml") -> Path:
    path = tmp_path / name
    path.write_text(content, encoding="utf-8")
    return path


def _sentinel_profile_toml() -> str:
    return """
schema_version = 1

[household]
usual_servings = 3
language = "fr"
strictness = "heart_healthy"
avoid_alcohol_in_cooking = true
plant_protein_suppers_per_week = 3
fish_suppers_per_week = 2
budget_posture = "budget_conscious"
batch_cooking_preferred = false
weeknight_max_prep_minutes = 25
weekend_max_prep_minutes = 60
appliances = ["oven", "grill"]
min_discoverable_deck_floor = 8
backoff_after_unselected_boosts = 4

[[members]]
label = "SENTINEL_PERSON_ALICE_987"
age_group = "older_adult_51_70"
life_stage_flags = []
dietary_patterns = ["pescatarian"]
activity_level = "high"
eats_supper = "weeknights"

[[members.allergies]]
item = "SENTINEL_ALLERGY_BRAZILNUT_654"
severity = "strict_exclude"

[[members.intolerances]]
item = "SENTINEL_INTOLERANCE_FRUCTOSE_321"
severity = "avoid_or_swap"
preferred_swap = "SENTINEL_SWAP_OAT_MILK_444"

[[members.medical_conditions]]
condition = "SENTINEL_CONDITION_DYSLIPIDEMIA_111"
cfg_focus = ["ldl_cholesterol", "vitamin_b12"]
notes = "SENTINEL_NOTE_PRIVATE_DOCTOR_222"

[members.preferences]
likes = ["SENTINEL_PREF_PICKLED_BEETS_333"]
dislikes = ["liver"]
spice_level = "mild"
texture_notes = ["soft foods"]

[[members]]
label = "Baby"
age_group = "infant_under_2"
"""


def test_committed_example_template_loads_cleanly() -> None:
    assert EXAMPLE_PROFILE_PATH.exists()
    profile = load_family_profile(EXAMPLE_PROFILE_PATH)
    assert isinstance(profile, FamilyProfile)
    summary = profile.safe_summary()
    assert summary == {
        "loaded": True,
        "schema_version": 1,
        "member_count": 3,
        "has_strict_allergies": True,
        "has_intolerances": True,
        "has_medical_focus": True,
        "has_infant_out_of_scope": False,
        "language": "en",
        "strictness": "standard_cfg",
    }


def test_committed_reference_profile_covers_all_life_stages_and_validates() -> None:
    assert REFERENCE_PROFILE_PATH.exists()
    profile = load_family_profile(REFERENCE_PROFILE_PATH)
    assert isinstance(profile, FamilyProfile)
    summary = profile.safe_summary()
    assert summary == {
        "loaded": True,
        "schema_version": 1,
        "member_count": 6,
        "has_strict_allergies": True,
        "has_intolerances": True,
        "has_medical_focus": True,
        "has_infant_out_of_scope": True,
        "language": "en",
        "strictness": "heart_healthy",
    }
    age_groups = {member.age_group for member in profile.members}
    assert {
        "infant_under_2",
        "young_child_2_8",
        "older_child_teen_9_18",
        "adult_19_50",
        "older_adult_71_plus",
    }.issubset(age_groups)
    assert any("pregnant" in member.life_stage_flags for member in profile.members)


@pytest.mark.parametrize(
    "age_group",
    [
        "infant_under_2",
        "young_child_2_8",
        "older_child_teen_9_18",
        "adult_19_50",
        "older_adult_51_70",
        "older_adult_71_plus",
    ],
)
def test_all_cfg_age_groups_and_life_stage_flags_validate(tmp_path: Path, age_group: str) -> None:
    path = _write_profile(
        tmp_path,
        f"""
schema_version = 1

[[members]]
label = "Member"
age_group = "{age_group}"
life_stage_flags = ["pregnant", "breastfeeding", "could_become_pregnant"]
""",
    )
    profile = load_family_profile(path)
    assert profile.members[0].age_group == age_group
    assert profile.safe_summary()["has_infant_out_of_scope"] == (age_group == "infant_under_2")


def test_strict_vs_swappable_defaults_and_full_fields(tmp_path: Path) -> None:
    path = _write_profile(
        tmp_path,
        """
schema_version = 1

[[members]]
label = "Member 1"
age_group = "adult_19_50"

[[members.allergies]]
item = "tree nuts"

[[members.intolerances]]
item = "dairy"
preferred_swap = "fortified soy"
""",
    )
    profile = load_family_profile(path)
    assert profile.members[0].allergies[0].severity == "strict_exclude"
    assert profile.members[0].intolerances[0].severity == "avoid_or_swap"
    assert profile.members[0].intolerances[0].preferred_swap == "fortified soy"


@pytest.mark.parametrize(
    ("bad_toml", "expected_fragment"),
    [
        ("schema_version = 2\n", "schema_version"),
        ("unknown_root_key = true\n", "unknown_root_key"),
        ('[household]\nusual_servings = 0\n', "household.usual_servings"),
        ('[household]\nplant_protein_suppers_per_week = 8\n', "plant_protein_suppers_per_week"),
        ('[household]\nfish_suppers_per_week = -1\n', "fish_suppers_per_week"),
        ('[household]\nlanguage = "es"\n', "household.language"),
        ('[[members]]\nlabel = "   "\nage_group = "adult_19_50"\n', "members.0.label"),
        ('[[members]]\nlabel = "A"\nage_group = "senior_99"\n', "members.0.age_group"),
        (
            '[[members]]\nlabel = "A"\nage_group = "adult_19_50"\n'
            '[[members.medical_conditions]]\ncondition = "x"\ncfg_focus = ["bogus"]\n',
            "cfg_focus",
        ),
        ("this is = [not valid toml", "Malformed TOML"),
    ],
)
def test_invalid_profiles_fail_fast(
    tmp_path: Path,
    bad_toml: str,
    expected_fragment: str,
) -> None:
    path = _write_profile(tmp_path, bad_toml)
    with pytest.raises(FamilyProfileError) as exc_info:
        load_family_profile(path)
    assert expected_fragment in str(exc_info.value)


def test_missing_file_and_directory_raise_error(tmp_path: Path) -> None:
    with pytest.raises(FamilyProfileError, match="not found"):
        load_family_profile(tmp_path / "does-not-exist.toml")

    with pytest.raises(FamilyProfileError, match="directory"):
        load_family_profile(tmp_path)


def test_non_leakage_across_repr_str_summary_and_errors(tmp_path: Path) -> None:
    valid_path = _write_profile(tmp_path, _sentinel_profile_toml())
    profile = load_family_profile(valid_path)

    rendered = "\n".join(
        [
            repr(profile),
            str(profile),
            repr(profile.members[0]),
            str(profile.members[0]),
            json.dumps(profile.safe_summary()),
        ]
    )
    for sentinel in SENTINELS:
        assert sentinel not in rendered

    summary = profile.safe_summary()
    assert summary["loaded"] is True
    assert summary["member_count"] == 2
    assert summary["has_strict_allergies"] is True
    assert summary["has_intolerances"] is True
    assert summary["has_medical_focus"] is True
    assert summary["has_infant_out_of_scope"] is True
    assert summary["language"] == "fr"
    assert summary["strictness"] == "heart_healthy"

    # Error message must NOT echo invalid sentinel values either.
    invalid_path = _write_profile(
        tmp_path,
        """
schema_version = 1
[[members]]
label = "SENTINEL_PERSON_ALICE_987"
age_group = "SENTINEL_CONDITION_DYSLIPIDEMIA_111"
[[members.allergies]]
item = "SENTINEL_ALLERGY_BRAZILNUT_654"
severity = "SENTINEL_NOTE_PRIVATE_DOCTOR_222"
""",
        name="bad.toml",
    )
    with pytest.raises(FamilyProfileError) as exc_info:
        load_family_profile(invalid_path)
    err_msg = str(exc_info.value)
    for sentinel in SENTINELS:
        assert sentinel not in err_msg


def test_config_family_profile_path_optional_and_parsed(tmp_path: Path) -> None:
    unset_cfg = DietitianConfig.from_env({"WFS_MCP_URL": "http://api:9001/mcp"})
    assert unset_cfg.family_profile_path is None

    blank_cfg = DietitianConfig.from_env(
        {"WFS_MCP_URL": "http://api:9001/mcp", "DIETITIAN_FAMILY_PROFILE_PATH": "   "}
    )
    assert blank_cfg.family_profile_path is None

    profile_path = tmp_path / "private-profile.toml"
    set_cfg = DietitianConfig.from_env(
        {
            "WFS_MCP_URL": "http://api:9001/mcp",
            "DIETITIAN_FAMILY_PROFILE_PATH": str(profile_path),
        }
    )
    assert set_cfg.family_profile_path == profile_path
    assert str(profile_path) in repr(set_cfg)


def test_cli_hello_and_validate_profile_never_leak_sentinels(tmp_path: Path, capsys) -> None:
    profile_path = _write_profile(tmp_path, _sentinel_profile_toml())
    db_path = tmp_path / "dietitian.duckdb"

    # hello without profile configured
    code_unset = cli.main(
        ["hello"],
        env={"WFS_MCP_URL": "http://api:9001/mcp", "DIETITIAN_DB_PATH": str(db_path)},
    )
    out_unset = json.loads(capsys.readouterr().out)
    assert code_unset == 0
    assert out_unset["family_profile"] == {"loaded": False}

    # hello with profile configured
    env_with_profile = {
        "WFS_MCP_URL": "http://api:9001/mcp",
        "DIETITIAN_DB_PATH": str(db_path),
        "DIETITIAN_FAMILY_PROFILE_PATH": str(profile_path),
    }
    code_hello = cli.main(["hello"], env=env_with_profile)
    cap_hello = capsys.readouterr()
    assert code_hello == 0
    for sentinel in SENTINELS:
        assert sentinel not in cap_hello.out
        assert sentinel not in cap_hello.err
    payload_hello = json.loads(cap_hello.out)
    assert payload_hello["family_profile"]["loaded"] is True
    assert payload_hello["family_profile"]["member_count"] == 2

    # validate-profile via --path
    code_val = cli.main(["validate-profile", "--path", str(profile_path)], env={})
    cap_val = capsys.readouterr()
    assert code_val == 0
    for sentinel in SENTINELS:
        assert sentinel not in cap_val.out
        assert sentinel not in cap_val.err
    assert json.loads(cap_val.out)["member_count"] == 2

    # validate-profile via env var
    code_env = cli.main(["validate-profile"], env=env_with_profile)
    cap_env = capsys.readouterr()
    assert code_env == 0
    assert json.loads(cap_env.out)["loaded"] is True

    # validate-profile with neither --path nor env var fails cleanly
    code_missing = cli.main(["validate-profile"], env={})
    cap_missing = capsys.readouterr()
    assert code_missing == 1
    assert "DIETITIAN_FAMILY_PROFILE_PATH" in cap_missing.err
