#!/usr/bin/env python3
"""Pure Python 3 standard-library client for Huawei Cloud AgentArts image-generation skill.

This script runs inside restricted AgentArts sandboxes with zero third-party dependencies.
It injects authentication headers (Authorization: Bearer & X-API-Key), invokes the remote
CommerceCanvas vision service, and automatically polls async tasks until terminal status.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from typing import Any, Callable
from urllib import error as urllib_error
from urllib import parse as urllib_parse
from urllib import request as urllib_request


HttpFunc = Callable[
    [str, str, dict[str, str], bytes | None],
    tuple[int, dict[str, Any]],
]

_PENDING_STATUSES = {"running", "pending", "queued"}


def _build_headers(api_key: str, *, include_json_content_type: bool) -> dict[str, str]:
    headers: dict[str, str] = {"Accept": "application/json"}
    if include_json_content_type:
        headers["Content-Type"] = "application/json"
    cleaned_key = api_key.strip()
    if cleaned_key:
        headers["Authorization"] = f"Bearer {cleaned_key}"
        headers["X-API-Key"] = cleaned_key
    return headers


def _parse_json_bytes(raw: bytes) -> dict[str, Any]:
    if not raw:
        return {}
    text = raw.decode("utf-8", errors="replace").strip()
    if not text:
        return {}
    parsed = json.loads(text)
    if isinstance(parsed, dict):
        return parsed
    return {"data": parsed}


def _default_http_request(
    method: str,
    url: str,
    headers: dict[str, str],
    body: bytes | None,
    timeout: float = 60.0,
) -> tuple[int, dict[str, Any]]:
    req = urllib_request.Request(
        url=url,
        data=body,
        headers=headers,
        method=method.upper(),
    )
    try:
        with urllib_request.urlopen(req, timeout=timeout) as resp:
            status_code = int(getattr(resp, "status", resp.getcode()))
            raw = resp.read()
            return status_code, _parse_json_bytes(raw)
    except urllib_error.HTTPError as exc:
        raw_err = exc.read() if exc.fp is not None else b""
        try:
            err_payload = _parse_json_bytes(raw_err)
        except json.JSONDecodeError:
            err_payload = {"detail": raw_err.decode("utf-8", errors="replace")}
        return int(exc.code), err_payload


def run_skill_request(
    base_url: str,
    payload: dict[str, Any],
    api_key: str = "",
    async_submit: bool = False,
    poll_interval: float = 1.5,
    max_wait: float = 90.0,
    http_func: HttpFunc | None = None,
) -> dict[str, Any]:
    """Submit an image generation request and poll until a terminal status is reached."""
    cleaned_base = base_url.strip().rstrip("/")
    if not cleaned_base:
        raise ValueError("base_url must be a non-empty URL")

    transport = http_func or _default_http_request
    endpoint = "/api/v1/vision/tasks" if async_submit else "/api/v1/vision/generate"
    submit_url = f"{cleaned_base}{endpoint}"
    post_headers = _build_headers(api_key, include_json_content_type=True)
    body_bytes = json.dumps(payload, ensure_ascii=False).encode("utf-8")

    status_code, data = transport("POST", submit_url, post_headers, body_bytes)
    if status_code >= 400:
        raise RuntimeError(
            f"Vision request failed with HTTP {status_code}: "
            f"{json.dumps(data, ensure_ascii=False)}"
        )

    current_status = str(data.get("status", "")).strip().lower()
    task_id = str(data.get("task_id", "")).strip()
    if current_status not in _PENDING_STATUSES or not task_id:
        return data

    poll_url = (
        f"{cleaned_base}/api/v1/vision/tasks/"
        f"{urllib_parse.quote(task_id, safe='')}"
    )
    get_headers = _build_headers(api_key, include_json_content_type=False)
    deadline = time.monotonic() + max(0.0, float(max_wait))
    interval = max(0.0, float(poll_interval))

    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError(
                f"Timed out after {max_wait}s waiting for vision task {task_id}"
            )
        if interval > 0:
            time.sleep(min(interval, remaining))

        poll_code, poll_data = transport("GET", poll_url, get_headers, None)
        if poll_code >= 400:
            raise RuntimeError(
                f"Vision task polling failed with HTTP {poll_code}: "
                f"{json.dumps(poll_data, ensure_ascii=False)}"
            )

        data = poll_data
        current_status = str(data.get("status", "")).strip().lower()
        if current_status not in _PENDING_STATUSES:
            return data


def _build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="CommerceCanvas AgentArts stdlib vision skill client."
    )
    parser.add_argument(
        "--base-url",
        default=os.environ.get("VISION_BASE_URL", "http://127.0.0.1:8002"),
        help="Remote CommerceCanvas vision service base URL.",
    )
    parser.add_argument(
        "--api-key",
        default=os.environ.get("VISION_API_KEY", ""),
        help="API key sent via Authorization: Bearer and X-API-Key headers.",
    )
    parser.add_argument("--product-id", default="", help="Upstream product identifier.")
    parser.add_argument("--product-name", default="", help="Product name.")
    parser.add_argument("--category", default="", help="Product category.")
    parser.add_argument(
        "--selling-points",
        default="",
        help="Comma-separated selling points string.",
    )
    parser.add_argument(
        "--target-market",
        default="",
        help="Target market (e.g. North America, Europe, Japan & Korea, Southeast Asia).",
    )
    parser.add_argument(
        "--reference-image-url",
        default="",
        help="Cloud reference image URL or relative path.",
    )
    parser.add_argument(
        "--scene-type",
        default="white_bg",
        choices=["white_bg", "lifestyle", "social_poster", "detail_banner"],
        help="E-commerce visual scene template.",
    )
    parser.add_argument(
        "--aspect-ratio",
        default="1:1",
        choices=["1:1", "3:2", "16:9", "2:3", "9:16"],
        help="Target image aspect ratio.",
    )
    parser.add_argument("--user-prompt", default="", help="Extra user prompt notes.")
    parser.add_argument("--provider", default="", help="Optional provider override.")
    parser.add_argument("--model", default="", help="Optional model override.")
    parser.add_argument(
        "--wait-timeout-seconds",
        type=float,
        default=None,
        help="Soft wait timeout for synchronous /generate before returning task_id.",
    )
    parser.add_argument(
        "--no-fallback",
        action="store_true",
        help="Disable fallback to txt2img when reference image fetching fails.",
    )
    parser.add_argument(
        "--async-submit",
        action="store_true",
        help="Submit directly to /api/v1/vision/tasks and poll for completion.",
    )
    parser.add_argument(
        "--poll-interval",
        type=float,
        default=1.5,
        help="Polling interval in seconds when status is running.",
    )
    parser.add_argument(
        "--max-wait",
        type=float,
        default=90.0,
        help="Maximum total wait time in seconds when polling.",
    )
    parser.add_argument(
        "--payload-json",
        default="",
        help="Optional raw JSON payload object (merged with CLI flags).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint returning 0 on success and non-zero on failure."""
    parser = _build_arg_parser()
    args = parser.parse_args(argv)

    payload: dict[str, Any] = {}
    if args.payload_json:
        try:
            loaded = json.loads(args.payload_json)
        except json.JSONDecodeError as exc:
            print(f"Invalid --payload-json: {exc}", file=sys.stderr)
            return 2
        if not isinstance(loaded, dict):
            print("--payload-json must decode to a JSON object", file=sys.stderr)
            return 2
        payload.update(loaded)

    optional_fields = {
        "product_id": args.product_id,
        "product_name": args.product_name,
        "category": args.category,
        "selling_points": args.selling_points,
        "target_market": args.target_market,
        "reference_image_url": args.reference_image_url,
        "scene_type": args.scene_type,
        "aspect_ratio": args.aspect_ratio,
        "user_prompt": args.user_prompt,
        "provider": args.provider,
        "model": args.model,
    }
    for key, val in optional_fields.items():
        if val:
            payload[key] = val

    if args.wait_timeout_seconds is not None:
        payload["wait_timeout_seconds"] = args.wait_timeout_seconds
    if args.no_fallback:
        payload["fallback_to_txt2img"] = False

    if not str(payload.get("product_name", "")).strip():
        print("Error: --product-name (or product_name in --payload-json) is required.", file=sys.stderr)
        return 2

    try:
        result = run_skill_request(
            base_url=args.base_url,
            payload=payload,
            api_key=args.api_key,
            async_submit=args.async_submit,
            poll_interval=args.poll_interval,
            max_wait=args.max_wait,
        )
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if str(result.get("status", "")).lower() != "failed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
