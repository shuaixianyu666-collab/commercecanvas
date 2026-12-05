"""Wave 0 tests for deterministic rules, schemas, and prompt engine (TC-01 ~ TC-03)."""

from __future__ import annotations

import unittest
from pydantic import ValidationError

from services.vision.prompt_engine import (
    SCENE_TEMPLATES,
    build_prompt,
    get_scene_templates,
    resolve_image_size,
)
from services.vision.schemas import VisionCompareRequest, VisionGenerateRequest


class TestRulesAndPrompts(unittest.TestCase):
    """Covers TC-01, TC-02, and TC-03."""

    def test_tc01_scene_templates_and_selling_points_normalization(self) -> None:
        """TC-01: 4 scene templates completeness & selling_points string/list compatibility."""
        expected_keys = {"white_bg", "lifestyle", "social_poster", "detail_banner"}
        self.assertEqual(set(SCENE_TEMPLATES.keys()), expected_keys)

        templates = get_scene_templates()
        self.assertEqual(len(templates), 4)
        template_ids = {
            getattr(item, "scene_type", None)
            or getattr(item, "id", None)
            or getattr(item, "key", None)
            for item in templates
        }
        if None not in template_ids:
            self.assertEqual(template_ids, expected_keys)

        for key in expected_keys:
            tpl = SCENE_TEMPLATES[key]
            self.assertTrue(
                hasattr(tpl, "composition_directive") and bool(tpl.composition_directive.strip()),
                f"Template {key} must provide non-empty composition_directive",
            )

        white_bg_blob = SCENE_TEMPLATES["white_bg"].model_dump_json()
        self.assertIn("#FFFFFF", white_bg_blob)
        self.assertIn("85%", white_bg_blob)

        detail_blob = SCENE_TEMPLATES["detail_banner"].model_dump_json()
        self.assertIn("30%", detail_blob)
        self.assertIn("35%", detail_blob)
        lower_detail = detail_blob.lower()
        self.assertTrue(
            any(tok in detail_blob or tok in lower_detail for tok in ("文字", "文案", "text", "typography")),
            "detail_banner template must include no-text / copywriting whitespace constraint",
        )

        req_from_mixed_str = VisionGenerateRequest(
            product_name="无线蓝牙耳机",
            selling_points="IPX7防水, 40h续航；主动降噪",
        )
        self.assertEqual(
            req_from_mixed_str.selling_points,
            ["IPX7防水", "40h续航", "主动降噪"],
        )

        req_from_cn_comma = VisionGenerateRequest(
            product_name="无线蓝牙耳机",
            selling_points=" 轻量化机身 ， Type-C快充 ; 低延迟游戏模式 ",
        )
        self.assertEqual(
            req_from_cn_comma.selling_points,
            ["轻量化机身", "Type-C快充", "低延迟游戏模式"],
        )

        req_from_list = VisionGenerateRequest(
            product_name="无线蓝牙耳机",
            selling_points=["IPX7防水", "40h续航"],
        )
        self.assertEqual(req_from_list.selling_points, ["IPX7防水", "40h续航"])

        compare_req = VisionCompareRequest(
            product_name="无线蓝牙耳机",
            selling_points="IPX7防水, 40h续航；主动降噪",
        )
        self.assertEqual(
            compare_req.selling_points,
            ["IPX7防水", "40h续航", "主动降噪"],
        )

        with self.assertRaises(ValidationError):
            VisionGenerateRequest(product_name="   ")

    def test_tc02_aspect_ratio_to_image_size_mapping(self) -> None:
        """TC-02: Deterministic lookup for 5 aspect ratios x 2 size profiles."""
        expected_matrix = {
            ("1:1", "standard"): "1024x1024",
            ("1:1", "legacy_dalle"): "1024x1024",
            ("3:2", "standard"): "1536x1024",
            ("16:9", "standard"): "1536x1024",
            ("3:2", "legacy_dalle"): "1792x1024",
            ("16:9", "legacy_dalle"): "1792x1024",
            ("2:3", "standard"): "1024x1536",
            ("9:16", "standard"): "1024x1536",
            ("2:3", "legacy_dalle"): "1024x1792",
            ("9:16", "legacy_dalle"): "1024x1792",
        }
        for (ratio, profile), expected_size in expected_matrix.items():
            with self.subTest(aspect_ratio=ratio, size_profile=profile):
                self.assertEqual(resolve_image_size(ratio, profile), expected_size)

        self.assertEqual(resolve_image_size("3:2"), "1536x1024")
        self.assertEqual(resolve_image_size("9:16"), "1024x1536")

    def test_tc03_structured_and_raw_baseline_prompt_isolation_and_order(self) -> None:
        """TC-03: 4-stage strict ordering in structured mode & clean isolation in raw_baseline."""
        directive = SCENE_TEMPLATES["lifestyle"].composition_directive

        for has_ref in (False, True):
            with self.subTest(mode="structured", has_reference_image=has_ref):
                req_structured = VisionGenerateRequest(
                    product_id="sku-earbuds-01",
                    product_name="无线降噪耳机",
                    category="Electronics",
                    selling_points=["IPX7防水", "40h续航", "ANC主动降噪"],
                    target_market="Europe",
                    user_prompt="放在木质书桌上",
                    scene_type="lifestyle",
                    aspect_ratio="3:2",
                    prompt_mode="structured",
                )
                prompt = build_prompt(req_structured, has_reference_image=has_ref)

                self.assertIn("无线降噪耳机", prompt)
                self.assertIn("IPX7防水", prompt)
                self.assertIn(directive, prompt)
                self.assertIn("Europe", prompt)
                self.assertIn("放在木质书桌上", prompt)

                pos_subject = max(prompt.index("无线降噪耳机"), prompt.index("IPX7防水"))
                pos_scene_start = min(prompt.index(directive), prompt.index("Europe"))
                pos_scene_end = max(prompt.index(directive), prompt.index("Europe"))
                pos_user = prompt.index("放在木质书桌上")

                neg_candidates = [
                    idx
                    for idx in (
                        prompt.lower().find("watermark", pos_user),
                        prompt.find("乱码", pos_user),
                    )
                    if idx != -1
                ]
                self.assertTrue(
                    len(neg_candidates) >= 1,
                    f"Structured prompt must contain 'watermark' or '乱码' after user_prompt, got: {prompt!r}",
                )
                pos_negative = min(neg_candidates)

                self.assertLess(pos_subject, pos_scene_start)
                self.assertLess(pos_scene_end, pos_user)
                self.assertLess(pos_user, pos_negative)

        prompt_no_ref = build_prompt(
            VisionGenerateRequest(
                product_name="无线降噪耳机",
                selling_points=["IPX7防水"],
                target_market="Europe",
                user_prompt="放在木质书桌上",
                scene_type="lifestyle",
                prompt_mode="structured",
            ),
            has_reference_image=False,
        )
        prompt_with_ref = build_prompt(
            VisionGenerateRequest(
                product_name="无线降噪耳机",
                selling_points=["IPX7防水"],
                target_market="Europe",
                user_prompt="放在木质书桌上",
                scene_type="lifestyle",
                prompt_mode="structured",
            ),
            has_reference_image=True,
        )
        self.assertNotEqual(prompt_no_ref, prompt_with_ref)

        for has_ref in (False, True):
            with self.subTest(mode="raw_baseline", has_reference_image=has_ref):
                req_raw = VisionGenerateRequest(
                    product_id="sku-earbuds-01",
                    product_name="无线降噪耳机",
                    category="Electronics",
                    selling_points=["IPX7防水", "40h续航", "ANC主动降噪"],
                    target_market="Europe",
                    user_prompt="放在木质书桌上",
                    scene_type="lifestyle",
                    aspect_ratio="3:2",
                    prompt_mode="raw_baseline",
                )
                raw_prompt = build_prompt(req_raw, has_reference_image=has_ref)
                self.assertIn("无线降噪耳机", raw_prompt)
                self.assertIn("放在木质书桌上", raw_prompt)
                self.assertNotIn(directive, raw_prompt)
                self.assertNotIn("watermark", raw_prompt.lower())
                self.assertNotIn("乱码", raw_prompt)


if __name__ == "__main__":
    unittest.main()
