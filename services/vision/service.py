"""Vision orchestration. Prompt construction, fetching and persistence belong to Wave 1."""
from __future__ import annotations

import asyncio
import logging
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from time import monotonic
from uuid import uuid4

from pydantic import Field, computed_field

from .config import VisionSettings, _parse_dotenv_file, load_settings
from .media import AssetStore, FetchedImage, ReferenceImageError, ReferenceImageFetcher
from .prompt_engine import build_prompt, build_prompt_diff_summary, resolve_image_size
from .providers.base import ProviderCallError
from .providers.registry import ProviderRegistry
from .schemas import (VisionAssetListResponse, VisionAssetResponse, VisionCompareRequest,
                      VisionCompareResponse, VisionGenerateRequest)

log = logging.getLogger(__name__)
MAX_CACHED_TASKS = 512


class ServiceSettings(VisionSettings):
    """Wave 2 setting, without altering the frozen Wave 1 settings model."""
    default_wait_timeout_sec: float | None = Field(default=None, ge=0, allow_inf_nan=False)

    @classmethod
    def load(cls) -> ServiceSettings:
        env_file = Path(__file__).with_name('.env')
        key = 'VISION_DEFAULT_WAIT_TIMEOUT_SEC'
        timeout = os.environ.get(key) or _parse_dotenv_file(env_file).get(key)
        return cls(**load_settings(env_file).model_dump(), default_wait_timeout_sec=timeout or None)


class GenerationInput(VisionGenerateRequest):
    async_mode: bool = False


class AssetResult(VisionAssetResponse):
    @computed_field
    @property
    def error_msg(self) -> str:
        return self.error_message


class AssetListResponse(VisionAssetListResponse):
    items: list[AssetResult]


class CompareResult(VisionCompareResponse):
    raw_baseline: AssetResult
    structured: AssetResult


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class VisionGenerationService:
    # A second service instance in this process must not reclaim a live task.
    _active_by_id: dict[str, asyncio.Task[AssetResult]] = {}

    def __init__(self, settings: VisionSettings, registry: ProviderRegistry | None = None,
                 fetcher: ReferenceImageFetcher | None = None, store: AssetStore | None = None):
        self.settings = settings
        self.registry = registry or ProviderRegistry(settings)
        self.fetcher = fetcher or ReferenceImageFetcher(settings)
        self._store = store
        self.task_lease_seconds = max(settings.openai_timeout_sec, settings.ark_timeout_sec, 60.0) + 60.0
        self._tasks: dict[str, AssetResult] = {}
        self._running_tasks: set[asyncio.Task[AssetResult]] = set()

    @property
    def store(self) -> AssetStore:
        # Importing the ASGI application must not create storage in the checkout.
        if self._store is None:
            self._store = AssetStore(self.settings)
        return self._store

    def _record(self, req: VisionGenerateRequest, task_id: str = '') -> AssetResult:
        now = _now()
        return AssetResult(task_id=task_id, asset_id=f'asset_{uuid4().hex}',
                           source_product_id=req.product_id, provider=req.provider or self.settings.default_provider,
                           model=req.model, scene_type=req.scene_type, aspect_ratio=req.aspect_ratio,
                           prompt_mode=req.prompt_mode, status='running', created_at=now, updated_at=now)

    async def _reference(self, url: str) -> tuple[FetchedImage | None, ReferenceImageError | None]:
        try:
            return (await self.fetcher.fetch(url) if url else None), None
        except ReferenceImageError as exc:
            return None, exc

    async def _render(self, req: VisionGenerateRequest, record: AssetResult, ref: FetchedImage | None,
                      ref_error: ReferenceImageError | None, started: float) -> AssetResult:
        try:
            if ref_error and not req.fallback_to_txt2img:
                raise ref_error
            provider = self.registry.get(record.provider)
            record.model = req.model or provider.default_model
            record.size = resolve_image_size(req.aspect_ratio, provider.size_profile)
            record.final_prompt = build_prompt(req, has_reference_image=ref is not None,
                                               canvas_request=record.task_id.startswith('task_cc_'))
            record.used_reference_image = ref is not None
            record.reference_image_resolved_url = ref.resolved_url if ref else ''
            args = dict(size=record.size, model=record.model)
            if ref is None:
                result = await provider.generate(record.final_prompt, **args)
            else:
                result = await provider.edit_with_reference(record.final_prompt, ref, **args)
            record.model = result.model or record.model
            record.revised_prompt = result.revised_prompt
            record.status = 'succeeded'
            if ref_error:
                record.error_code, record.error_message = 'REF_IMAGE_FALLBACK', ref_error.message
            record.updated_at = _now()
            record.latency_ms = int((monotonic() - started) * 1000)
            saved = self.store.save_asset(record.asset_id, result.image_bytes, record, result.mime_type)
            return AssetResult.model_validate(saved, from_attributes=True)
        except (ReferenceImageError, ProviderCallError) as exc:
            record.error_code, record.error_message = exc.error_code, exc.message
        except Exception:
            log.exception('Rendering failed for %s', record.asset_id)
            record.error_code, record.error_message = 'GENERATION_FAILED', 'Image generation failed'
        record.status = 'failed'
        record.updated_at = _now()
        record.latency_ms = int((monotonic() - started) * 1000)
        return record

    def _persist(self, record: AssetResult) -> AssetResult:
        # Guard terminal-state monotonicity: never overwrite a task already finalized in storage.
        if record.task_id and record.status != 'running':
            existing = self.store.get_task(record.task_id)
            if existing is not None and existing.status != 'running':
                finalized = AssetResult.model_validate(existing, from_attributes=True)
                self._tasks[record.task_id] = finalized
                if len(self._tasks) > MAX_CACHED_TASKS:
                    del self._tasks[next(iter(self._tasks))]
                return finalized
        self.store.save_task(record)
        # Cache only terminal results; the store is authoritative for running tasks.
        if record.status != 'running':
            self._tasks[record.task_id] = record
            if len(self._tasks) > MAX_CACHED_TASKS:
                del self._tasks[next(iter(self._tasks))]
        return record

    async def _renew_lease(self, record: AssetResult) -> None:
        interval = max(1.0, self.task_lease_seconds / 3.0)
        while True:
            await asyncio.sleep(interval)
            existing = self.store.get_task(record.task_id)
            if existing is None or existing.status != 'running':
                return
            record.updated_at = _now()
            self.store.save_task(record)

    async def _run(self, req: VisionGenerateRequest, record: AssetResult) -> AssetResult:
        started = monotonic()
        lease_task = asyncio.create_task(self._renew_lease(record)) if record.task_id else None
        try:
            ref, error = await self._reference(req.reference_image_url)
            result = await self._render(req, record, ref, error, started)
        except asyncio.CancelledError:
            record.status, record.error_code = 'failed', 'TASK_CANCELLED'
            record.error_message, record.updated_at = 'Generation task was cancelled', _now()
            if record.task_id:
                self._persist(record)
            raise
        except Exception:
            log.exception('Generation failed for %s', record.asset_id)
            result = record.model_copy(update=dict(status='failed', error_code='GENERATION_FAILED',
                                                   error_message='Image generation failed', updated_at=_now()))
        finally:
            if lease_task is not None:
                lease_task.cancel()
                try:
                    await lease_task
                except asyncio.CancelledError:
                    pass
        if result.task_id:
            result = self._persist(result)
        return result

    def _start(self, req: VisionGenerateRequest, task_id: str = '') -> tuple[AssetResult, asyncio.Task[AssetResult]]:
        running = self._record(req, task_id or f'task_{uuid4().hex}')
        self._persist(running)
        task = asyncio.create_task(self._run(req, running.model_copy()), name=running.task_id)
        self._running_tasks.add(task)
        self._active_by_id[running.task_id] = task
        task.add_done_callback(self._task_finished)
        return running, task

    def _task_finished(self, task: asyncio.Task[AssetResult]) -> None:
        self._running_tasks.discard(task)
        self._active_by_id.pop(task.get_name(), None)

    async def submit_task(self, req: VisionGenerateRequest) -> VisionAssetResponse:
        # The registered AgentArts gateway only forwards known arguments. The
        # canvas prefixes the SKU for transit; never persist it as part of the SKU.
        match = re.fullmatch(r'cc:([0-9a-f]{16}):(.+)', req.product_id, re.DOTALL)
        task_id = ''
        if match:
            task_id = f'task_cc_{match[1]}'
            req = req.model_copy(update={'product_id': match[2]})
            # This service runs on a single event loop. No await between this
            # check and _start persisting the new task, including on MCP retries.
            existing = self.store.get_task(task_id)
            if existing is not None:
                if (existing.source_product_id, existing.scene_type, existing.aspect_ratio) != (
                        req.product_id, req.scene_type, req.aspect_ratio):
                    raise ValueError('Canvas request ID already used for another image')
                return AssetResult.model_validate(existing, from_attributes=True)
        running, _ = self._start(req, task_id)
        return running

    async def generate(self, req: VisionGenerateRequest) -> VisionAssetResponse:
        if getattr(req, 'async_mode', False):
            return await self.submit_task(req)
        timeout = req.wait_timeout_seconds
        if timeout is None:
            timeout = getattr(self.settings, 'default_wait_timeout_sec', None)
        if timeout is None:
            return await self._run(req, self._record(req))
        running, bg_task = self._start(req)
        done, _ = await asyncio.wait({bg_task}, timeout=timeout)
        return bg_task.result() if done else running

    async def get_task(self, task_id: str) -> VisionAssetResponse | None:
        cached = self._tasks.get(task_id)
        if cached is not None and cached.status != 'running':
            return cached
        record = self.store.get_task(task_id)
        if record is None:
            return None
        result = AssetResult.model_validate(record, from_attributes=True)
        active = self._active_by_id.get(task_id)
        if result.status != 'running' or (active is not None and not active.done()):
            return result

        for timestamp in (result.updated_at, result.created_at):
            try:
                last_update = datetime.fromisoformat(timestamp)
            except ValueError:
                continue
            if last_update.tzinfo is None:
                last_update = last_update.replace(tzinfo=timezone.utc)
            now = datetime.now(timezone.utc)
            if (now - last_update).total_seconds() > self.task_lease_seconds:
                result.status = 'failed'
                result.error_code = 'TASK_ABANDONED'
                result.error_message = 'Background generation task expired without completion'
                result.updated_at = now.isoformat()
                self.store.save_task(result)
            break
        return result

    async def drain(self) -> None:
        if self._running_tasks:
            await asyncio.gather(*tuple(self._running_tasks))

    async def compare(self, req: VisionCompareRequest) -> VisionCompareResponse:
        started = monotonic()
        ref, error = await self._reference(req.reference_image_url)

        async def render(mode: str) -> AssetResult:
            variant = VisionGenerateRequest(**req.model_dump(), prompt_mode=mode)
            return await self._render(variant, self._record(variant), ref, error, started)

        raw, structured = await asyncio.gather(render('raw_baseline'), render('structured'))
        return CompareResult(raw_baseline=raw, structured=structured,
                             reference_image_resolved_url=ref.resolved_url if ref else '',
                             prompt_diff_summary=build_prompt_diff_summary(
                                 raw.final_prompt, structured.final_prompt, req.scene_type, ref is not None))

    def list_assets(self, limit: int = 20, product_id: str | None = None) -> AssetListResponse:
        return AssetListResponse.model_validate(self.store.list_assets(limit, product_id).model_dump())
