"""Wave 0 tests for Huawei Cloud AgentArts Skill, OpenAPI 3.0.3, Auth, Async & Dual MCP (TC-06 ~ TC-12)."""

from __future__ import annotations

import ast
import asyncio
import importlib.util
import json
import re
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
from fastapi.testclient import TestClient

from services.vision.agentarts_schema import (
    build_agentarts_openapi_schema,
    resolve_agentarts_server_url,
    validate_agentarts_server_url,
)
from services.vision.config import VisionSettings
from services.vision.main import create_app
from services.vision.media import AssetStore, FetchedImage, build_minimal_png
from services.vision.providers.base import BaseImageProvider, ProviderGenerationResult
from services.vision.providers.registry import ProviderRegistry
from services.vision.schemas import VisionAssetResponse
from services.vision.service import VisionGenerationService
from services.vision.skill_packager import (
    SkillPackageError,
    SkillPackageReport,
    pack_agentarts_skill,
    validate_skill_directory,
)


REPO_ROOT = Path(__file__).resolve().parents[3]
SKILL_DIR = REPO_ROOT / "skills" / "image-generation"
SKILL_CLIENT_PATH = SKILL_DIR / "scripts" / "vision_skill_client.py"
STATIC_OPENAPI_PATH = REPO_ROOT / "docs" / "contracts" / "vision-agentarts-openapi.json"

EXPECTED_MCP_TOOLS = {
    "generate_commerce_image",
    "submit_image_generation_task",
    "get_image_generation_task",
    "compare_commerce_image",
    "list_vision_templates_and_providers",
}


def _assert_zero_anyof_oneof_null(
    test_case: unittest.TestCase,
    node: Any,
    trail: str = "$",
) -> None:
    """Recursively verify that no dict contains anyOf, oneOf, or type=='null'."""
    if isinstance(node, dict):
        test_case.assertNotIn("anyOf", node, f"Forbidden 'anyOf' at {trail}")
        test_case.assertNotIn("oneOf", node, f"Forbidden 'oneOf' at {trail}")
        node_type = node.get("type")
        test_case.assertNotEqual(node_type, "null", f"Forbidden type='null' at {trail}")
        if isinstance(node_type, list):
            test_case.assertNotIn("null", node_type, f"Forbidden null in type list at {trail}")
        for key, val in node.items():
            _assert_zero_anyof_oneof_null(test_case, val, f"{trail}.{key}")
    elif isinstance(node, list):
        for idx, item in enumerate(node):
            _assert_zero_anyof_oneof_null(test_case, item, f"{trail}[{idx}]")


def _collect_property_defs(node: Any, prop_name: str, found: list[dict[str, Any]]) -> None:
    if isinstance(node, dict):
        props = node.get("properties")
        if isinstance(props, dict) and isinstance(props.get(prop_name), dict):
            found.append(props[prop_name])
        for val in node.values():
            _collect_property_defs(val, prop_name, found)
    elif isinstance(node, list):
        for item in node:
            _collect_property_defs(item, prop_name, found)


class _SlowTestProvider(BaseImageProvider):
    """Fixed 0.25s delay provider for TC-10 soft wait_timeout_seconds verification."""

    name = "slow_mock"
    default_model = "slow-mock-v1"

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
        await asyncio.sleep(0.25)
        width, height = (int(dim) for dim in size.split("x"))
        return ProviderGenerationResult(
            image_bytes=build_minimal_png(width, height),
            mime_type="image/png",
            model=model or self.default_model,
        )


class _StreamingASGITransport(httpx.AsyncBaseTransport):
    """Real-time streaming ASGI transport so httpx.AsyncClient.stream() yields SSE frames incrementally."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        req_body = await request.aread()
        req_sent = False
        disconnect_event = asyncio.Event()
        loop = asyncio.get_running_loop()
        start_future: asyncio.Future[tuple[int, list[tuple[bytes, bytes]]]] = loop.create_future()
        body_queue: asyncio.Queue[bytes | None] = asyncio.Queue()

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": request.method,
            "headers": [(k.lower(), v) for k, v in request.headers.raw],
            "scheme": request.url.scheme,
            "path": request.url.path,
            "raw_path": request.url.raw_path.split(b"?")[0],
            "query_string": request.url.query,
            "server": (request.url.host or "testserver", request.url.port or 80),
            "client": ("127.0.0.1", 50000),
            "root_path": "",
        }

        async def receive() -> dict[str, Any]:
            nonlocal req_sent
            if not req_sent:
                req_sent = True
                return {"type": "http.request", "body": req_body, "more_body": False}
            await disconnect_event.wait()
            return {"type": "http.disconnect"}

        async def send(message: dict[str, Any]) -> None:
            msg_type = message["type"]
            if msg_type == "http.response.start":
                if not start_future.done():
                    start_future.set_result((message["status"], list(message.get("headers", []))))
            elif msg_type == "http.response.body":
                chunk = message.get("body", b"")
                if chunk:
                    await body_queue.put(chunk)
                if not message.get("more_body", False):
                    await body_queue.put(None)

        async def run_asgi() -> None:
            try:
                await self.app(scope, receive, send)
            except Exception as exc:
                if not start_future.done():
                    start_future.set_exception(exc)
            finally:
                disconnect_event.set()
                await body_queue.put(None)

        app_task = asyncio.create_task(run_asgi())
        status_code, raw_headers = await asyncio.wait_for(start_future, timeout=5.0)

        class _LiveByteStream(httpx.AsyncByteStream):
            async def __aiter__(self):
                while True:
                    chunk = await body_queue.get()
                    if chunk is None:
                        break
                    yield chunk

            async def aclose(self) -> None:
                disconnect_event.set()
                await asyncio.wait_for(app_task, timeout=3.0)

        return httpx.Response(status_code, headers=raw_headers, stream=_LiveByteStream())


async def _read_next_sse_event(lines_iter: Any, timeout: float = 3.0) -> tuple[str, str]:
    """Read one SSE event frame (event_name, joined_data) from an async line iterator."""
    event_name = "message"
    data_lines: list[str] = []
    while True:
        line = await asyncio.wait_for(anext(lines_iter), timeout=timeout)
        if line == "":
            if data_lines:
                return event_name, "\n".join(data_lines)
            event_name = "message"
            continue
        if line.startswith(":"):
            continue
        if line.startswith("event:"):
            event_name = line[len("event:") :].strip()
        elif line.startswith("data:"):
            data_lines.append(line[len("data:") :].strip())


def _extract_mcp_json_payload(resp: httpx.Response) -> dict[str, Any]:
    """Parse Streamable HTTP response supporting either application/json or text/event-stream."""
    ctype = resp.headers.get("content-type", "").lower()
    if "text/event-stream" in ctype:
        for line in resp.text.splitlines():
            if line.startswith("data:"):
                return json.loads(line[len("data:") :].strip())
        raise AssertionError(f"No SSE data frame in response: {resp.text!r}")
    return resp.json()


class TestAgentArtsCompliance(unittest.IsolatedAsyncioTestCase):
    """Covers TC-06 through TC-12."""

    def test_tc06_agentarts_skill_structure_and_zip_packaging(self) -> None:
        """TC-06: image-generation Skill directory validation, <5MB POSIX ZIP & mismatch rejection."""
        self.assertTrue(SKILL_DIR.is_dir(), f"Missing skill directory: {SKILL_DIR}")
        skill_md_path = SKILL_DIR / "SKILL.md"
        self.assertTrue(skill_md_path.is_file(), "Missing SKILL.md")
        self.assertTrue(
            (SKILL_DIR / "references" / "ecommerce-visual-guidelines.md").is_file(),
            "Missing references/ecommerce-visual-guidelines.md",
        )
        self.assertTrue(SKILL_CLIENT_PATH.is_file(), "Missing scripts/vision_skill_client.py")

        meta = validate_skill_directory(SKILL_DIR)
        self.assertEqual(meta.get("name"), "image-generation")

        skill_md_text = skill_md_path.read_text(encoding="utf-8")
        self.assertTrue(skill_md_text.startswith("---"))
        for tool_name in EXPECTED_MCP_TOOLS:
            self.assertIn(
                tool_name,
                skill_md_text,
                f"SKILL.md must reference MCP tool {tool_name}",
            )

        with tempfile.TemporaryDirectory() as tmp_dir:
            zip_out = Path(tmp_dir) / "image-generation.zip"
            report = pack_agentarts_skill(zip_out, SKILL_DIR)
            self.assertIsInstance(report, SkillPackageReport)
            self.assertEqual(report.skill_name, "image-generation")
            self.assertTrue(Path(report.zip_path).is_file())
            self.assertGreater(report.total_bytes, 0)

            zip_size = zip_out.stat().st_size
            self.assertLess(zip_size, 5 * 1024 * 1024, "Skill ZIP must be < 5MB")

            with zipfile.ZipFile(zip_out, "r") as zf:
                names = zf.namelist()
                self.assertGreater(len(names), 0)
                for entry in names:
                    self.assertNotIn("\\", entry, f"Archive entry must use POSIX '/': {entry}")
                    self.assertTrue(
                        entry.startswith("image-generation/"),
                        f"Archive entry must be rooted under image-generation/: {entry}",
                    )
                    self.assertNotIn("__pycache__", entry)
                    self.assertFalse(entry.endswith(".pyc"))

                self.assertIn("image-generation/SKILL.md", names)
                self.assertIn(
                    "image-generation/references/ecommerce-visual-guidelines.md",
                    names,
                )
                self.assertIn(
                    "image-generation/scripts/vision_skill_client.py",
                    names,
                )

            # Negative case: directory name != YAML frontmatter name
            mismatch_dir = Path(tmp_dir) / "wrong-skill-folder"
            mismatch_dir.mkdir(parents=True, exist_ok=True)
            (mismatch_dir / "SKILL.md").write_text(
                "---\nname: image-generation\ndescription: mismatch test\n---\n# Test\n",
                encoding="utf-8",
            )
            with self.assertRaises(SkillPackageError):
                validate_skill_directory(mismatch_dir)
            with self.assertRaises(SkillPackageError):
                pack_agentarts_skill(Path(tmp_dir) / "bad.zip", mismatch_dir)

    def test_tc07_vision_skill_client_stdlib_ast_audit_and_async_polling(self) -> None:
        """TC-07: 100% Python stdlib AST audit & async task polling in vision_skill_client.py."""
        source_code = SKILL_CLIENT_PATH.read_text(encoding="utf-8")
        tree = ast.parse(source_code, filename=str(SKILL_CLIENT_PATH))

        imported_roots: set[str] = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    imported_roots.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom):
                if node.level == 0 and node.module:
                    imported_roots.add(node.module.split(".")[0])

        imported_roots.discard("__future__")
        non_stdlib = imported_roots - set(sys.stdlib_module_names)
        self.assertEqual(
            non_stdlib,
            set(),
            f"Sandbox skill script must only import Python stdlib modules, found third-party: {non_stdlib}",
        )

        spec = importlib.util.spec_from_file_location("vision_skill_client_test_mod", SKILL_CLIENT_PATH)
        self.assertIsNotNone(spec)
        assert spec is not None and spec.loader is not None
        module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = module
        try:
            spec.loader.exec_module(module)
        finally:
            sys.modules.pop(spec.name, None)

        calls: list[tuple[str, str, dict[str, str], bytes | None]] = []
        responses: list[tuple[int, dict[str, Any]]] = [
            (
                200,
                {
                    "task_id": "task_demo1",
                    "asset_id": "asset_demo1",
                    "status": "running",
                    "image_url": "",
                },
            ),
            (
                200,
                {
                    "task_id": "task_demo1",
                    "asset_id": "asset_demo1",
                    "status": "running",
                    "image_url": "",
                },
            ),
            (
                200,
                {
                    "task_id": "task_demo1",
                    "asset_id": "asset_demo1",
                    "status": "succeeded",
                    "image_url": "https://vision.commercecanvas.cn/assets/generated/20261205/a.png",
                },
            ),
        ]

        def fake_http_func(
            method: str,
            url: str,
            headers: dict[str, str],
            body: bytes | None,
        ) -> tuple[int, dict[str, Any]]:
            idx = len(calls)
            calls.append((method, url, headers, body))
            return responses[idx]

        final_asset = module.run_skill_request(
            base_url="https://vision.commercecanvas.cn",
            payload={"product_name": "Outdoor Lantern", "selling_points": "太阳能, IP65防水"},
            api_key="skill-secret-key",
            async_submit=False,
            poll_interval=0.01,
            max_wait=5.0,
            http_func=fake_http_func,
        )

        self.assertEqual(len(calls), 3)
        self.assertEqual(calls[0][0].upper(), "POST")
        self.assertEqual(calls[1][0].upper(), "GET")
        self.assertEqual(calls[2][0].upper(), "GET")
        self.assertIn("task_demo1", calls[1][1])
        self.assertIn("task_demo1", calls[2][1])

        for _, _, hdrs, _ in calls:
            lower_hdrs = {k.lower(): v for k, v in hdrs.items()}
            has_auth = (
                lower_hdrs.get("authorization") == "Bearer skill-secret-key"
                or lower_hdrs.get("x-api-key") == "skill-secret-key"
            )
            self.assertTrue(has_auth, f"Expected API key header in {hdrs}")

        self.assertEqual(final_asset["status"], "succeeded")
        self.assertEqual(
            final_asset["image_url"],
            "https://vision.commercecanvas.cn/assets/generated/20261205/a.png",
        )

    def test_tc08_agentarts_openapi_303_https_and_zero_anyof_null_hardening(self) -> None:
        """TC-08: Public HTTPS server URL checks & OpenAPI 3.0.3 zero anyOf/oneOf/null hardening."""
        invalid_urls = [
            "http://example.com",
            "https://localhost:8002",
            "https://127.0.0.1",
            "https://192.168.1.10",
        ]
        for bad_url in invalid_urls:
            with self.subTest(bad_server_url=bad_url):
                valid, reason = validate_agentarts_server_url(bad_url)
                self.assertFalse(valid, f"Expected {bad_url} to be rejected")
                self.assertTrue(isinstance(reason, str) and len(reason.strip()) > 0)

        ok_valid, _ = validate_agentarts_server_url("https://vision.commercecanvas.cn")
        self.assertTrue(ok_valid)

        resolved_tuple = resolve_agentarts_server_url(
            VisionSettings(agentarts_server_url="https://vision.commercecanvas.cn")
        )
        self.assertEqual(len(resolved_tuple), 4)
        self.assertEqual(resolved_tuple[0], "https://vision.commercecanvas.cn")
        self.assertTrue(resolved_tuple[1])

        dyn_schema = build_agentarts_openapi_schema("https://vision.commercecanvas.cn")
        self.assertTrue(STATIC_OPENAPI_PATH.is_file(), f"Missing {STATIC_OPENAPI_PATH}")
        static_schema = json.loads(STATIC_OPENAPI_PATH.read_text(encoding="utf-8"))

        for label, schema in (("dynamic", dyn_schema), ("static", static_schema)):
            with self.subTest(schema_source=label):
                self.assertEqual(schema.get("openapi"), "3.0.3")
                servers = schema.get("servers", [])
                self.assertGreaterEqual(len(servers), 1)
                srv_valid, srv_reason = validate_agentarts_server_url(servers[0]["url"])
                self.assertTrue(srv_valid, f"{label} server URL invalid: {srv_reason}")

                paths = schema.get("paths", {})
                op_count = 0
                for path_key, path_item in paths.items():
                    for http_method, op_spec in path_item.items():
                        if http_method.startswith("x-"):
                            continue
                        self.assertIn(
                            http_method,
                            {"get", "post"},
                            f"Unsupported method {http_method} on {path_key}",
                        )
                        op_count += 1
                        op_id = op_spec.get("operationId", "")
                        self.assertRegex(op_id, r"^[a-z0-9_]+$")

                self.assertEqual(op_count, 4, f"{label} schema must expose exactly 4 operations")
                _assert_zero_anyof_oneof_null(self, schema)

                selling_point_defs: list[dict[str, Any]] = []
                _collect_property_defs(schema, "selling_points", selling_point_defs)
                self.assertGreaterEqual(len(selling_point_defs), 1)
                for sp_def in selling_point_defs:
                    self.assertEqual(sp_def.get("type"), "string")

        self.assertEqual(set(dyn_schema["paths"].keys()), set(static_schema["paths"].keys()))

    def test_tc09_three_way_api_key_auth_and_public_route_exemptions(self) -> None:
        """TC-09: Bearer / X-API-Key / ?api_key= auth & public exemption for /health, /assets/*, /workbench/."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            settings = VisionSettings(
                vision_api_key="agy-secret-999",
                default_provider="mock",
                public_base_url="http://testserver",
                storage_dir=Path(tmp_dir),
            )
            store = AssetStore(settings)
            png_bytes = build_minimal_png(16, 16)
            saved = store.save_asset(
                "asset_public_01",
                png_bytes,
                VisionAssetResponse(
                    asset_id="asset_public_01",
                    image_url="",
                    source_product_id="sku-auth",
                    provider="mock",
                    model="mock-v1",
                    scene_type="white_bg",
                    aspect_ratio="1:1",
                    size="1024x1024",
                    prompt_mode="structured",
                    final_prompt="auth test",
                    used_reference_image=False,
                    status="succeeded",
                    latency_ms=5,
                    created_at="2026-12-05T00:00:00Z",
                ),
            )
            asset_path = urlparse(saved.image_url).path

            service = VisionGenerationService(settings=settings, store=store)
            app = create_app(settings=settings, service=service)
            mcp_ping = {"jsonrpc": "2.0", "id": 1, "method": "ping"}

            with TestClient(app) as client:
                # 1. Unauthenticated protected routes -> 401 UNAUTHORIZED
                r_unauth_rest = client.get("/api/v1/vision/templates")
                self.assertEqual(r_unauth_rest.status_code, 401)
                body_rest = r_unauth_rest.json()
                err_rest = body_rest.get("error_code") or (
                    body_rest.get("detail", {}).get("error_code")
                    if isinstance(body_rest.get("detail"), dict)
                    else None
                )
                self.assertEqual(err_rest, "UNAUTHORIZED")

                r_unauth_mcp = client.post(
                    "/mcp",
                    json=mcp_ping,
                    headers={"Accept": "application/json, text/event-stream"},
                )
                self.assertEqual(r_unauth_mcp.status_code, 401)
                body_mcp = r_unauth_mcp.json()
                err_mcp = body_mcp.get("error_code") or (
                    body_mcp.get("detail", {}).get("error_code")
                    if isinstance(body_mcp.get("detail"), dict)
                    else None
                )
                self.assertEqual(err_mcp, "UNAUTHORIZED")

                # 2. Three credential positions -> 200 OK
                auth_variants = [
                    ({"Authorization": "Bearer agy-secret-999"}, ""),
                    ({"X-API-Key": "agy-secret-999"}, ""),
                    ({}, "?api_key=agy-secret-999"),
                ]
                for extra_headers, query_suffix in auth_variants:
                    with self.subTest(headers=extra_headers, query=query_suffix):
                        r_ok_rest = client.get(
                            f"/api/v1/vision/templates{query_suffix}",
                            headers=extra_headers,
                        )
                        self.assertEqual(r_ok_rest.status_code, 200)

                        mcp_headers = {
                            "Accept": "application/json, text/event-stream",
                            **extra_headers,
                        }
                        r_ok_mcp = client.post(
                            f"/mcp{query_suffix}",
                            json=mcp_ping,
                            headers=mcp_headers,
                        )
                        self.assertEqual(r_ok_mcp.status_code, 200)

                # 3. Public routes exempt without credentials -> 200 OK
                self.assertEqual(client.get("/health").status_code, 200)

                r_asset = client.get(asset_path)
                self.assertEqual(r_asset.status_code, 200)
                self.assertIn("image/png", r_asset.headers.get("content-type", ""))
                self.assertEqual(r_asset.content, png_bytes)

                r_wb = client.get("/workbench/")
                self.assertEqual(r_wb.status_code, 200)

    async def test_tc10_async_task_submission_and_soft_wait_timeout_continues_in_background(self) -> None:
        """TC-10: Async /tasks + soft wait_timeout_seconds on /generate without cancelling background coroutine."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            settings = VisionSettings(
                default_provider="slow_mock",
                public_base_url="http://testserver",
                storage_dir=Path(tmp_dir),
            )
            registry = ProviderRegistry(settings)
            registry.register(_SlowTestProvider())
            store = AssetStore(settings)
            service = VisionGenerationService(settings=settings, registry=registry, store=store)
            app = create_app(settings=settings, service=service)

            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://testserver",
            ) as client:
                # 1. Explicit async task submission
                t0 = time.perf_counter()
                r_submit = await client.post(
                    "/api/v1/vision/tasks",
                    json={"product_name": "Async Coffee Grinder", "provider": "slow_mock"},
                )
                elapsed_submit = time.perf_counter() - t0
                self.assertEqual(r_submit.status_code, 200)
                self.assertLess(elapsed_submit, 0.15)
                task_1 = r_submit.json()
                self.assertEqual(task_1["status"], "running")
                self.assertTrue(bool(task_1.get("task_id")))

                # 2. Synchronous endpoint hitting soft wait_timeout_seconds=0.05
                t1 = time.perf_counter()
                r_soft = await client.post(
                    "/api/v1/vision/generate",
                    json={
                        "product_name": "Soft Timeout Kettle",
                        "provider": "slow_mock",
                        "wait_timeout_seconds": 0.05,
                    },
                )
                elapsed_soft = time.perf_counter() - t1
                self.assertEqual(r_soft.status_code, 200)
                self.assertLess(elapsed_soft, 0.15)
                task_2 = r_soft.json()
                self.assertEqual(task_2["status"], "running")
                self.assertTrue(bool(task_2.get("task_id")))
                self.assertNotEqual(task_1["task_id"], task_2["task_id"])

                # 3. Wait 0.30s+ for background 0.25s tasks to finish and persist PNGs
                await asyncio.sleep(0.32)

                for tid in (task_1["task_id"], task_2["task_id"]):
                    r_poll = await client.get(f"/api/v1/vision/tasks/{tid}")
                    self.assertEqual(r_poll.status_code, 200)
                    polled = r_poll.json()
                    self.assertEqual(polled["status"], "succeeded")
                    self.assertTrue(polled["image_url"].startswith("http://testserver/assets/"))

                    asset_rel = urlparse(polled["image_url"]).path
                    r_img = await client.get(asset_rel)
                    self.assertEqual(r_img.status_code, 200)
                    self.assertTrue(r_img.content.startswith(b"\x89PNG\r\n\x1a\n"))

                # 4. Unknown task -> 404 TASK_NOT_FOUND
                r_missing = await client.get("/api/v1/vision/tasks/task_unknown")
                self.assertEqual(r_missing.status_code, 404)
                self.assertIn("TASK_NOT_FOUND", json.dumps(r_missing.json()))

    async def test_tc11_mcp_streamable_http_full_lifecycle(self) -> None:
        """TC-11: Streamable HTTP POST /mcp lifecycle (initialize -> initialized -> ping -> tools/list -> 5 tools/call)."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            settings = VisionSettings(
                default_provider="mock",
                public_base_url="http://testserver",
                storage_dir=Path(tmp_dir),
            )
            app = create_app(settings=settings)
            base_headers = {"Accept": "application/json, text/event-stream"}

            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://testserver",
            ) as client:
                # 1. initialize
                r_init = await client.post(
                    "/mcp",
                    headers=base_headers,
                    json={
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "initialize",
                        "params": {
                            "protocolVersion": "2025-03-26",
                            "capabilities": {},
                            "clientInfo": {"name": "agentarts-checker", "version": "1.0.0"},
                        },
                    },
                )
                self.assertEqual(r_init.status_code, 200)
                session_id = r_init.headers.get("mcp-session-id", "")
                self.assertTrue(bool(session_id), "POST /mcp initialize must return Mcp-Session-Id header")
                init_payload = _extract_mcp_json_payload(r_init)
                self.assertIn("tools", init_payload["result"]["capabilities"])

                session_headers = {**base_headers, "Mcp-Session-Id": session_id}

                # 2. notifications/initialized -> 202
                r_notif = await client.post(
                    "/mcp",
                    headers=session_headers,
                    json={"jsonrpc": "2.0", "method": "notifications/initialized"},
                )
                self.assertEqual(r_notif.status_code, 202)

                # 3. ping -> 200
                r_ping = await client.post(
                    "/mcp",
                    headers=session_headers,
                    json={"jsonrpc": "2.0", "id": 2, "method": "ping"},
                )
                self.assertEqual(r_ping.status_code, 200)
                self.assertIn("result", _extract_mcp_json_payload(r_ping))

                # 4. tools/list -> 5 exact tools & zero anyOf/oneOf/null in inputSchema
                r_list = await client.post(
                    "/mcp",
                    headers=session_headers,
                    json={"jsonrpc": "2.0", "id": 3, "method": "tools/list", "params": {}},
                )
                self.assertEqual(r_list.status_code, 200)
                tools = _extract_mcp_json_payload(r_list)["result"]["tools"]
                self.assertEqual({t["name"] for t in tools}, EXPECTED_MCP_TOOLS)
                for tool_def in tools:
                    _assert_zero_anyof_oneof_null(
                        self,
                        tool_def["inputSchema"],
                        trail=f"tool[{tool_def['name']}].inputSchema",
                    )

                # 5. tools/call across all 5 tools
                async def call_mcp_tool(req_id: int, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
                    resp = await client.post(
                        "/mcp",
                        headers=session_headers,
                        json={
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "method": "tools/call",
                            "params": {"name": name, "arguments": arguments},
                        },
                    )
                    self.assertEqual(resp.status_code, 200)
                    res_obj = _extract_mcp_json_payload(resp)["result"]
                    self.assertFalse(res_obj.get("isError", False), f"Tool {name} failed: {res_obj}")
                    self.assertEqual(res_obj["content"][0]["type"], "text")
                    self.assertIsInstance(res_obj.get("structuredContent"), dict)
                    return res_obj["structuredContent"]

                meta_sc = await call_mcp_tool(10, "list_vision_templates_and_providers", {})
                self.assertTrue(len(meta_sc.get("templates", [])) == 4)

                gen_sc = await call_mcp_tool(
                    11,
                    "generate_commerce_image",
                    {
                        "product_name": "Insulated Tumbler",
                        "selling_points": "24h保冷, 车载杯架适配；316不锈钢",
                        "scene_type": "white_bg",
                        "aspect_ratio": "1:1",
                        "provider": "mock",
                    },
                )
                self.assertEqual(gen_sc["status"], "succeeded")
                self.assertTrue(gen_sc["image_url"].startswith("http://testserver/assets/"))

                sub_sc = await call_mcp_tool(
                    12,
                    "submit_image_generation_task",
                    {
                        "product_name": "Foldable Drone",
                        "selling_points": "4K防抖, 30分钟续航",
                        "provider": "mock",
                    },
                )
                submitted_tid = sub_sc["task_id"]
                self.assertTrue(bool(submitted_tid))

                task_sc: dict[str, Any] = {}
                for attempt in range(20):
                    task_sc = await call_mcp_tool(
                        20 + attempt,
                        "get_image_generation_task",
                        {"task_id": submitted_tid},
                    )
                    if task_sc.get("status") == "succeeded":
                        break
                    await asyncio.sleep(0.02)
                self.assertEqual(task_sc.get("status"), "succeeded")
                self.assertTrue(bool(task_sc.get("image_url")))

                cmp_sc = await call_mcp_tool(
                    40,
                    "compare_commerce_image",
                    {
                        "product_name": "Minimalist Desk Lamp",
                        "selling_points": "无频闪护眼, 触控调光",
                        "user_prompt": "放在北欧风原木桌面上",
                        "provider": "mock",
                    },
                )
                self.assertTrue(bool(cmp_sc["raw_baseline"]["image_url"]))
                self.assertTrue(bool(cmp_sc["structured"]["image_url"]))

    async def test_tc12_mcp_sse_handshake_headers_session_auth_and_graceful_close(self) -> None:
        """TC-12: GET /mcp/sse + POST /mcp/messages session-bound auth, X-Accel-Buffering & DELETE close."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            settings = VisionSettings(
                vision_api_key="sse-key-777",
                default_provider="mock",
                public_base_url="http://testserver",
                storage_dir=Path(tmp_dir),
            )
            app = create_app(settings=settings)

            async with httpx.AsyncClient(
                transport=_StreamingASGITransport(app),
                base_url="http://testserver",
            ) as client:
                r_unauth = await client.get("/mcp/sse")
                self.assertEqual(r_unauth.status_code, 401)

                async with client.stream("GET", "/mcp/sse?api_key=sse-key-777") as sse_resp:
                    self.assertEqual(sse_resp.status_code, 200)
                    self.assertIn(
                        "text/event-stream",
                        sse_resp.headers.get("content-type", "").lower(),
                    )
                    self.assertEqual(
                        sse_resp.headers.get("x-accel-buffering", "").lower(),
                        "no",
                    )

                    lines_iter = sse_resp.aiter_lines()
                    first_event, endpoint_data = await _read_next_sse_event(lines_iter)
                    self.assertEqual(first_event, "endpoint")
                    self.assertIn("/mcp/messages?session_id=", endpoint_data)

                    parsed_ep = urlparse(endpoint_data)
                    sid_list = parse_qs(parsed_ep.query).get("session_id", [])
                    self.assertEqual(len(sid_list), 1)
                    sid = sid_list[0]
                    self.assertTrue(bool(sid))

                    # Deliver JSON-RPC via bound session_id WITHOUT repeating api_key
                    r_post_init = await client.post(
                        f"/mcp/messages?session_id={sid}",
                        json={
                            "jsonrpc": "2.0",
                            "id": 101,
                            "method": "initialize",
                            "params": {
                                "protocolVersion": "2025-03-26",
                                "capabilities": {},
                                "clientInfo": {"name": "sse-client", "version": "1.0"},
                            },
                        },
                    )
                    self.assertEqual(r_post_init.status_code, 202)
                    _, init_frame_raw = await _read_next_sse_event(lines_iter)
                    init_frame = json.loads(init_frame_raw)
                    self.assertEqual(init_frame["id"], 101)
                    self.assertIn("tools", init_frame["result"]["capabilities"])

                    r_post_tools = await client.post(
                        f"/mcp/messages?session_id={sid}",
                        json={"jsonrpc": "2.0", "id": 102, "method": "tools/list", "params": {}},
                    )
                    self.assertEqual(r_post_tools.status_code, 202)
                    _, tools_frame_raw = await _read_next_sse_event(lines_iter)
                    tools_frame = json.loads(tools_frame_raw)
                    self.assertEqual(tools_frame["id"], 102)
                    self.assertEqual(
                        {t["name"] for t in tools_frame["result"]["tools"]},
                        EXPECTED_MCP_TOOLS,
                    )

                    # Forged session_id without API key -> 401
                    r_forged = await client.post(
                        "/mcp/messages?session_id=fake123",
                        json={"jsonrpc": "2.0", "id": 999, "method": "ping"},
                    )
                    self.assertEqual(r_forged.status_code, 401)

                    # Graceful session termination via DELETE /mcp?session_id=<sid>
                    r_del = await client.delete(f"/mcp?session_id={sid}")
                    self.assertIn(r_del.status_code, (200, 204))

                    async def _drain_remaining() -> list[str]:
                        return [ln async for ln in lines_iter]

                    await asyncio.wait_for(_drain_remaining(), timeout=2.0)


if __name__ == "__main__":
    unittest.main()
