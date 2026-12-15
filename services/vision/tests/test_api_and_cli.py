"""Wave 0 tests for REST API endpoints, fallback/compare flows, Workbench UI routes & CLI (TC-13 ~ TC-14)."""

from __future__ import annotations

import contextlib
import io
import os
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlparse

import httpx
from fastapi.testclient import TestClient

from services.vision.cli import run_cli
from services.vision.config import VisionSettings
from services.vision.main import create_app
from services.vision.media import AssetStore, ReferenceImageFetcher, build_minimal_png
from services.vision.service import VisionGenerationService


REPO_ROOT = Path(__file__).resolve().parents[3]


def _snapshot_repo_files(root: Path) -> set[str]:
    """Return relative POSIX paths of all non-.git and non-__pycache__ files under repo root."""
    files: set[str] = set()
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        rel_parts = path.relative_to(root).parts
        if ".git" in rel_parts or "__pycache__" in rel_parts or path.suffix == ".pyc":
            continue
        files.add(path.relative_to(root).as_posix())
    return files


class TestApiAndCli(unittest.TestCase):
    """Covers TC-13 and TC-14."""

    def test_tc13_rest_generate_fallback_compare_and_static_asset_roundtrip(self) -> None:
        """TC-13: REST /generate (ref ok, fallback=True, fallback=False), /compare (single ref fetch) & /assets."""
        ref_png = build_minimal_png(24, 24, rgb=(80, 140, 210))
        fetch_counts: dict[str, int] = {}

        async def mock_cloud_handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            fetch_counts[url] = fetch_counts.get(url, 0) + 1
            if url in (
                "https://cdn.cloud-test.example/sku/speaker.png",
                "https://cdn.cloud-test.example/sku/compare-lamp.png",
            ):
                return httpx.Response(200, content=ref_png, headers={"Content-Type": "image/png"})
            if url == "https://cdn.cloud-test.example/sku/broken.png":
                return httpx.Response(404, content=b"Not Found")
            return httpx.Response(500, content=b"Unexpected URL")

        with tempfile.TemporaryDirectory() as tmp_dir:
            settings = VisionSettings(
                default_provider="mock",
                public_base_url="http://testserver",
                agentarts_server_url="https://vision.commercecanvas.cn",
                storage_dir=Path(tmp_dir),
                ref_image_base_url="https://cdn.cloud-test.example/sku",
                ref_image_allowed_hosts="cdn.cloud-test.example",
            )
            http_client = httpx.AsyncClient(transport=httpx.MockTransport(mock_cloud_handler))
            try:
                fetcher = ReferenceImageFetcher(settings=settings, http_client=http_client)
                store = AssetStore(settings=settings)
                service = VisionGenerationService(settings=settings, fetcher=fetcher, store=store)
                app = create_app(settings=settings, service=service)

                with TestClient(app) as client:
                    # Auxiliary discovery routes sanity check
                    self.assertEqual(client.get("/api/v1/vision/providers").status_code, 200)
                    self.assertEqual(client.get("/api/v1/vision/templates").status_code, 200)
                    self.assertEqual(client.get("/api/v1/vision/agentarts-schema").status_code, 200)

                    # 1. Valid cloud reference image -> succeeded + used_reference_image=True + 200 PNG asset
                    r_ok = client.post(
                        "/api/v1/vision/generate",
                        json={
                            "product_id": "sku-spk-01",
                            "product_name": "Bluetooth Speaker",
                            "selling_points": "360度环绕音, IPX7防水",
                            "reference_image_url": "https://cdn.cloud-test.example/sku/speaker.png",
                            "scene_type": "lifestyle",
                            "aspect_ratio": "3:2",
                            "provider": "mock",
                        },
                    )
                    self.assertEqual(r_ok.status_code, 200)
                    body_ok = r_ok.json()
                    self.assertEqual(body_ok["status"], "succeeded")
                    self.assertTrue(body_ok["used_reference_image"])
                    self.assertTrue(body_ok["image_url"].startswith("http://testserver/assets/"))

                    asset_path = urlparse(body_ok["image_url"]).path
                    r_static = client.get(asset_path)
                    self.assertEqual(r_static.status_code, 200)
                    self.assertIn("image/png", r_static.headers.get("content-type", ""))
                    self.assertTrue(r_static.content.startswith(b"\x89PNG\r\n\x1a\n"))

                    # 2. Broken reference URL + fallback_to_txt2img=True -> degraded txt2img succeeded
                    r_fb = client.post(
                        "/api/v1/vision/generate",
                        json={
                            "product_id": "sku-spk-02",
                            "product_name": "Bluetooth Speaker",
                            "selling_points": ["IPX7防水", "12h续航"],
                            "reference_image_url": "https://cdn.cloud-test.example/sku/broken.png",
                            "fallback_to_txt2img": True,
                            "provider": "mock",
                        },
                    )
                    self.assertEqual(r_fb.status_code, 200)
                    body_fb = r_fb.json()
                    self.assertEqual(body_fb["status"], "succeeded")
                    self.assertFalse(body_fb["used_reference_image"])
                    self.assertEqual(body_fb["error_code"], "REF_IMAGE_FALLBACK")
                    self.assertTrue(body_fb["image_url"].startswith("http://testserver/assets/"))

                    # 3. Broken reference URL + fallback_to_txt2img=False -> structured failure
                    r_fail = client.post(
                        "/api/v1/vision/generate",
                        json={
                            "product_id": "sku-spk-03",
                            "product_name": "Bluetooth Speaker",
                            "reference_image_url": "https://cdn.cloud-test.example/sku/broken.png",
                            "fallback_to_txt2img": False,
                            "provider": "mock",
                        },
                    )
                    self.assertEqual(r_fail.status_code, 200)
                    body_fail = r_fail.json()
                    self.assertEqual(body_fail["status"], "failed")
                    self.assertEqual(body_fail["image_url"], "")
                    self.assertFalse(body_fail["used_reference_image"])
                    self.assertEqual(body_fail["error_code"], "REF_FETCH_HTTP_ERROR")

                    # 4. /compare fetches cloud reference image ONCE & returns paired raw_baseline + structured
                    r_cmp = client.post(
                        "/api/v1/vision/compare",
                        json={
                            "product_id": "sku-lamp-01",
                            "product_name": "Nordic Bedside Lamp",
                            "selling_points": "无级调光, 暖白护眼",
                            "reference_image_url": "compare-lamp.png",
                            "user_prompt": "放在极简卧室床头柜上",
                            "scene_type": "detail_banner",
                            "aspect_ratio": "3:2",
                            "provider": "mock",
                        },
                    )
                    self.assertEqual(r_cmp.status_code, 200)
                    body_cmp = r_cmp.json()
                    self.assertEqual(
                        body_cmp["reference_image_resolved_url"],
                        "https://cdn.cloud-test.example/sku/compare-lamp.png",
                    )
                    self.assertEqual(
                        fetch_counts.get("https://cdn.cloud-test.example/sku/compare-lamp.png"),
                        1,
                        "/compare must fetch the cloud reference image only once",
                    )
                    raw_res = body_cmp["raw_baseline"]
                    struct_res = body_cmp["structured"]
                    self.assertEqual(raw_res["status"], "succeeded")
                    self.assertEqual(struct_res["status"], "succeeded")
                    self.assertEqual(raw_res["prompt_mode"], "raw_baseline")
                    self.assertEqual(struct_res["prompt_mode"], "structured")
                    self.assertTrue(raw_res["used_reference_image"])
                    self.assertTrue(struct_res["used_reference_image"])
                    self.assertNotEqual(raw_res["asset_id"], struct_res["asset_id"])
                    self.assertIsInstance(body_cmp.get("prompt_diff_summary"), dict)
                    self.assertGreater(len(body_cmp["prompt_diff_summary"]), 0)

                    # 5. /assets list reflects persisted succeeded assets (1 + 1 + 2 = 4)
                    r_assets = client.get("/api/v1/vision/assets?limit=20")
                    self.assertEqual(r_assets.status_code, 200)
                    assets_data = r_assets.json()
                    self.assertEqual(assets_data["total"], 4)
                    self.assertEqual(len(assets_data["items"]), 4)
            finally:
                # Close async client cleanly without starting a socket event loop if unused
                pass

    def test_tc14_workbench_static_routes_and_cli_zero_residue_execution(self) -> None:
        """TC-14: GET / redirect + /workbench/* static assets + run_cli(--compare --temp-storage --pack-skill-temp)."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            settings = VisionSettings(
                default_provider="mock",
                public_base_url="http://testserver",
                storage_dir=Path(tmp_dir),
            )
            app = create_app(settings=settings)

            with TestClient(app) as client:
                r_root = client.get("/", follow_redirects=False)
                self.assertIn(r_root.status_code, (302, 307))
                self.assertTrue(r_root.headers.get("location", "").endswith("/workbench/"))

                r_index = client.get("/workbench/")
                self.assertEqual(r_index.status_code, 200)
                self.assertIn("text/html", r_index.headers.get("content-type", "").lower())

                r_css = client.get("/workbench/styles.css")
                self.assertEqual(r_css.status_code, 200)
                self.assertIn("css", r_css.headers.get("content-type", "").lower())

                r_js = client.get("/workbench/app.js")
                self.assertEqual(r_js.status_code, 200)
                self.assertIn("javascript", r_js.headers.get("content-type", "").lower())

        before_tree = _snapshot_repo_files(REPO_ROOT)
        prev_cwd = Path.cwd()
        stdout_buf = io.StringIO()
        try:
            os.chdir(REPO_ROOT)
            with contextlib.redirect_stdout(stdout_buf):
                exit_code = run_cli(
                    [
                        "--provider",
                        "mock",
                        "--product-name",
                        "Camping Lantern",
                        "--selling-points",
                        "防水, 太阳能充电",
                        "--compare",
                        "--temp-storage",
                        "--pack-skill-temp",
                    ]
                )
        finally:
            os.chdir(prev_cwd)

        self.assertEqual(exit_code, 0, f"CLI exited non-zero, output:\n{stdout_buf.getvalue()}")
        after_tree = _snapshot_repo_files(REPO_ROOT)
        self.assertEqual(
            after_tree,
            before_tree,
            f"CLI left unexpected files in repo working tree: {after_tree ^ before_tree}",
        )


if __name__ == "__main__":
    unittest.main()
