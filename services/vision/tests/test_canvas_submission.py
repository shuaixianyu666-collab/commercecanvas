import tempfile
import unittest
from pathlib import Path

from services.vision.config import VisionSettings
from services.vision.service import GenerationInput, VisionGenerationService


class TestCanvasSubmission(unittest.IsolatedAsyncioTestCase):
    async def test_correlated_submission_preserves_sku_and_deduplicates(self):
        with tempfile.TemporaryDirectory() as directory:
            service = VisionGenerationService(VisionSettings(
                default_provider='mock', storage_dir=Path(directory)))
            req = GenerationInput(product_id='cc:0123456789abcdef:DEMO-002', product_name='Bag',
                                  scene_type='detail_banner', aspect_ratio='3:2')
            first = await service.submit_task(req)
            self.assertEqual(first.task_id, 'task_cc_0123456789abcdef')
            retry = await service.submit_task(req)
            self.assertEqual(first.asset_id, retry.asset_id)
            with self.assertRaises(ValueError):
                await service.submit_task(req.model_copy(update={'aspect_ratio': '1:1'}))
            await service.drain()
            saved = await service.submit_task(req)
            self.assertEqual(saved.status, 'succeeded')
            self.assertEqual(saved.asset_id, first.asset_id)
            self.assertIn('微距局部特写', saved.final_prompt)
            self.assertNotIn('非对称电商详情页横幅构图', saved.final_prompt)
            self.assertEqual(saved.source_product_id, 'DEMO-002')
            self.assertEqual(service.store.list_assets(product_id='DEMO-002').total, 1)
            regular = await service.submit_task(req.model_copy(update={'product_id': 'DEMO-002'}))
            self.assertNotEqual(regular.task_id, first.task_id)
            await service.drain()
            original = await service.get_task(regular.task_id)
            self.assertIn('非对称电商详情页横幅构图', original.final_prompt)
            self.assertNotIn('微距局部特写', original.final_prompt)
