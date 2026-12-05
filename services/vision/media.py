"""Cloud reference image fetcher, minimal PNG codec, and local asset/task store."""

from __future__ import annotations

import asyncio
import ipaddress
import re
import socket
import struct
import zlib
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

import httpx

from services.vision.config import VisionSettings
from services.vision.schemas import VisionAssetListResponse, VisionAssetResponse

_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


@dataclass(slots=True)
class FetchedImage:
    """In-memory validated reference image fetched from a cloud URL."""

    data: bytes
    mime_type: str
    resolved_url: str
    filename: str = "reference.png"


class ReferenceImageError(Exception):
    """Structured error raised when reference image validation or fetching fails."""

    def __init__(self, error_code: str, message: str) -> None:
        self.error_code = error_code
        self.message = message
        super().__init__(f"[{error_code}] {message}")


def detect_image_mime(data: bytes) -> str | None:
    """Detect PNG, JPEG, or WEBP MIME type strictly from magic bytes."""
    if not data:
        return None
    if data.startswith(_PNG_SIGNATURE):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def mime_to_extension(mime_type: str) -> str:
    """Map supported image MIME types to canonical file extensions."""
    mapping = {
        "image/png": ".png",
        "image/jpeg": ".jpg",
        "image/webp": ".webp",
    }
    return mapping.get((mime_type or "").lower(), ".png")


def _png_chunk(chunk_type: bytes, payload: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + payload) & 0xFFFFFFFF
    return struct.pack(">I", len(payload)) + chunk_type + payload + struct.pack(">I", crc)


def build_minimal_png(
    width: int,
    height: int,
    rgb: tuple[int, int, int] = (232, 238, 246),
) -> bytes:
    """Build a valid RGB PNG image using Python stdlib struct + zlib."""
    if width <= 0 or height <= 0:
        raise ValueError(f"Invalid PNG dimensions: {width}x{height}")
    r, g, b = (int(c) & 0xFF for c in rgb)
    ihdr_payload = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    scanline = b"\x00" + bytes((r, g, b)) * width
    raw_image = scanline * height
    idat_payload = zlib.compress(raw_image, level=1)
    return (
        _PNG_SIGNATURE
        + _png_chunk(b"IHDR", ihdr_payload)
        + _png_chunk(b"IDAT", idat_payload)
        + _png_chunk(b"IEND", b"")
    )


def parse_png_dimensions(data: bytes) -> tuple[int, int]:
    """Extract (width, height) from a PNG byte stream's IHDR chunk."""
    if len(data) < 24 or not data.startswith(_PNG_SIGNATURE) or data[12:16] != b"IHDR":
        raise ValueError("Invalid PNG byte stream")
    width, height = struct.unpack(">II", data[16:24])
    return int(width), int(height)


class ReferenceImageFetcher:
    """Secure cloud reference image downloader with SSRF, size, timeout, and magic guards."""

    def __init__(
        self,
        settings: VisionSettings,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings
        self._http_client = http_client

    def resolve_url(self, raw_url: str) -> str:
        """Resolve a full HTTP(S) URL or relative path against ref_image_base_url."""
        cleaned = (raw_url or "").strip()
        if not cleaned:
            raise ReferenceImageError("INVALID_REF_URL", "Reference image URL must not be empty")

        parsed = urlparse(cleaned)
        if parsed.scheme:
            scheme = parsed.scheme.lower()
            if scheme not in ("http", "https"):
                raise ReferenceImageError(
                    "INVALID_REF_URL",
                    f"Unsupported URL scheme '{parsed.scheme}'; only http/https are allowed",
                )
            if not parsed.hostname:
                raise ReferenceImageError("INVALID_REF_URL", "Reference image URL missing hostname")
            return cleaned

        base_url = (self.settings.ref_image_base_url or "").strip().rstrip("/")
        if not base_url:
            raise ReferenceImageError(
                "INVALID_REF_URL",
                "Relative reference image path requires REF_IMAGE_BASE_URL to be configured",
            )
        resolved = f"{base_url}/{cleaned.lstrip('/')}"
        resolved_parsed = urlparse(resolved)
        if resolved_parsed.scheme.lower() not in ("http", "https") or not resolved_parsed.hostname:
            raise ReferenceImageError(
                "INVALID_REF_URL",
                f"Resolved reference image URL is invalid: {resolved}",
            )
        return resolved

    @staticmethod
    def _validate_ip(address: ipaddress.IPv4Address | ipaddress.IPv6Address) -> None:
        if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
            address = address.ipv4_mapped
        if (not address.is_global or address.is_reserved or address.is_multicast
                or (isinstance(address, ipaddress.IPv6Address) and address.is_site_local)):
            raise ReferenceImageError("DISALLOWED_REF_HOST", "Reference image requires a public address")

    def _validate_host(self, url: httpx.URL) -> None:
        hostname = url.host.lower().rstrip(".")
        if not hostname:
            raise ReferenceImageError("INVALID_REF_URL", "Reference image URL missing hostname")
        if hostname == "localhost" or hostname.endswith(".localhost"):
            raise ReferenceImageError("DISALLOWED_REF_HOST", "Localhost is not a reference image host")
        try:
            address = ipaddress.ip_address(hostname)
        except ValueError:
            pass  # Hostname, not a literal address.
        else:
            self._validate_ip(address)

        allowed_hosts = self.settings.get_allowed_ref_hosts()
        if not allowed_hosts:
            return

        for allowed in allowed_hosts:
            if allowed.startswith("*."):
                suffix = allowed[1:]
                if hostname.endswith(suffix) and hostname != suffix.lstrip("."):
                    return
            elif hostname == allowed:
                return

        raise ReferenceImageError(
            "DISALLOWED_REF_HOST",
            f"Host '{hostname}' is not in REF_IMAGE_ALLOWED_HOSTS allowlist",
        )

    async def fetch(self, raw_url: str) -> FetchedImage:
        """Fetch and validate a cloud reference image with streaming byte-limit enforcement."""
        try:
            resolved_url = self.resolve_url(raw_url)
            url = httpx.URL(resolved_url)
        except (ValueError, httpx.InvalidURL) as exc:
            raise ReferenceImageError("INVALID_REF_URL", "Malformed reference image URL") from exc
        self._validate_host(url)

        max_bytes = max(1, int(self.settings.ref_image_max_bytes))
        timeout_sec = float(self.settings.ref_image_timeout_sec)

        owns_client = self._http_client is None
        headers = {}
        extensions = {}
        client: httpx.AsyncClient | None = None
        buf = bytearray()
        try:
            async with asyncio.timeout(timeout_sec):
                if owns_client:
                    host = url.raw_host.decode("ascii")
                    port = url.port if url.port is not None else (443 if url.scheme == "https" else 80)
                    try:
                        results = await asyncio.to_thread(
                            socket.getaddrinfo, host, port, type=socket.SOCK_STREAM
                        )
                    except OSError as exc:
                        raise ReferenceImageError("REF_FETCH_HTTP_ERROR", "Reference host lookup failed") from exc
                    if not results:
                        raise ReferenceImageError("REF_FETCH_HTTP_ERROR", "Reference host has no addresses")
                    for *_, sockaddr in results:
                        self._validate_ip(ipaddress.ip_address(sockaddr[0]))
                    # Pin the checked address; retain the original HTTP and TLS identity.
                    headers["Host"] = url.netloc.decode("ascii")
                    extensions["sni_hostname"] = host
                    url = url.copy_with(host=results[0][4][0])
                    client = httpx.AsyncClient(trust_env=False)
                else:
                    client = self._http_client

                async with client.stream("GET", url, timeout=timeout_sec, follow_redirects=False,
                                         headers=headers, extensions=extensions) as resp:
                    if resp.status_code < 200 or resp.status_code >= 300:
                        raise ReferenceImageError(
                            "REF_FETCH_HTTP_ERROR",
                            f"Reference image fetch returned HTTP {resp.status_code}",
                        )

                    content_length = resp.headers.get("content-length")
                    if content_length is not None:
                        try:
                            if int(content_length) > max_bytes:
                                raise ReferenceImageError(
                                    "REF_IMAGE_TOO_LARGE",
                                    f"Reference image exceeds max allowed size ({max_bytes} bytes)",
                                )
                        except ValueError:
                            pass

                    async for chunk in resp.aiter_bytes():
                        if not chunk:
                            continue
                        if len(buf) + len(chunk) > max_bytes:
                            raise ReferenceImageError(
                                "REF_IMAGE_TOO_LARGE",
                                f"Reference image stream exceeded max allowed size ({max_bytes} bytes)",
                            )
                        buf.extend(chunk)
        except ReferenceImageError:
            raise
        except (TimeoutError, httpx.TimeoutException) as exc:
            raise ReferenceImageError(
                "REF_FETCH_TIMEOUT",
                f"Reference image fetch timed out after {timeout_sec}s: {exc}",
            ) from exc
        except httpx.HTTPError as exc:
            raise ReferenceImageError(
                "REF_FETCH_HTTP_ERROR",
                f"Reference image HTTP error: {exc}",
            ) from exc
        finally:
            if owns_client and client is not None:
                await client.aclose()

        data = bytes(buf)
        mime_type = detect_image_mime(data)
        if mime_type is None:
            raise ReferenceImageError(
                "INVALID_IMAGE_MAGIC",
                "Downloaded file is not a valid PNG, JPEG, or WEBP image",
            )

        url_path = urlparse(resolved_url).path
        filename = Path(url_path).name or f"reference{mime_to_extension(mime_type)}"
        return FetchedImage(
            data=data,
            mime_type=mime_type,
            resolved_url=resolved_url,
            filename=filename,
        )


class AssetStore:
    """Local filesystem store for generated visual assets and async task records."""

    def __init__(self, settings: VisionSettings) -> None:
        self.settings = settings
        self.storage_dir = Path(settings.storage_dir)
        self.generated_dir = self.storage_dir / "generated"
        self.tasks_dir = self.storage_dir / "tasks"
        self.generated_dir.mkdir(parents=True, exist_ok=True)
        self.tasks_dir.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _validate_safe_id(identifier: str, label: str = "id") -> str:
        if not identifier or not _SAFE_ID_RE.fullmatch(identifier):
            raise ValueError(f"Invalid {label}: {identifier!r}")
        return identifier

    def save_asset(
        self,
        asset_id: str,
        image_bytes: bytes,
        record: VisionAssetResponse,
        mime_type: str | None = None,
    ) -> VisionAssetResponse:
        """Persist generated image bytes and metadata JSON under generated/{YYYYMMDD}/."""
        self._validate_safe_id(asset_id, label="asset_id")
        resolved_mime = mime_type or detect_image_mime(image_bytes) or "image/png"
        ext = mime_to_extension(resolved_mime)
        date_str = datetime.now(timezone.utc).strftime("%Y%m%d")

        day_dir = self.generated_dir / date_str
        day_dir.mkdir(parents=True, exist_ok=True)

        image_path = day_dir / f"{asset_id}{ext}"
        image_path.write_bytes(image_bytes)

        base = self.settings.public_base_url.rstrip("/")
        image_url = f"{base}/assets/generated/{date_str}/{asset_id}{ext}"

        updated = record.model_copy(
            update={
                "asset_id": asset_id,
                "image_url": image_url,
            }
        )
        meta_path = day_dir / f"{asset_id}.json"
        meta_path.write_text(updated.model_dump_json(indent=2), encoding="utf-8")
        return updated

    def get_asset(self, asset_id: str) -> VisionAssetResponse | None:
        """Retrieve a persisted asset metadata record by asset_id."""
        if not asset_id or not _SAFE_ID_RE.fullmatch(asset_id):
            return None
        for meta_path in self.generated_dir.glob(f"*/{asset_id}.json"):
            if meta_path.is_file():
                return VisionAssetResponse.model_validate_json(
                    meta_path.read_text(encoding="utf-8")
                )
        return None

    def list_assets(
        self,
        limit: int = 20,
        product_id: str | None = None,
    ) -> VisionAssetListResponse:
        """List persisted assets sorted newest-first, optionally filtered by product_id."""
        records: list[tuple[float, VisionAssetResponse]] = []
        if self.generated_dir.is_dir():
            for meta_path in self.generated_dir.glob("*/*.json"):
                if not meta_path.is_file():
                    continue
                try:
                    item = VisionAssetResponse.model_validate_json(
                        meta_path.read_text(encoding="utf-8")
                    )
                except Exception:
                    continue
                if product_id and item.source_product_id != product_id:
                    continue
                mtime = meta_path.stat().st_mtime
                records.append((mtime, item))

        records.sort(key=lambda pair: (pair[1].created_at, pair[0]), reverse=True)
        all_items = [pair[1] for pair in records]
        capped_limit = max(0, int(limit))
        return VisionAssetListResponse(total=len(all_items), items=all_items[:capped_limit])

    def save_task(self, task: VisionAssetResponse) -> VisionAssetResponse:
        """Persist an async task status record under tasks/{task_id}.json."""
        self._validate_safe_id(task.task_id, label="task_id")
        self.tasks_dir.mkdir(parents=True, exist_ok=True)
        task_path = self.tasks_dir / f"{task.task_id}.json"
        # Independent workers can discover the same expired lease concurrently.
        tmp_path = self.tasks_dir / f".{uuid4().hex}.tmp"
        try:
            tmp_path.write_text(task.model_dump_json(indent=2), encoding="utf-8")
            tmp_path.replace(task_path)
        finally:
            tmp_path.unlink(missing_ok=True)
        return task

    def get_task(self, task_id: str) -> VisionAssetResponse | None:
        """Load a persisted task record; rejects path traversal IDs."""
        if not task_id or not _SAFE_ID_RE.fullmatch(task_id):
            return None
        task_path = self.tasks_dir / f"{task_id}.json"
        if not task_path.is_file():
            return None
        return VisionAssetResponse.model_validate_json(task_path.read_text(encoding="utf-8"))
