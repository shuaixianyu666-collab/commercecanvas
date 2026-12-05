"""OpenAI-compatible image generation and reference-image editing provider."""

from __future__ import annotations

import base64
from typing import Any

import httpx

from services.vision.config import VisionSettings
from services.vision.media import FetchedImage, detect_image_mime
from services.vision.providers.base import (
    BaseImageProvider,
    ProviderCallError,
    ProviderGenerationResult,
)


class OpenAICompatImageProvider(BaseImageProvider):
    """Calls OpenAI-compatible /images/generations and /images/edits endpoints."""

    name = "openai_compat"
    display_name = "OpenAI-Compatible Image API"
    default_model = "gpt-image-2.6"
    supports_reference_image = True
    size_profile = "standard"
    description = "OpenAI-compatible image generation (JSON) and reference editing (multipart)."

    def __init__(
        self,
        settings: VisionSettings,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings
        self._http_client = http_client
        self.default_model = (settings.openai_image_model or "").strip() or "gpt-image-2.6"
        profile = (settings.openai_size_profile or "standard").strip()
        self.size_profile = "legacy_dalle" if profile == "legacy_dalle" else "standard"

    def is_configured(self) -> bool:
        return bool((self.settings.openai_api_key or "").strip())

    async def _extract_image_bytes(
        self,
        client: httpx.AsyncClient,
        item: dict[str, Any],
    ) -> bytes:
        b64_data = item.get("b64_json")
        if isinstance(b64_data, str) and b64_data.strip():
            try:
                return base64.b64decode(b64_data)
            except Exception as exc:
                raise ProviderCallError(
                    "PROVIDER_INVALID_RESPONSE",
                    f"Failed to decode b64_json image payload: {exc}",
                ) from exc

        temp_url = item.get("url")
        if isinstance(temp_url, str) and temp_url.strip():
            try:
                dl_resp = await client.get(temp_url.strip(), timeout=self.settings.openai_timeout_sec)
            except httpx.TimeoutException as exc:
                raise ProviderCallError(
                    "PROVIDER_TIMEOUT",
                    f"Timed out downloading provider image URL: {exc}",
                ) from exc
            except httpx.HTTPError as exc:
                raise ProviderCallError(
                    "PROVIDER_HTTP_ERROR",
                    f"Failed downloading provider image URL: {exc}",
                ) from exc

            if dl_resp.status_code < 200 or dl_resp.status_code >= 300:
                raise ProviderCallError(
                    "PROVIDER_HTTP_ERROR",
                    f"Downloading provider image URL failed with HTTP {dl_resp.status_code}",
                    status_code=dl_resp.status_code,
                )
            return dl_resp.content

        raise ProviderCallError(
            "PROVIDER_INVALID_RESPONSE",
            "Provider response data[0] contains neither b64_json nor url",
        )

    async def generate(
        self,
        prompt: str,
        size: str = "1024x1024",
        model: str | None = None,
        reference_image: FetchedImage | None = None,
        **kwargs: Any,
    ) -> ProviderGenerationResult:
        if not self.is_configured():
            raise ProviderCallError(
                "PROVIDER_NOT_CONFIGURED",
                "OPENAI_API_KEY is not configured for openai_compat provider",
            )

        target_model = (model or "").strip() or self.default_model
        base_url = self.settings.openai_base_url.rstrip("/")
        auth_headers = {"Authorization": f"Bearer {self.settings.openai_api_key.strip()}"}
        timeout_sec = float(self.settings.openai_timeout_sec)

        owns_client = self._http_client is None
        client = (
            self._http_client
            if self._http_client is not None
            else httpx.AsyncClient(timeout=timeout_sec)
        )

        try:
            try:
                if reference_image is None:
                    resp = await client.post(
                        f"{base_url}/images/generations",
                        headers=auth_headers,
                        json={
                            "model": target_model,
                            "prompt": prompt,
                            "size": size,
                            "n": 1,
                        },
                        timeout=timeout_sec,
                    )
                else:
                    # Do NOT set Content-Type manually so httpx generates multipart boundary
                    resp = await client.post(
                        f"{base_url}/images/edits",
                        headers=auth_headers,
                        data={
                            "model": target_model,
                            "prompt": prompt,
                            "size": size,
                            "n": "1",
                        },
                        files={
                            "image": (
                                reference_image.filename or "reference.png",
                                reference_image.data,
                                reference_image.mime_type,
                            )
                        },
                        timeout=timeout_sec,
                    )
            except httpx.TimeoutException as exc:
                raise ProviderCallError(
                    "PROVIDER_TIMEOUT",
                    f"OpenAI-compatible image request timed out: {exc}",
                ) from exc
            except httpx.HTTPError as exc:
                raise ProviderCallError(
                    "PROVIDER_HTTP_ERROR",
                    f"OpenAI-compatible image HTTP error: {exc}",
                ) from exc

            if resp.status_code < 200 or resp.status_code >= 300:
                raise ProviderCallError(
                    "PROVIDER_HTTP_ERROR",
                    f"OpenAI-compatible API returned HTTP {resp.status_code}: {resp.text[:300]}",
                    status_code=resp.status_code,
                )

            try:
                payload = resp.json()
                data_list = payload.get("data") or []
                first_item = data_list[0]
            except Exception as exc:
                raise ProviderCallError(
                    "PROVIDER_INVALID_RESPONSE",
                    f"Invalid JSON structure from OpenAI-compatible provider: {exc}",
                ) from exc

            image_bytes = await self._extract_image_bytes(client, first_item)
            mime_type = detect_image_mime(image_bytes) or "image/png"
            return ProviderGenerationResult(
                image_bytes=image_bytes,
                mime_type=mime_type,
                model=target_model,
                revised_prompt=str(first_item.get("revised_prompt") or ""),
                raw_metadata={"endpoint": "edits" if reference_image is not None else "generations"},
            )
        finally:
            if owns_client:
                await client.aclose()
