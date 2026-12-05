"""Wave 0 tests for reference image security, image providers, and asset store (TC-04 ~ TC-05)."""

from __future__ import annotations

import base64
import json
import re
import tempfile
import unittest
from pathlib import Path

import httpx

from services.vision.config import VisionSettings, load_settings
from services.vision.media import (
    AssetStore,
    FetchedImage,
    ReferenceImageError,
    ReferenceImageFetcher,
    build_minimal_png,
    detect_image_mime,
    parse_png_dimensions,
)
from services.vision.providers.base import ProviderCallError
from services.vision.providers.mock_provider import MockImageProvider
from services.vision.providers.openai_compat import OpenAICompatImageProvider
from services.vision.providers.registry import ProviderRegistry
from services.vision.providers.volc_ark import VolcArkImageProvider
from services.vision.schemas import VisionAssetResponse


SAMPLE_JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
SAMPLE_WEBP = b"RIFF\x1a\x00\x00\x00WEBPVP8 \x0e\x00\x00\x00" + (b"\x00" * 14)


class _OversizedChunkStream(httpx.AsyncByteStream):
    """Streams 10 chunks x 600 bytes (6000 bytes total) without Content-Length."""

    def __init__(self) -> None:
        self.chunks_emitted = 0

    async def __aiter__(self):
        header = build_minimal_png(8, 8)
        for idx in range(10):
            self.chunks_emitted += 1
            if idx == 0:
                yield header + (b"A" * (600 - len(header)))
            else:
                yield b"B" * 600


class TestMediaAndProviders(unittest.IsolatedAsyncioTestCase):
    """Covers TC-04 and TC-05."""

    async def test_tc04_reference_image_fetcher_happy_paths_and_security_guards(self) -> None:
        """TC-04: Cloud reference image fetching & 5+ security boundary guards."""
        png_bytes = build_minimal_png(24, 16)
        self.assertEqual(detect_image_mime(png_bytes), "image/png")
        self.assertEqual(detect_image_mime(SAMPLE_JPEG), "image/jpeg")
        self.assertEqual(detect_image_mime(SAMPLE_WEBP), "image/webp")
        self.assertIsNone(detect_image_mime(b"<html>404 Not Found</html>"))

        oversized_stream = _OversizedChunkStream()

        async def mock_handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if url == "https://img.allowed.com/cup.png":
                return httpx.Response(200, content=png_bytes, headers={"Content-Type": "image/png"})
            if url == "https://cdn.cloud-test.example/sku/earbuds/front.jpg":
                return httpx.Response(200, content=SAMPLE_JPEG, headers={"Content-Type": "image/jpeg"})
            if url == "https://cdn.cloud-test.example/sku/earbuds/side.webp":
                return httpx.Response(200, content=SAMPLE_WEBP, headers={"Content-Type": "image/webp"})
            if url == "https://img.allowed.com/oversized.png":
                return httpx.Response(200, stream=oversized_stream, headers={"Content-Type": "image/png"})
            if url == "https://img.allowed.com/timeout.png":
                raise httpx.ReadTimeout("Simulated cloud fetch timeout", request=request)
            if url == "https://img.allowed.com/notfound.png":
                return httpx.Response(404, content=b"missing")
            if url == "https://img.allowed.com/fake.png":
                return httpx.Response(
                    200,
                    content=b"<html>404 Not Found</html>",
                    headers={"Content-Type": "text/html"},
                )
            return httpx.Response(500, content=b"unexpected url")

        settings = VisionSettings(
            ref_image_base_url="https://cdn.cloud-test.example/sku",
            ref_image_allowed_hosts="cdn.cloud-test.example,img.allowed.com",
            ref_image_max_bytes=2048,
            ref_image_timeout_sec=3.0,
        )

        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_handler)) as client:
            fetcher = ReferenceImageFetcher(settings=settings, http_client=client)

            # 1. Valid full HTTPS URL (PNG) + relative paths (JPEG & WEBP)
            img_png = await fetcher.fetch("https://img.allowed.com/cup.png")
            self.assertEqual(img_png.mime_type, "image/png")
            self.assertEqual(img_png.resolved_url, "https://img.allowed.com/cup.png")
            self.assertEqual(img_png.data, png_bytes)

            self.assertEqual(
                fetcher.resolve_url("earbuds/front.jpg"),
                "https://cdn.cloud-test.example/sku/earbuds/front.jpg",
            )
            img_jpg = await fetcher.fetch("earbuds/front.jpg")
            self.assertEqual(img_jpg.mime_type, "image/jpeg")
            self.assertEqual(
                img_jpg.resolved_url,
                "https://cdn.cloud-test.example/sku/earbuds/front.jpg",
            )

            img_webp = await fetcher.fetch("earbuds/side.webp")
            self.assertEqual(img_webp.mime_type, "image/webp")

            # 2. Disallowed schemes (file://, ftp://) -> INVALID_REF_URL
            for bad_scheme_url in ("file:///C:/Windows/win.ini", "ftp://img.allowed.com/cup.png"):
                with self.subTest(bad_url=bad_scheme_url):
                    with self.assertRaises(ReferenceImageError) as ctx:
                        await fetcher.fetch(bad_scheme_url)
                    self.assertEqual(ctx.exception.error_code, "INVALID_REF_URL")
                    self.assertTrue(bool(ctx.exception.message))

            # 3. SSRF / untrusted host -> DISALLOWED_REF_HOST
            with self.assertRaises(ReferenceImageError) as ctx_host:
                await fetcher.fetch("https://evil.attacker.com/a.png")
            self.assertEqual(ctx_host.exception.error_code, "DISALLOWED_REF_HOST")

            # 4. Chunked response without Content-Length exceeding 2048 bytes -> REF_IMAGE_TOO_LARGE
            with self.assertRaises(ReferenceImageError) as ctx_large:
                await fetcher.fetch("https://img.allowed.com/oversized.png")
            self.assertEqual(ctx_large.exception.error_code, "REF_IMAGE_TOO_LARGE")
            self.assertLess(
                oversized_stream.chunks_emitted,
                10,
                "Streaming download must abort immediately once byte threshold is exceeded",
            )

            # 5. ReadTimeout -> REF_FETCH_TIMEOUT & HTTP 404 -> REF_FETCH_HTTP_ERROR
            with self.assertRaises(ReferenceImageError) as ctx_timeout:
                await fetcher.fetch("https://img.allowed.com/timeout.png")
            self.assertEqual(ctx_timeout.exception.error_code, "REF_FETCH_TIMEOUT")

            with self.assertRaises(ReferenceImageError) as ctx_http:
                await fetcher.fetch("https://img.allowed.com/notfound.png")
            self.assertEqual(ctx_http.exception.error_code, "REF_FETCH_HTTP_ERROR")

            # 6. HTML disguised as .png with 200 OK -> INVALID_IMAGE_MAGIC
            with self.assertRaises(ReferenceImageError) as ctx_magic:
                await fetcher.fetch("https://img.allowed.com/fake.png")
            self.assertEqual(ctx_magic.exception.error_code, "INVALID_IMAGE_MAGIC")

    async def test_tc05_providers_and_asset_store_persistence(self) -> None:
        """TC-05: mock / openai_compat / volc_ark providers & AssetStore persistence."""
        default_loaded = load_settings()
        self.assertIsInstance(default_loaded, VisionSettings)

        with tempfile.TemporaryDirectory() as tmp_dir:
            base_settings = VisionSettings(
                public_base_url="https://vision.commercecanvas.cn",
                storage_dir=Path(tmp_dir),
            )

            # 1. MockImageProvider deterministic PNG & exact IHDR dimensions
            mock_provider = MockImageProvider(base_settings)
            self.assertEqual(mock_provider.name, "mock")
            self.assertTrue(mock_provider.is_configured())
            mock_res = await mock_provider.generate(
                prompt="Studio lighting espresso machine",
                size="1536x1024",
            )
            self.assertEqual(mock_res.mime_type, "image/png")
            self.assertEqual(detect_image_mime(mock_res.image_bytes), "image/png")
            self.assertEqual(parse_png_dimensions(mock_res.image_bytes), (1536, 1024))

            # 2. OpenAICompatImageProvider: unconfigured guard + generations (JSON/b64_json) + edits (multipart/url)
            unconf_openai = OpenAICompatImageProvider(
                VisionSettings(storage_dir=Path(tmp_dir), openai_api_key="")
            )
            self.assertEqual(unconf_openai.name, "openai_compat")
            self.assertEqual(unconf_openai.default_model, "gpt-image-2.6")
            self.assertFalse(unconf_openai.is_configured())
            with self.assertRaises(ProviderCallError) as ctx_unconf_oa:
                await unconf_openai.generate(prompt="Test mug", size="1024x1024")
            self.assertEqual(ctx_unconf_oa.exception.error_code, "PROVIDER_NOT_CONFIGURED")

            sample_out_png = build_minimal_png(32, 32, rgb=(40, 120, 200))
            sample_ref_png = build_minimal_png(16, 16, rgb=(200, 80, 60))
            b64_png = base64.b64encode(sample_out_png).decode("ascii")
            captured_openai_requests: list[tuple[str, str, dict[str, str], bytes]] = []

            async def openai_handler(request: httpx.Request) -> httpx.Response:
                body_bytes = await request.aread()
                headers_lower = {k.lower(): v for k, v in request.headers.items()}
                captured_openai_requests.append(
                    (request.method, str(request.url), headers_lower, body_bytes)
                )
                if request.url.path.endswith("/v1/images/generations"):
                    return httpx.Response(
                        200,
                        json={"data": [{"b64_json": b64_png, "revised_prompt": "refined mug"}]},
                    )
                if request.url.path.endswith("/v1/images/edits"):
                    return httpx.Response(
                        200,
                        json={"data": [{"url": "https://cdn.openai.example/result/edited.png"}]},
                    )
                if str(request.url) == "https://cdn.openai.example/result/edited.png":
                    return httpx.Response(
                        200,
                        content=sample_out_png,
                        headers={"Content-Type": "image/png"},
                    )
                return httpx.Response(404, json={"error": "unknown route"})

            oa_settings = VisionSettings(
                storage_dir=Path(tmp_dir),
                openai_base_url="https://api.openai.example/v1",
                openai_api_key="sk-openai-test-key",
                openai_image_model="gpt-image-2.6",
            )
            async with httpx.AsyncClient(transport=httpx.MockTransport(openai_handler)) as oa_client:
                oa_provider = OpenAICompatImageProvider(oa_settings, http_client=oa_client)
                self.assertTrue(oa_provider.is_configured())
                self.assertEqual(oa_provider.default_model, "gpt-image-2.6")

                gen_res = await oa_provider.generate(prompt="Pure white background mug", size="1024x1024")
                self.assertEqual(gen_res.image_bytes, sample_out_png)
                self.assertEqual(parse_png_dimensions(gen_res.image_bytes), (32, 32))

                method_1, url_1, hdr_1, raw_1 = captured_openai_requests[0]
                self.assertEqual(method_1, "POST")
                self.assertTrue(url_1.endswith("/v1/images/generations"))
                self.assertEqual(hdr_1.get("authorization"), "Bearer sk-openai-test-key")
                self.assertTrue(hdr_1.get("content-type", "").startswith("application/json"))
                payload_1 = json.loads(raw_1.decode("utf-8"))
                self.assertEqual(payload_1["model"], "gpt-image-2.6")
                self.assertEqual(payload_1["size"], "1024x1024")

                ref_obj = FetchedImage(
                    data=sample_ref_png,
                    mime_type="image/png",
                    resolved_url="https://cdn.cloud-test.example/sku/mug.png",
                    filename="mug.png",
                )
                edit_res = await oa_provider.generate(
                    prompt="Keep mug identity on wooden desk",
                    size="1024x1024",
                    reference_image=ref_obj,
                )
                self.assertEqual(edit_res.image_bytes, sample_out_png)

                method_2, url_2, hdr_2, raw_2 = captured_openai_requests[1]
                self.assertEqual(method_2, "POST")
                self.assertTrue(url_2.endswith("/v1/images/edits"))
                self.assertEqual(hdr_2.get("authorization"), "Bearer sk-openai-test-key")
                self.assertIn("multipart/form-data; boundary=", hdr_2.get("content-type", ""))
                self.assertIn(b"\x89PNG\r\n\x1a\n", raw_2)
                self.assertIn(b"gpt-image-2.6", raw_2)
                self.assertEqual(captured_openai_requests[2][0], "GET")
                self.assertEqual(
                    captured_openai_requests[2][1],
                    "https://cdn.openai.example/result/edited.png",
                )

            # 3. VolcArkImageProvider: unconfigured guard + configured txt2img & ref Base64 img2img
            unconf_ark = VolcArkImageProvider(
                VisionSettings(storage_dir=Path(tmp_dir), ark_api_key="", ark_model_endpoint="")
            )
            self.assertEqual(unconf_ark.name, "volc_ark")
            self.assertFalse(unconf_ark.is_configured())
            with self.assertRaises(ProviderCallError) as ctx_unconf_ark:
                await unconf_ark.generate(prompt="Ark test", size="1024x1024")
            self.assertEqual(ctx_unconf_ark.exception.error_code, "PROVIDER_NOT_CONFIGURED")

            captured_ark_requests: list[tuple[dict[str, str], dict]] = []

            async def ark_handler(request: httpx.Request) -> httpx.Response:
                raw = await request.aread()
                hdrs = {k.lower(): v for k, v in request.headers.items()}
                captured_ark_requests.append((hdrs, json.loads(raw.decode("utf-8"))))
                return httpx.Response(200, json={"data": [{"b64_json": b64_png}]})

            ark_settings = VisionSettings(
                storage_dir=Path(tmp_dir),
                ark_base_url="https://ark.cn-beijing.volces.com/api/v3",
                ark_api_key="ark-secret-token",
                ark_model_endpoint="ep-20261205-seedream",
            )
            async with httpx.AsyncClient(transport=httpx.MockTransport(ark_handler)) as ark_client:
                ark_provider = VolcArkImageProvider(ark_settings, http_client=ark_client)
                self.assertTrue(ark_provider.is_configured())

                ark_txt_res = await ark_provider.generate(prompt="Ark studio mug", size="1024x1024")
                self.assertEqual(ark_txt_res.image_bytes, sample_out_png)
                ark_hdr_1, ark_body_1 = captured_ark_requests[0]
                self.assertEqual(ark_hdr_1.get("authorization"), "Bearer ark-secret-token")
                self.assertEqual(ark_body_1.get("model"), "ep-20261205-seedream")

                ref_b64_expected = base64.b64encode(sample_ref_png).decode("ascii")
                ark_img_res = await ark_provider.generate(
                    prompt="Ark reference mug",
                    size="1024x1024",
                    reference_image=ref_obj,
                )
                self.assertEqual(ark_img_res.image_bytes, sample_out_png)
                _, ark_body_2 = captured_ark_requests[1]
                self.assertEqual(ark_body_2.get("model"), "ep-20261205-seedream")
                self.assertIn(ref_b64_expected, json.dumps(ark_body_2))

            # Registry check
            registry = ProviderRegistry(base_settings)
            provider_infos = registry.list_providers()
            provider_names = {p.name for p in provider_infos}
            self.assertTrue({"mock", "openai_compat", "volc_ark"}.issubset(provider_names))
            self.assertEqual(registry.get("mock").name, "mock")

            # 4. AssetStore persistence, PUBLIC_BASE_URL/assets/... URL & path traversal rejection
            store = AssetStore(base_settings)
            asset_record = VisionAssetResponse(
                asset_id="asset_tc05_01",
                image_url="",
                source_product_id="sku-01",
                provider="mock",
                model="mock-v1",
                scene_type="white_bg",
                aspect_ratio="1:1",
                size="1024x1024",
                prompt_mode="structured",
                final_prompt="test prompt",
                used_reference_image=False,
                status="succeeded",
                latency_ms=12,
                created_at="2026-12-05T00:00:00Z",
            )
            saved_asset = store.save_asset("asset_tc05_01", sample_out_png, asset_record)
            self.assertRegex(
                saved_asset.image_url,
                r"^https://vision\.commercecanvas\.cn/assets/generated/\d{8}/asset_tc05_01\.png$",
            )

            matched_files = list((Path(tmp_dir) / "generated").glob("*/asset_tc05_01.png"))
            self.assertEqual(len(matched_files), 1)
            self.assertTrue(re.match(r"^\d{8}$", matched_files[0].parent.name))
            self.assertEqual(matched_files[0].read_bytes(), sample_out_png)

            listed = store.list_assets(limit=10, product_id="sku-01")
            self.assertEqual(listed.total, 1)
            self.assertEqual(listed.items[0].asset_id, "asset_tc05_01")

            task_record = VisionAssetResponse(
                task_id="task_tc05_01",
                asset_id="asset_tc05_01",
                image_url=saved_asset.image_url,
                source_product_id="sku-01",
                provider="mock",
                model="mock-v1",
                scene_type="white_bg",
                aspect_ratio="1:1",
                size="1024x1024",
                prompt_mode="structured",
                final_prompt="test prompt",
                used_reference_image=False,
                status="succeeded",
                latency_ms=15,
                created_at="2026-12-05T00:00:00Z",
            )
            store.save_task(task_record)
            loaded_task = store.get_task("task_tc05_01")
            self.assertIsNotNone(loaded_task)
            assert loaded_task is not None
            self.assertEqual(loaded_task.task_id, "task_tc05_01")

            for illegal_id in ("../etc", "..\\secret", "sub/task", "sub\\task"):
                with self.subTest(illegal_task_id=illegal_id):
                    try:
                        res_illegal = store.get_task(illegal_id)
                    except ValueError:
                        res_illegal = None
                    self.assertIsNone(res_illegal)


if __name__ == "__main__":
    unittest.main()
