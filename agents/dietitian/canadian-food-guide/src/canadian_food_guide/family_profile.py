from __future__ import annotations

import tomllib
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from canadian_food_guide.config import ConfigError

AgeGroup = Literal[
    "infant_under_2",
    "young_child_2_8",
    "older_child_teen_9_18",
    "adult_19_50",
    "older_adult_51_70",
    "older_adult_71_plus",
]

LifeStageFlag = Literal[
    "pregnant",
    "breastfeeding",
    "could_become_pregnant",
]

ActivityLevel = Literal["low", "moderate", "high"]

EatsSupperSchedule = Literal["always", "weeknights", "weekends_only", "occasional"]

ExclusionSeverity = Literal["strict_exclude", "avoid_or_swap"]

CfgFocus = Literal[
    "ldl_cholesterol",
    "hypertension",
    "blood_sugar_awareness",
    "heart_health",
    "iron_focus",
    "calcium_vitamin_d",
    "vitamin_b12",
    "high_fibre",
    "other",
]

SpiceLevel = Literal["mild", "medium", "hot"]

Language = Literal["en", "fr"]

CfgStrictness = Literal["standard_cfg", "heart_healthy", "relaxed"]

BudgetPosture = Literal["budget_conscious", "moderate", "flexible"]


class FamilyProfileError(ConfigError):
    """Raised when a deployment-time family profile is missing, unreadable, or invalid.

    Messages MUST NOT include sensitive profile values (names, conditions, allergens, notes).
    """


def _require_non_blank(value: str) -> str:
    stripped = value.strip()
    if not stripped:
        raise ValueError("value must not be blank")
    return stripped


class _PrivateModel(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    def __repr__(self) -> str:
        return f"<{type(self).__name__} (redacted)>"

    def __str__(self) -> str:
        return self.__repr__()


class AllergyRule(_PrivateModel):
    item: str
    severity: ExclusionSeverity = "strict_exclude"

    @field_validator("item")
    @classmethod
    def _validate_item(cls, value: str) -> str:
        return _require_non_blank(value)


class IntoleranceRule(_PrivateModel):
    item: str
    severity: ExclusionSeverity = "avoid_or_swap"
    preferred_swap: str | None = None

    @field_validator("item")
    @classmethod
    def _validate_item(cls, value: str) -> str:
        return _require_non_blank(value)


class MedicalConditionFocus(_PrivateModel):
    condition: str
    cfg_focus: list[CfgFocus] = Field(default_factory=list)
    notes: str | None = None

    @field_validator("condition")
    @classmethod
    def _validate_condition(cls, value: str) -> str:
        return _require_non_blank(value)


class MemberPreferences(_PrivateModel):
    likes: list[str] = Field(default_factory=list)
    dislikes: list[str] = Field(default_factory=list)
    spice_level: SpiceLevel | None = None
    texture_notes: list[str] = Field(default_factory=list)


class MemberProfile(_PrivateModel):
    label: str
    age_group: AgeGroup
    life_stage_flags: list[LifeStageFlag] = Field(default_factory=list)
    dietary_patterns: list[str] = Field(default_factory=list)
    activity_level: ActivityLevel | None = None
    eats_supper: EatsSupperSchedule = "always"
    allergies: list[AllergyRule] = Field(default_factory=list)
    intolerances: list[IntoleranceRule] = Field(default_factory=list)
    medical_conditions: list[MedicalConditionFocus] = Field(default_factory=list)
    preferences: MemberPreferences = Field(default_factory=MemberPreferences)

    @field_validator("label")
    @classmethod
    def _validate_label(cls, value: str) -> str:
        return _require_non_blank(value)


class HouseholdProfile(_PrivateModel):
    usual_servings: int = Field(default=4, ge=1)
    language: Language = "en"
    cultural_traditions: list[str] = Field(default_factory=list)
    preferred_cuisines: list[str] = Field(default_factory=list)
    strictness: CfgStrictness = "standard_cfg"
    avoid_alcohol_in_cooking: bool = False
    plant_protein_suppers_per_week: int = Field(default=2, ge=0, le=7)
    fish_suppers_per_week: int = Field(default=1, ge=0, le=7)
    budget_posture: BudgetPosture = "moderate"
    batch_cooking_preferred: bool = True
    weeknight_max_prep_minutes: int | None = Field(default=None, ge=1)
    weekend_max_prep_minutes: int | None = Field(default=None, ge=1)
    appliances: list[str] = Field(default_factory=list)
    min_discoverable_deck_floor: int = Field(default=10, ge=1)
    backoff_after_unselected_boosts: int = Field(default=3, ge=1)


class FamilyProfile(_PrivateModel):
    schema_version: Literal[1] = 1
    household: HouseholdProfile = Field(default_factory=HouseholdProfile)
    members: list[MemberProfile] = Field(default_factory=list)

    def safe_summary(self) -> dict[str, Any]:
        """Return aggregate, non-PII metadata safe for logs and CLI output."""
        return {
            "loaded": True,
            "schema_version": self.schema_version,
            "member_count": len(self.members),
            "has_strict_allergies": any(
                rule.severity == "strict_exclude"
                for member in self.members
                for rule in member.allergies
            ),
            "has_intolerances": any(bool(member.intolerances) for member in self.members),
            "has_medical_focus": any(bool(member.medical_conditions) for member in self.members),
            "has_infant_out_of_scope": any(
                member.age_group == "infant_under_2" for member in self.members
            ),
            "language": self.household.language,
            "strictness": self.household.strictness,
        }


def _format_validation_error(exc: ValidationError) -> str:
    """Format only field paths and error types so sensitive input values are never echoed."""
    parts: list[str] = []
    for err in exc.errors():
        loc = ".".join(str(segment) for segment in err.get("loc", ())) or "<root>"
        err_type = str(err.get("type", "invalid"))
        parts.append(f"{loc} ({err_type})")
    joined = ", ".join(parts)
    return f"Invalid family profile schema: {joined}"


def load_family_profile(path: Path) -> FamilyProfile:
    """Load and validate a deployment-time TOML family profile without leaking values."""
    if not path.exists():
        raise FamilyProfileError(f"Family profile file not found: {path}")
    if path.is_dir():
        raise FamilyProfileError(f"Family profile path is a directory, expected a file: {path}")

    try:
        raw_bytes = path.read_bytes()
    except OSError as exc:
        raise FamilyProfileError(
            f"Unable to read family profile file: {path} ({type(exc).__name__})"
        ) from None

    try:
        data = tomllib.loads(raw_bytes.decode("utf-8"))
    except UnicodeDecodeError:
        raise FamilyProfileError(f"Family profile file is not valid UTF-8: {path}") from None
    except tomllib.TOMLDecodeError as exc:
        lineno = getattr(exc, "lineno", None)
        colno = getattr(exc, "colno", None)
        if lineno is not None and colno is not None:
            raise FamilyProfileError(
                f"Malformed TOML in family profile at line {lineno}, column {colno}."
            ) from None
        raise FamilyProfileError("Malformed TOML in family profile.") from None

    try:
        return FamilyProfile.model_validate(data)
    except ValidationError as exc:
        raise FamilyProfileError(_format_validation_error(exc)) from None
