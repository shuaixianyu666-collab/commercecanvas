"""Configuration model and environment loader for the Vision service."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

DEFAULT_STORAGE_DIR = Path(__file__).resolve().parent / "storage"


class VisionSettings(BaseModel):
    """Runtime settings for CommerceCanvas Vision service."""

    host: str = "0.0.0.0"
    port: int = 8002
    public_base_url: str = "http://127.0.0.1:8002"
    agentarts_server_url: str = ""
    storage_dir: Path = Field(default_factory=lambda: DEFAULT_STORAGE_DIR)
    default_provider: str = "mock"
    vision_api_key: str = ""
    cors_allow_origins: str = "*"

    # Cloud reference image fetching & security guards
    ref_image_base_url: str = ""
    ref_image_allowed_hosts: str = ""
    ref_image_max_bytes: int = 10 * 1024 * 1024
    ref_image_timeout_sec: float = 15.0

    # OpenAI-compatible image provider
    openai_base_url: str = "https://api.openai.com/v1"
    openai_api_key: str = ""
    openai_image_model: str = "gpt-image-2.6"
    openai_size_profile: str = "standard"
    openai_timeout_sec: float = 120.0

    # Volcano Engine Ark (Seedream) image provider
    ark_base_url: str = "https://ark.cn-beijing.volces.com/api/v3"
    ark_api_key: str = ""
    ark_model_endpoint: str = ""
    ark_timeout_sec: float = 120.0

    def get_allowed_ref_hosts(self) -> list[str]:
        """Return normalized lowercase host allowlist entries."""
        raw = (self.ref_image_allowed_hosts or "").strip()
        if not raw:
            return []
        return [item.strip().lower() for item in raw.split(",") if item.strip()]

    def get_cors_origins(self) -> list[str]:
        """Return normalized CORS origin list."""
        raw = (self.cors_allow_origins or "").strip()
        if not raw or raw == "*":
            return ["*"]
        return [item.strip() for item in raw.split(",") if item.strip()]


def _parse_dotenv_file(env_path: Path) -> dict[str, str]:
    """Read simple KEY=VALUE pairs from a .env file without mutating os.environ."""
    values: dict[str, str] = {}
    if not env_path.is_file():
        return values
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        if key:
            values[key] = val
    return values


def load_settings(env_file: Path | str | None = None) -> VisionSettings:
    """Load VisionSettings from optional .env file and process environment variables."""
    file_values: dict[str, str] = {}
    if env_file is not None:
        file_values = _parse_dotenv_file(Path(env_file))
    else:
        default_env = Path(__file__).resolve().parent / ".env"
        if default_env.is_file():
            file_values = _parse_dotenv_file(default_env)

    def _get(*keys: str) -> str | None:
        for key in keys:
            if key in os.environ and os.environ[key] != "":
                return os.environ[key]
        for key in keys:
            if key in file_values and file_values[key] != "":
                return file_values[key]
        return None

    overrides: dict[str, Any] = {}
    mapping: list[tuple[str, tuple[str, ...], Any]] = [
        ("host", ("VISION_HOST", "HOST"), str),
        ("port", ("VISION_PORT", "PORT"), int),
        ("public_base_url", ("PUBLIC_BASE_URL", "VISION_PUBLIC_BASE_URL"), str),
        ("agentarts_server_url", ("AGENTARTS_SERVER_URL", "VISION_AGENTARTS_SERVER_URL"), str),
        ("storage_dir", ("VISION_STORAGE_DIR", "STORAGE_DIR"), Path),
        ("default_provider", ("VISION_DEFAULT_PROVIDER", "DEFAULT_PROVIDER"), str),
        ("vision_api_key", ("VISION_API_KEY",), str),
        ("cors_allow_origins", ("VISION_CORS_ALLOW_ORIGINS", "CORS_ALLOW_ORIGINS"), str),
        ("ref_image_base_url", ("REF_IMAGE_BASE_URL",), str),
        ("ref_image_allowed_hosts", ("REF_IMAGE_ALLOWED_HOSTS",), str),
        ("ref_image_max_bytes", ("REF_IMAGE_MAX_BYTES",), int),
        ("ref_image_timeout_sec", ("REF_IMAGE_TIMEOUT_SEC",), float),
        ("openai_base_url", ("OPENAI_BASE_URL",), str),
        ("openai_api_key", ("OPENAI_API_KEY",), str),
        ("openai_image_model", ("OPENAI_IMAGE_MODEL",), str),
        ("openai_size_profile", ("OPENAI_SIZE_PROFILE",), str),
        ("openai_timeout_sec", ("OPENAI_TIMEOUT_SEC",), float),
        ("ark_base_url", ("ARK_BASE_URL",), str),
        ("ark_api_key", ("ARK_API_KEY",), str),
        ("ark_model_endpoint", ("ARK_MODEL_ENDPOINT",), str),
        ("ark_timeout_sec", ("ARK_TIMEOUT_SEC",), float),
    ]

    for field_name, env_keys, caster in mapping:
        raw_val = _get(*env_keys)
        if raw_val is not None:
            overrides[field_name] = caster(raw_val)

    return VisionSettings(**overrides)
