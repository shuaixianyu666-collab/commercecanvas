"""Local Vision runner and AgentArts Skill packaging entry point."""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from .config import VisionSettings
from .schemas import VisionCompareRequest
from .service import GenerationInput, ServiceSettings, VisionGenerationService
from .skill_packager import pack_agentarts_skill


async def _generate(settings: VisionSettings, inputs: dict, compare: bool, async_mode: bool) -> int:
    service = VisionGenerationService(settings)
    if compare:
        result = await service.compare(VisionCompareRequest.model_validate(inputs))
        failed = 'failed' in (result.raw_baseline.status, result.structured.status)
    else:
        result = await service.generate(GenerationInput(**inputs, async_mode=async_mode))
        if result.status == 'running':
            # A local CLI has no daemon to inherit its event loop. Drain before exiting.
            print(f'Running: {result.task_id}', file=sys.stderr, flush=True)
            await service.drain()
            result = await service.get_task(result.task_id)
        failed = result.status == 'failed'
    print(result.model_dump_json(indent=2))
    return int(failed)


def run_cli(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    fields = ('provider', 'model', 'product_id', 'product_name', 'category', 'selling_points',
              'target_market', 'reference_image_url', 'scene_type', 'aspect_ratio', 'user_prompt')
    for key in fields:
        parser.add_argument('--' + key.replace('_', '-'))
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--compare', action='store_true')
    modes.add_argument('--async-mode', action='store_true')
    parser.add_argument('--temp-storage', action='store_true', help='Discard local images after the run')
    packs = parser.add_mutually_exclusive_group()
    packs.add_argument('--pack-skill', type=Path, metavar='PATH')
    packs.add_argument('--pack-skill-temp', action='store_true')
    args = parser.parse_args(argv)
    packing = args.pack_skill is not None or args.pack_skill_temp
    if not packing and not args.product_name:
        parser.error('--product-name is required for generation')
    try:
        with ExitStack() as stack:
            if args.temp_storage or args.pack_skill_temp:
                tmp = Path(stack.enter_context(TemporaryDirectory(prefix='commercecanvas-vision-')))
            if packing:
                path = tmp / 'image-generation.zip' if args.pack_skill_temp else args.pack_skill
                report = pack_agentarts_skill(path)
                with ZipFile(path) as archive:
                    if archive.testzip() is not None:
                        raise ValueError('Skill ZIP failed integrity check')
                output = {'skill': report.skill_name, 'files': report.file_count, 'bytes': report.total_bytes}
                if not args.pack_skill_temp:
                    output['zip_path'] = report.zip_path
                print(json.dumps(output, ensure_ascii=False), file=sys.stderr if args.product_name else sys.stdout)
            if args.product_name is None and packing:
                return 0
            settings = ServiceSettings.load()
            if args.temp_storage:
                settings = settings.model_copy(update={'storage_dir': tmp / 'storage'})
            inputs = {key: getattr(args, key) for key in fields if getattr(args, key) is not None}
            return asyncio.run(_generate(settings, inputs, args.compare, args.async_mode))
    except (ValueError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(run_cli())
