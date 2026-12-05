"""Pydantic schemas for CommerceCanvas Vision generation APIs."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

SceneType = Literal["white_bg", "lifestyle", "social_poster", "detail_banner"]
AspectRatio = Literal["1:1", "3:2", "2:3", "16:9", "9:16"]
PromptMode = Literal["structured", "raw_baseline"]
SizeProfile = Literal["standard", "legacy_dalle"]
TaskStatus = Literal["pending", "running", "succeeded", "failed"]

_SELLING_POINT_SPLIT_RE = re.compile(r"[,，;；\r\n]+")


def normalize_selling_points(value: Any) -> list[str]:
    """Normalize selling_points from comma/semicolon/newline delimited string or list."""
    if value is None:
        return []
    if isinstance(value, str):
        return [part.strip() for part in _SELLING_POINT_SPLIT_RE.split(value) if part.strip()]
    if isinstance(value, (list, tuple)):
        result: list[str] = []
        for item in value:
            if item is None:
                continue
            text = str(item).strip()
            if text:
                result.append(text)
        return result
    raise ValueError("selling_points must be a string or a list of strings")


def validate_non_empty_product_name(value: str) -> str:
    """Ensure product_name is non-empty after stripping whitespace."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("product_name must not be empty")
    return value.strip()


class SceneTemplate(BaseModel):
    """Deterministic e-commerce visual scene template."""

    scene_type: SceneType
    name: str
    description: str
    default_aspect_ratio: AspectRatio = "1:1"
    composition_directive: str
    lighting_directive: str
    background_directive: str
    negative_constraints: list[str] = Field(default_factory=list)
    recommended_use: str = ""


class VisionGenerateRequest(BaseModel):
    """Request payload for synchronous or async image generation."""

    product_id: str = ""
    product_name: str
    category: str = ""
    selling_points: list[str] = Field(default_factory=list)
    target_market: str = ""
    user_prompt: str = ""
    scene_type: SceneType = "white_bg"
    aspect_ratio: AspectRatio = "1:1"
    prompt_mode: PromptMode = "structured"
    provider: str = ""
    model: str = ""
    reference_image_url: str = ""
    fallback_to_txt2img: bool = True
    wait_timeout_seconds: float | None = Field(default=None, ge=0.0)

    @field_validator("product_name")
    @classmethod
    def _check_product_name(cls, v: str) -> str:
        return validate_non_empty_product_name(v)

    @field_validator("selling_points", mode="before")
    @classmethod
    def _parse_selling_points(cls, v: Any) -> list[str]:
        return normalize_selling_points(v)


class VisionCompareRequest(BaseModel):
    """Request payload for side-by-side raw_baseline vs structured comparison."""

    product_id: str = ""
    product_name: str
    category: str = ""
    selling_points: list[str] = Field(default_factory=list)
    target_market: str = ""
    user_prompt: str = ""
    scene_type: SceneType = "lifestyle"
    aspect_ratio: AspectRatio = "1:1"
    provider: str = ""
    model: str = ""
    reference_image_url: str = ""
    fallback_to_txt2img: bool = True

    @field_validator("product_name")
    @classmethod
    def _check_product_name(cls, v: str) -> str:
        return validate_non_empty_product_name(v)

    @field_validator("selling_points", mode="before")
    @classmethod
    def _parse_selling_points(cls, v: Any) -> list[str]:
        return normalize_selling_points(v)


class VisionAssetResponse(BaseModel):
    """Unified response schema for generated assets and async task records."""

    task_id: str = ""
    asset_id: str = ""
    image_url: str = ""
    source_product_id: str = ""
    provider: str = ""
    model: str = ""
    scene_type: str = "white_bg"
    aspect_ratio: str = "1:1"
    size: str = "1024x1024"
    prompt_mode: str = "structured"
    final_prompt: str = ""
    revised_prompt: str = ""
    used_reference_image: bool = False
    reference_image_resolved_url: str = ""
    status: TaskStatus = "succeeded"
    error_code: str = ""
    error_message: str = ""
    latency_ms: int = 0
    created_at: str = ""
    updated_at: str = ""


class VisionAssetListResponse(BaseModel):
    """Paginated/filtered list of generated visual assets."""

    total: int
    items: list[VisionAssetResponse] = Field(default_factory=list)


class VisionCompareResponse(BaseModel):
    """Paired response comparing raw_baseline and structured prompt generation."""

    raw_baseline: VisionAssetResponse
    structured: VisionAssetResponse
    reference_image_resolved_url: str = ""
    prompt_diff_summary: dict[str, Any] = Field(default_factory=dict)


class ProviderInfo(BaseModel):
    """Public metadata for a registered image generation provider."""

    name: str
    display_name: str = ""
    default_model: str = ""
    configured: bool = False
    supports_reference_image: bool = True
    size_profile: SizeProfile = "standard"
    description: str = ""


class VisionErrorResponse(BaseModel):
    """Standard structured error envelope."""

    error_code: str
    message: str
    detail: str = ""
