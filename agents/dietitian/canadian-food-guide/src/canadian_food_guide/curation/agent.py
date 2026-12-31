from __future__ import annotations

from collections.abc import AsyncGenerator, AsyncIterable
from typing import Any, TypeVar

from pydantic import BaseModel
from strands import Agent
from strands.models.gemini import GeminiModel
from strands.models.model import Model
from strands.types.content import Message, SystemContentBlock
from strands.types.streaming import StreamEvent
from strands.types.tools import ToolSpec

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.curation.explain import build_dietitian_agent, explain_recipe
from canadian_food_guide.curation.prompts import (
    build_curation_system_prompt,
    build_curation_user_prompt,
)
from canadian_food_guide.curation.schemas import (
    CandidateFeatureCard,
    CuratedPick,
    CurationOutput,
    FrozenEvalSnapshot,
    GapDigestEntry,
)

T = TypeVar("T", bound=BaseModel)
_PLANT_FAMILIES = frozenset({"plant_legume_soy", "blended_plant_animal", "legume", "tofu_soy"})


class StubOfflineModel(Model):
    """Minimal offline Strands model stub that avoids cloud credential resolution."""

    def __init__(self, model_id: str = "offline-stub") -> None:
        self._config: dict[str, Any] = {"model_id": model_id}

    def update_config(self, **model_config: Any) -> None:
        self._config.update(model_config)

    def get_config(self) -> dict[str, Any]:
        return dict(self._config)

    async def stream(
        self,
        messages: list[Message],
        tool_specs: list[ToolSpec] | None = None,
        system_prompt: str | None = None,
        *,
        tool_choice: Any = None,
        system_prompt_content: list[SystemContentBlock] | None = None,
        invocation_state: dict[str, Any] | None = None,
        model_state: dict[str, Any] | None = None,
        dynamic_trailing_blocks: int = 0,
        cancel_signal: Any = None,
        agent_metadata: Any = None,
        structured_output_model: type[BaseModel] | None = None,
        **kwargs: Any,
    ) -> AsyncIterable[StreamEvent]:
        yield {"messageStart": {"role": "assistant"}}
        yield {"contentBlockDelta": {"delta": {"text": "offline-hello-ok"}}}
        yield {"contentBlockStop": {}}
        yield {"messageStop": {"stopReason": "end_turn"}}

    async def structured_output(
        self,
        output_model: type[T],
        prompt: list[Message],
        system_prompt: str | None = None,
        **kwargs: Any,
    ) -> AsyncGenerator[dict[str, T | Any], None]:
        raise NotImplementedError("Structured output is not used in the offline stub.")
        yield {}


def build_gemini_model(config: DietitianConfig, *, model_id: str | None = None) -> GeminiModel:
    """Create a Strands GeminiModel configured from DietitianConfig."""
    client_args = {"api_key": config.gemini_api_key} if config.gemini_api_key else None
    return GeminiModel(client_args=client_args, model_id=model_id or config.gemini_model_id)


def _format_rationale(card: CandidateFeatureCard, language: str) -> str:
    vf_pct = round(card.vf_share * 100)
    if language == "fr":
        return (
            f"Équilibre ({vf_pct} % légumes/fruits, {card.effective_fibre_g:.0f} g fibres), "
            f"{card.protein_family}, {card.cuisine}."
        )
    return (
        f"Balanced plate ({vf_pct}% veg/fruit, {card.effective_fibre_g:.0f}g fibre), "
        f"{card.protein_family}, {card.cuisine}."
    )


def build_deterministic_curation_output(snapshot: FrozenEvalSnapshot) -> CurationOutput:
    """Build deterministic MMR-ordered 10-pick CurationOutput with gap digest."""
    ordered = sorted(
        snapshot.candidates,
        key=lambda c: (
            c.pre_nudge_mmr_rank is None,
            c.pre_nudge_mmr_rank if c.pre_nudge_mmr_rank is not None else 9999,
            -c.intrinsic_balance_score,
        ),
    )
    chosen = ordered[:10]
    picks = [
        CuratedPick(recipe_id=c.recipe_id, rationale=_format_rationale(c, snapshot.rubric.language))
        for c in chosen
    ]
    gaps: list[GapDigestEntry] = []
    if not any(c.protein_family in _PLANT_FAMILIES for c in chosen):
        gaps.append(
            GapDigestEntry(
                category="plant_protein",
                summary="Few plant-based protein mains.",
                suggestion="Add a lentil, bean, or tofu supper.",
            )
        )
    if not any(c.has_dark_green_veg for c in chosen):
        gaps.append(
            GapDigestEntry(
                category="dark_green_veg",
                summary="Limited dark green vegetables.",
                suggestion="Pair suppers with broccoli, spinach, or kale.",
            )
        )
    return CurationOutput(picks=picks, gap_digest=gaps)


def curate_round(
    config: DietitianConfig,
    snapshot: FrozenEvalSnapshot,
    *,
    model: Model | None = None,
    offline_deterministic: bool = False,
) -> tuple[CurationOutput, str, str]:
    """Run single-pass structured curation with automatic deterministic MMR fallback."""
    if offline_deterministic or (
        model is None and (config.auth_mode == "offline_stub" or not config.gemini_api_key)
    ):
        return (
            build_deterministic_curation_output(snapshot),
            "offline_deterministic",
            "deterministic-mmr",
        )
    active_model = model if model is not None else build_gemini_model(config)
    model_id = str(active_model.get_config().get("model_id", config.gemini_model_id))
    agent = Agent(
        name=config.agent_id,
        model=active_model,
        system_prompt=build_curation_system_prompt(snapshot.rubric.language),
        callback_handler=None,
    )
    try:
        response = agent(
            build_curation_user_prompt(snapshot), structured_output_model=CurationOutput
        )
        parsed = response.structured_output
        if not isinstance(parsed, CurationOutput):
            raise ValueError("Structured output missing CurationOutput payload.")
        return parsed, "gemini_live", model_id
    except Exception:
        return build_deterministic_curation_output(snapshot), "fallback_deterministic", model_id


__all__ = [
    "StubOfflineModel", "build_deterministic_curation_output", "build_dietitian_agent",
    "build_gemini_model", "curate_round", "explain_recipe",
]
