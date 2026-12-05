"""Deterministic zero-dependency local mock image provider."""

from __future__ import annotations

import hashlib
from typing import Any

from services.vision.config import VisionSettings
from services.vision.media import FetchedImage, build_minimal_png
from services.vision.providers.base import (
    BaseImageProvider,
    ProviderCallError,
    ProviderGenerationResult,
)


def _parse_size(size: str) -> tuple[int, int]:
    try:
        w_str, h_str = size.lower().split("x", 1)
        width, height = int(w_str), int(h_str)
        if width <= 0 or height <= 0:
            raise ValueError
        return width, height
    except Exception as exc:
        raise ProviderCallError("INVALID_IMAGE_SIZE", f"Invalid image size: {size!r}") from exc


class MockImageProvider(BaseImageProvider):
    """Deterministic local PNG provider for zero-cost development, demos, and CI."""

    name = "mock"
    display_name = "Local Mock Provider"
    default_model = "mock-v1"
    supports_reference_image = True
    size_profile = "standard"
    description = "Deterministic local RGB PNG generator with exact target dimensions."

    def __init__(self, settings: VisionSettings | None = None) -> None:
        self.settings = settings

    def is_configured(self) -> bool:
        return True

    async def generate(
        self,
        prompt: str,
        size: str = "1024x1024",
        model: str | None = None,
        reference_image: FetchedImage | None = None,
        **kwargs: Any,
    ) -> ProviderGenerationResult:
        width, height = _parse_size(size)
        seed_input = f"{prompt}|{size}|{reference_image.resolved_url if reference_image else ''}"
        digest = hashlib.sha256(seed_input.encode("utf-8")).digest()
        # Keep mock PNG tones pleasant and deterministic
        rgb = (
            180 + (digest[0] % 65),
            180 + (digest[1] % 65),
            180 + (digest[2] % 65),
        )
        png_bytes = build_minimal_png(width, height, rgb=rgb)
        return ProviderGenerationResult(
            image_bytes=png_bytes,
            mime_type="image/png",
            model=(model or "").strip() or self.default_model,
            revised_prompt="",
            raw_metadata={"mock": True, "used_reference_image": reference_image is not None},
        )
