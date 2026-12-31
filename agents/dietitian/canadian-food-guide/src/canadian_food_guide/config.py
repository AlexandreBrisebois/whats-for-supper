from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_AGENT_ID = "dietitian.canadian-food-guide"
DEFAULT_MCP_URL = "http://api:9001/mcp"
DEFAULT_DB_PATH = "/data/dietitian.duckdb"
DEFAULT_CNF_DIR = Path(__file__).resolve().parents[2] / "docs" / "cnf_fcen_all-files-data_2026"
DEFAULT_GEMINI_MODEL_ID = "gemini-2.5-flash"
DEFAULT_TIMEZONE = "America/Toronto"
DEFAULT_HEARTBEAT_TIMES = ("02:30", "13:30", "21:30")
DEFAULT_MGMT_HOST = "0.0.0.0"
DEFAULT_MGMT_PORT = 9105
AGENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
HEARTBEAT_PATTERN = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")

AuthMode = Literal["direct_env", "box_egress", "offline_stub"]


class ConfigError(ValueError):
    """Raised when required agent configuration is missing or invalid."""


def _is_valid_http_url(value: str) -> bool:
    if not value:
        return False
    parsed = urlparse(value)
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def _parse_bool(raw: str | None, default: bool, name: str) -> bool:
    if raw is None or not raw.strip():
        return default
    lowered = raw.strip().lower()
    if lowered in {"1", "true", "yes", "on"}:
        return True
    if lowered in {"0", "false", "no", "off"}:
        return False
    raise ConfigError(f"Invalid {name}: expected boolean value.")


def _parse_port(raw: str | None, default: int, name: str) -> int:
    if raw is None or not raw.strip():
        return default
    try:
        port = int(raw.strip())
    except ValueError as exc:
        raise ConfigError(f"Invalid {name}: expected integer port 1..65535.") from exc
    if not (1 <= port <= 65535):
        raise ConfigError(f"Invalid {name}: expected integer port 1..65535.")
    return port


def _parse_heartbeat_times(raw: str | None) -> tuple[str, ...]:
    if raw is None or not raw.strip():
        return DEFAULT_HEARTBEAT_TIMES
    parts = tuple(item.strip() for item in raw.split(",") if item.strip())
    if not parts or any(not HEARTBEAT_PATTERN.fullmatch(item) for item in parts):
        raise ConfigError("Invalid DIETITIAN_HEARTBEAT_TIMES: expected comma-separated HH:MM list.")
    return parts


def _parse_auth_mode(raw: str | None) -> AuthMode:
    if raw is None or not raw.strip():
        return "direct_env"
    mode = raw.strip()
    if mode not in {"direct_env", "box_egress", "offline_stub"}:
        raise ConfigError(
            "Invalid DIETITIAN_AUTH_MODE: expected direct_env, box_egress, or offline_stub."
        )
    return mode  # type: ignore[return-value]


@dataclass(frozen=True, repr=False)
class DietitianConfig:
    wfs_mcp_url: str
    hearth_secret: str
    agent_id: str
    db_path: Path
    family_profile_path: Path | None = None
    cnf_dir: Path = DEFAULT_CNF_DIR
    gemini_api_key: str = ""
    gemini_model_id: str = DEFAULT_GEMINI_MODEL_ID
    apply_live: bool = False
    mgmt_token: str = ""
    mgmt_host: str = DEFAULT_MGMT_HOST
    mgmt_port: int = DEFAULT_MGMT_PORT
    root_path: str = ""
    timezone: str = DEFAULT_TIMEZONE
    heartbeat_times: tuple[str, ...] = DEFAULT_HEARTBEAT_TIMES
    auth_mode: AuthMode = "direct_env"
    ssl_cert_file: Path | None = None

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

        auth_mode = _parse_auth_mode(env.get("DIETITIAN_AUTH_MODE"))
        raw_secret = env.get("HEARTH_SECRET", "").strip()
        if require_secret and auth_mode == "direct_env" and not raw_secret:
            raise ConfigError("HEARTH_SECRET is required for live MCP mode (--check-mcp).")

        raw_db_path = env.get("DIETITIAN_DB_PATH", DEFAULT_DB_PATH).strip()
        if not raw_db_path:
            raise ConfigError("Invalid DIETITIAN_DB_PATH: path must not be blank.")

        raw_profile_path = env.get("DIETITIAN_FAMILY_PROFILE_PATH", "").strip()
        raw_cnf_dir = env.get("DIETITIAN_CNF_DIR", "").strip()
        cnf_dir = Path(raw_cnf_dir) if raw_cnf_dir else DEFAULT_CNF_DIR

        tz_name = (
            env.get("DIETITIAN_TIMEZONE") or env.get("Calendar__TimeZone") or DEFAULT_TIMEZONE
        ).strip()
        try:
            ZoneInfo(tz_name)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ConfigError("Invalid DIETITIAN_TIMEZONE: unknown IANA timezone.") from exc

        raw_ssl = env.get("SSL_CERT_FILE", "").strip()
        raw_model = env.get("DIETITIAN_GEMINI_MODEL_ID", DEFAULT_GEMINI_MODEL_ID).strip()
        raw_root = env.get("DIETITIAN_ROOT_PATH", "").strip().rstrip("/")

        return cls(
            wfs_mcp_url=raw_url,
            hearth_secret=raw_secret,
            agent_id=agent_id,
            db_path=Path(raw_db_path),
            family_profile_path=Path(raw_profile_path) if raw_profile_path else None,
            cnf_dir=cnf_dir,
            gemini_api_key=env.get("GEMINI_API_KEY", "").strip(),
            gemini_model_id=raw_model or DEFAULT_GEMINI_MODEL_ID,
            apply_live=_parse_bool(env.get("DIETITIAN_APPLY_LIVE"), False, "DIETITIAN_APPLY_LIVE"),
            mgmt_token=env.get("DIETITIAN_MGMT_TOKEN", "").strip(),
            mgmt_host=env.get("DIETITIAN_MGMT_HOST", DEFAULT_MGMT_HOST).strip()
            or DEFAULT_MGMT_HOST,
            mgmt_port=_parse_port(
                env.get("DIETITIAN_MGMT_PORT"), DEFAULT_MGMT_PORT, "DIETITIAN_MGMT_PORT"
            ),
            root_path=raw_root,
            timezone=tz_name,
            heartbeat_times=_parse_heartbeat_times(env.get("DIETITIAN_HEARTBEAT_TIMES")),
            auth_mode=auth_mode,
            ssl_cert_file=Path(raw_ssl) if raw_ssl else None,
        )

    def __repr__(self) -> str:
        s_state = "<redacted>" if self.hearth_secret else "<unset>"
        g_state = "<redacted>" if self.gemini_api_key else "<unset>"
        m_state = "<redacted>" if self.mgmt_token else "<unset>"
        return (
            f"DietitianConfig(wfs_mcp_url={self.wfs_mcp_url!r}, hearth_secret={s_state!r}, "
            f"gemini_api_key={g_state!r}, mgmt_token={m_state!r}, agent_id={self.agent_id!r}, "
            f"db_path={str(self.db_path)!r}, "
            f"family_profile_path={str(self.family_profile_path)!r}, "
            f"gemini_model_id={self.gemini_model_id!r}, apply_live={self.apply_live!r}, "
            f"timezone={self.timezone!r}, auth_mode={self.auth_mode!r})"
        )

    def __str__(self) -> str:
        return self.__repr__()
