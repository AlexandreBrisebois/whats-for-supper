from __future__ import annotations

from collections.abc import AsyncGenerator, AsyncIterable, Sequence
from typing import Any, TypeVar

from pydantic import BaseModel
from strands import Agent, tool
from strands.models.model import Model
from strands.types.content import Message, SystemContentBlock
from strands.types.streaming import StreamEvent
from strands.types.tools import ToolSpec

from canadian_food_guide.config import DietitianConfig
from canadian_food_guide.store import DietitianStore

T = TypeVar("T", bound=BaseModel)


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
        raise NotImplementedError("Structured output is not used in the hello-world stub.")
        yield {}


def build_dietitian_agent(
    config: DietitianConfig,
    *,
    store: DietitianStore,
    tools: Sequence[Any] | None = None,
    model: Model | None = None,
) -> Agent:
    @tool
    def ping_store() -> dict[str, Any]:
        """Verify local DuckDB connectivity and heartbeat metadata."""
        return store.verify_health()

    registered_tools: list[Any] = [ping_store]
    if tools:
        registered_tools.extend(tools)

    return Agent(
        name=config.agent_id,
        model=model if model is not None else StubOfflineModel(),
        tools=registered_tools,
        system_prompt=(
            "You are the Canadian Food Guide Dietitian hello-world harness "
            f"for {config.agent_id}."
        ),
        callback_handler=None,
    )
