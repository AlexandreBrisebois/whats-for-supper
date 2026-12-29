from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_AGENT_ID = "dietitian.canadian-food-guide"
DEFAULT_MCP_URL = "http://api:9001/mcp"
DEFAULT_DB_PATH = "/data/dietitian.duckdb"
AGENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


class ConfigError(ValueError):
    """Raised when required agent configuration is missing or invalid."""


@dataclass(frozen=True, repr=False)
class DietitianConfig:
    wfs_mcp_url: str
    hearth_secret: str
    agent_id: str
    db_path: Path
    family_profile_path: Path | None = None

    @classmethod
    def from_env(
        cls,
        environ: Mapping[str, str] | None = None,
        *,
        require_secret: bool = False,
    ) -> DietitianConfig:
        env = os.environ if environ is None else environ

        raw_url = env.get("WFS_MCP_URL", DEFAULT_MCP_URL).strip()
        if not _is_valid_http_url(raw_url):
            raise ConfigError(
                "Invalid WFS_MCP_URL: expected an absolute http:// or https:// URL with a host."
            )

        raw_agent_id = env.get("WFS_AGENT_ID")
        agent_id = DEFAULT_AGENT_ID if raw_agent_id is None else raw_agent_id.strip()
        if not AGENT_ID_PATTERN.fullmatch(agent_id):
            raise ConfigError(
                "Invalid WFS_AGENT_ID: must match ^[A-Za-z0-9._-]{1,64}$ without '/'."
            )

        raw_secret = env.get("HEARTH_SECRET", "").strip()
        if require_secret and not raw_secret:
            raise ConfigError("HEARTH_SECRET is required for live MCP mode (--check-mcp).")

        raw_db_path = env.get("DIETITIAN_DB_PATH", DEFAULT_DB_PATH).strip()
        if not raw_db_path:
            raise ConfigError("Invalid DIETITIAN_DB_PATH: path must not be blank.")

        raw_profile_path = env.get("DIETITIAN_FAMILY_PROFILE_PATH", "").strip()
        family_profile_path = Path(raw_profile_path) if raw_profile_path else None

        return cls(
            wfs_mcp_url=raw_url,
            hearth_secret=raw_secret,
            agent_id=agent_id,
            db_path=Path(raw_db_path),
            family_profile_path=family_profile_path,
        )

    def __repr__(self) -> str:
        secret_state = "<redacted>" if self.hearth_secret else "<unset>"
        profile_path = str(self.family_profile_path) if self.family_profile_path else None
        return (
            f"DietitianConfig(wfs_mcp_url={self.wfs_mcp_url!r}, "
            f"hearth_secret={secret_state!r}, "
            f"agent_id={self.agent_id!r}, "
            f"db_path={str(self.db_path)!r}, "
            f"family_profile_path={profile_path!r})"
        )

    def __str__(self) -> str:
        return self.__repr__()


def _is_valid_http_url(value: str) -> bool:
    if not value:
        return False
    parsed = urlparse(value)
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)
