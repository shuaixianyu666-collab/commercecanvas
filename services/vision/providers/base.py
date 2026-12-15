"""Abstract base class and result/error types for image generation providers."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any

from services.vision.media import FetchedImage
from services.vision.schemas import ProviderInfo, SizeProfile


class ProviderCallError(Exception):
    """Structured error raised when an image provider is unconfigured or fails."""

    def __init__(
        self,
        error_code: str,
        message: str,
        status_code: int | None = None,
    ) -> None:
        self.error_code = error_code
        self.message = message
        self.status_code = status_code
        super().__init__(f"[{error_code}] {message}")


@dataclass(slots=True)
class ProviderGenerationResult:
    """Normalized output returned by an image provider."""

    image_bytes: bytes
    mime_type: str = "image/png"
    model: str = ""
    revised_prompt: str = ""
    raw_metadata: dict[str, Any] = field(default_factory=dict)


class BaseImageProvider(ABC):
    """Base contract for pluggable e-commerce image generation providers."""

    name: str = "base"
    display_name: str = ""
    default_model: str = ""
    supports_reference_image: bool = True
    size_profile: SizeProfile = "standard"
    description: str = ""

    @abstractmethod
    def is_configured(self) -> bool:
        """Return True when the provider has all credentials required to run."""

    @abstractmethod
    async def generate(
        self,
        prompt: str,
        size: str = "1024x1024",
        model: str | None = None,
        reference_image: FetchedImage | None = None,
        **kwargs: Any,
    ) -> ProviderGenerationResult:
        """Generate an image from prompt and optional cloud reference image."""

    async def edit_with_reference(
        self,
        prompt: str,
        ref_image: FetchedImage,
        size: str = "1024x1024",
        model: str | None = None,
        **kwargs: Any,
    ) -> ProviderGenerationResult:
        """Edit/generate using a reference image; delegates to generate() by default."""
        return await self.generate(
            prompt=prompt,
            size=size,
            model=model,
            reference_image=ref_image,
            **kwargs,
        )

    def to_info(self) -> ProviderInfo:
        """Serialize public provider capability metadata."""
        return ProviderInfo(
            name=self.name,
            display_name=self.display_name or self.name,
            default_model=self.default_model,
            configured=self.is_configured(),
            supports_reference_image=self.supports_reference_image,
            size_profile=self.size_profile,
            description=self.description,
        )
