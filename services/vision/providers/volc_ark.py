"""Volcano Engine Ark (Seedream) image generation provider."""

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


class VolcArkImageProvider(BaseImageProvider):
    """Calls Volcano Engine Ark /images/generations supporting txt2img and Base64 img2img."""

    name = "volc_ark"
    display_name = "Volcano Engine Ark (Seedream)"
    default_model = ""
    supports_reference_image = True
    size_profile = "standard"
    description = "Volcano Engine Ark image generation with Base64 Data URI reference support."

    def __init__(
        self,
        settings: VisionSettings,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings
        self._http_client = http_client
        self.default_model = (settings.ark_model_endpoint or "").strip()

    def is_configured(self) -> bool:
        return bool(
            (self.settings.ark_api_key or "").strip()
            and (self.settings.ark_model_endpoint or "").strip()
        )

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
                    f"Failed to decode Ark b64_json image payload: {exc}",
                ) from exc

        temp_url = item.get("url")
        if isinstance(temp_url, str) and temp_url.strip():
            try:
                dl_resp = await client.get(temp_url.strip(), timeout=self.settings.ark_timeout_sec)
            except httpx.TimeoutException as exc:
                raise ProviderCallError(
                    "PROVIDER_TIMEOUT",
                    f"Timed out downloading Ark image URL: {exc}",
                ) from exc
            except httpx.HTTPError as exc:
                raise ProviderCallError(
                    "PROVIDER_HTTP_ERROR",
                    f"Failed downloading Ark image URL: {exc}",
                ) from exc

            if dl_resp.status_code < 200 or dl_resp.status_code >= 300:
                raise ProviderCallError(
                    "PROVIDER_HTTP_ERROR",
                    f"Downloading Ark image URL failed with HTTP {dl_resp.status_code}",
                    status_code=dl_resp.status_code,
                )
            return dl_resp.content

        raise ProviderCallError(
            "PROVIDER_INVALID_RESPONSE",
            "Ark provider response data[0] contains neither b64_json nor url",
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
                "ARK_API_KEY and ARK_MODEL_ENDPOINT must be configured for volc_ark provider",
            )

        target_model = (model or "").strip() or self.settings.ark_model_endpoint.strip()
        base_url = self.settings.ark_base_url.rstrip("/")
        headers = {"Authorization": f"Bearer {self.settings.ark_api_key.strip()}"}
        timeout_sec = float(self.settings.ark_timeout_sec)

        body: dict[str, Any] = {
            "model": target_model,
            "prompt": prompt,
            "size": size,
            "response_format": "b64_json",
            "watermark": False,
        }
        if reference_image is not None:
            b64_ref = base64.b64encode(reference_image.data).decode("ascii")
            body["image"] = f"data:{reference_image.mime_type};base64,{b64_ref}"

        owns_client = self._http_client is None
        client = (
            self._http_client
            if self._http_client is not None
            else httpx.AsyncClient(timeout=timeout_sec)
        )

        try:
            try:
                resp = await client.post(
                    f"{base_url}/images/generations",
                    headers=headers,
                    json=body,
                    timeout=timeout_sec,
                )
            except httpx.TimeoutException as exc:
                raise ProviderCallError(
                    "PROVIDER_TIMEOUT",
                    f"Volc Ark image request timed out: {exc}",
                ) from exc
            except httpx.HTTPError as exc:
                raise ProviderCallError(
                    "PROVIDER_HTTP_ERROR",
                    f"Volc Ark image HTTP error: {exc}",
                ) from exc

            if resp.status_code < 200 or resp.status_code >= 300:
                raise ProviderCallError(
                    "PROVIDER_HTTP_ERROR",
                    f"Volc Ark API returned HTTP {resp.status_code}: {resp.text[:300]}",
                    status_code=resp.status_code,
                )

            try:
                payload = resp.json()
                data_list = payload.get("data") or []
                first_item = data_list[0]
            except Exception as exc:
                raise ProviderCallError(
                    "PROVIDER_INVALID_RESPONSE",
                    f"Invalid JSON structure from Volc Ark provider: {exc}",
                ) from exc

            image_bytes = await self._extract_image_bytes(client, first_item)
            mime_type = detect_image_mime(image_bytes) or "image/png"
            return ProviderGenerationResult(
                image_bytes=image_bytes,
                mime_type=mime_type,
                model=target_model,
                revised_prompt=str(first_item.get("revised_prompt") or ""),
                raw_metadata={"used_reference_image": reference_image is not None},
            )
        finally:
            if owns_client:
                await client.aclose()
