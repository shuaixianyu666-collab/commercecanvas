"""Registry for managing pluggable image generation providers."""

from __future__ import annotations

from services.vision.config import VisionSettings
from services.vision.providers.base import BaseImageProvider, ProviderCallError
from services.vision.providers.mock_provider import MockImageProvider
from services.vision.providers.openai_compat import OpenAICompatImageProvider
from services.vision.providers.volc_ark import VolcArkImageProvider
from services.vision.schemas import ProviderInfo


class ProviderRegistry:
    """Holds available image generation providers and resolves default/named lookups."""

    def __init__(self, settings: VisionSettings) -> None:
        self.settings = settings
        self._providers: dict[str, BaseImageProvider] = {}
        self.register(MockImageProvider(settings))
        self.register(OpenAICompatImageProvider(settings))
        self.register(VolcArkImageProvider(settings))

    def register(self, provider: BaseImageProvider) -> None:
        """Register or replace a provider instance by its canonical name."""
        self._providers[provider.name] = provider

    def has(self, name: str) -> bool:
        """Return True if a provider with the given name is registered."""
        return name in self._providers

    def get(self, name: str | None = None) -> BaseImageProvider:
        """Resolve a provider by name, falling back to settings.default_provider."""
        target = (name or "").strip() or self.settings.default_provider
        provider = self._providers.get(target)
        if provider is None:
            raise ProviderCallError(
                "PROVIDER_NOT_FOUND",
                f"Unknown image provider '{target}'. Available: {', '.join(self._providers)}",
            )
        return provider

    def list_providers(self) -> list[ProviderInfo]:
        """Return public metadata for all registered providers."""
        return [provider.to_info() for provider in self._providers.values()]
