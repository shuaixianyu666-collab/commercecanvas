"""Deterministic scene templates, aspect-ratio sizing, and 4-stage prompt engine."""

from __future__ import annotations

from typing import Any

from services.vision.schemas import SceneTemplate, VisionGenerateRequest

SCENE_TEMPLATES: dict[str, SceneTemplate] = {
    "white_bg": SceneTemplate(
        scene_type="white_bg",
        name="电商纯白底主图",
        description="符合亚马逊、独立站与主流电商平台规范的纯白底商品主图模板",
        default_aspect_ratio="1:1",
        composition_directive=(
            "商品严格居中构图，主体占画面面积约 85%，完整展示产品全貌无裁切，"
            "纯白背景 #FFFFFF，底部仅保留极柔和自然接触投影"
        ),
        lighting_directive="商业影棚均匀柔光布光，高显色真实还原材质纹理与色彩，无刺眼高光过曝",
        background_directive="纯净无缝 #FFFFFF 纯白背景，无任何杂物、道具或多余阴影",
        negative_constraints=[
            "杂乱背景",
            "彩色渐变底色",
            "商品主体变形或缺失部件",
        ],
        recommended_use="Amazon / Shopify / 平台主图与SKU首图",
    ),
    "lifestyle": SceneTemplate(
        scene_type="lifestyle",
        name="真实场景图",
        description="贴合目标消费市场日常使用语境的沉浸式场景化商品摄影模板",
        default_aspect_ratio="3:2",
        composition_directive=(
            "以商品为视觉焦点，采用三分法黄金构图置于真实日常使用环境中，"
            "前景与背景自然虚化形成空间层次感，突出产品使用体验与材质质感"
        ),
        lighting_directive="自然柔和日光或温馨室内氛围光，明暗过渡细腻，具商业广告摄影高级感",
        background_directive="与品类高度契合的真实生活化环境与适度搭配道具，不喧宾夺主",
        negative_constraints=[
            "塑料感假背景",
            "透视比例失调",
            "过度杂乱分散注意力",
        ],
        recommended_use="商品副图、独立站Banner与使用场景展示",
    ),
    "social_poster": SceneTemplate(
        scene_type="social_poster",
        name="社媒种草海报图",
        description="面向 Instagram / TikTok / 小红书等社媒投放的高视觉冲击力种草构图模板",
        default_aspect_ratio="2:3",
        composition_directive=(
            "高视觉张力社媒种草构图，商品主体突出立体感，色彩明快高级且具强对比度，"
            "上下留出适度视觉呼吸空间便于移动端首屏聚焦"
        ),
        lighting_directive="戏剧化商业轮廓光与柔和主光结合，凸显产品高光质感与年轻潮流氛围",
        background_directive="高审美趋势感色块、几何展台或潮流质感背景，干净利落",
        negative_constraints=[
            "灰暗沉闷色调",
            "廉价贴纸元素",
            "主体被遮挡",
        ],
        recommended_use="Instagram / TikTok / 小红书信息流与种草封面",
    ),
    "detail_banner": SceneTemplate(
        scene_type="detail_banner",
        name="详情页卖点横幅图",
        description="专为电商详情页与活动横幅设计的结构化留白版式模板，杜绝AI乱码文字",
        default_aspect_ratio="16:9",
        composition_directive=(
            "非对称电商详情页横幅构图，商品稳健置于画面一侧，另一侧预留 30%-35% "
            "纯净留白区域用于后期文案排版，严禁在画面中生成任何文字、文案或排版元素"
        ),
        lighting_directive="精细商业特写布光，清晰刻画工艺细节与核心卖点结构",
        background_directive="低饱和度高级纯色或极简渐变背景，确保留白区干净无干扰纹理",
        negative_constraints=[
            "画面内出现文字或假文案 (no text, no typography)",
            "留白区出现杂物",
            "构图拥挤",
        ],
        recommended_use="详情页首屏KV、卖点拆解横幅与落地页头图",
    ),
}

_SIZE_MATRIX: dict[str, dict[str, str]] = {
    "standard": {
        "1:1": "1024x1024",
        "3:2": "1536x1024",
        "16:9": "1536x1024",
        "2:3": "1024x1536",
        "9:16": "1024x1536",
    },
    "legacy_dalle": {
        "1:1": "1024x1024",
        "3:2": "1792x1024",
        "16:9": "1792x1024",
        "2:3": "1024x1792",
        "9:16": "1024x1792",
    },
}

_TEMPLATE_ORDER = ("white_bg", "lifestyle", "social_poster", "detail_banner")

_BASE_NEGATIVE_CLAUSE = (
    "Negative constraints: 严禁生成水印(watermark)、乱码、变形、多余文字(no text)、"
    "低清晰度噪点或畸形部件。"
)


def get_scene_templates() -> list[SceneTemplate]:
    """Return all 4 deterministic scene templates in canonical order."""
    return [SCENE_TEMPLATES[key] for key in _TEMPLATE_ORDER]


def resolve_image_size(aspect_ratio: str, size_profile: str = "standard") -> str:
    """Resolve logical aspect ratio to concrete pixel dimensions for the given profile."""
    profile_map = _SIZE_MATRIX.get(size_profile)
    if profile_map is None:
        raise ValueError(f"Unsupported size_profile: {size_profile!r}")
    size = profile_map.get(aspect_ratio)
    if size is None:
        raise ValueError(f"Unsupported aspect_ratio: {aspect_ratio!r}")
    return size


# The canvas maps material close-ups to the gateway's existing detail_banner
# enum. Keep the original banner template for regular MCP and REST clients.
_CANVAS_CLOSEUP = SCENE_TEMPLATES["detail_banner"].model_copy(update={
    "composition_directive": "微距局部特写，画面只截取商品表面与一个工艺连接处，纹理和边缘占满画面，商品轮廓延伸至画框外",
    "lighting_directive": "柔和的斜侧光，清晰表现真实表面纹理、细小起伏与边缘工艺，焦点落在材质细节上",
    "background_directive": "商品材质本身即背景，边缘自然浅景深虚化，保持真实比例和原有结构",
    "negative_constraints": ["完整商品全景", "横幅排版或大面积留白", "虚构材质和配件"],
})


def build_prompt(request: VisionGenerateRequest, *, has_reference_image: bool = False,
                 canvas_request: bool = False) -> str:
    """Build deterministic generation prompt in either 'structured' or 'raw_baseline' mode."""
    product_name = request.product_name.strip()
    user_prompt = (request.user_prompt or "").strip()

    if request.prompt_mode == "raw_baseline":
        parts = [product_name]
        if user_prompt:
            parts.append(user_prompt)
        return "，".join(parts)

    template = (_CANVAS_CLOSEUP if canvas_request and request.scene_type == "detail_banner"
                else SCENE_TEMPLATES[request.scene_type])

    # Stage 1: Subject & Product Attributes (+ reference image fidelity directive)
    stage1_parts = [f"核心商品：{product_name}"]
    if request.category.strip():
        stage1_parts.append(f"品类：{request.category.strip()}")
    if request.selling_points:
        stage1_parts.append(f"核心卖点：{'、'.join(request.selling_points)}")
    if has_reference_image:
        stage1_parts.append(
            "参考图一致性约束：严格保持参考图中商品的外形轮廓、结构比例、材质细节与主色调一致，不篡改产品本体"
        )
    stage1 = "；".join(stage1_parts)

    # Stage 2: Scene Template & Target Market Style
    stage2_parts = [
        f"构图规范：{template.composition_directive}",
        f"布光规范：{template.lighting_directive}",
        f"背景规范：{template.background_directive}",
    ]
    if request.target_market.strip():
        stage2_parts.append(f"目标市场审美偏好：{request.target_market.strip()}")
    stage2_parts.append(f"目标画幅比例：{request.aspect_ratio}")
    stage2 = "；".join(stage2_parts)

    # Stage 3: User Custom Prompt
    stage3 = f"用户补充要求：{user_prompt}" if user_prompt else ""

    # Stage 4: Negative Constraints (strictly after user_prompt)
    extra_negatives = "、".join(template.negative_constraints)
    stage4 = (
        f"{_BASE_NEGATIVE_CLAUSE} 场景专项排除：{extra_negatives}。"
        if extra_negatives
        else _BASE_NEGATIVE_CLAUSE
    )

    sections = [stage1, stage2]
    if stage3:
        sections.append(stage3)
    sections.append(stage4)
    return "\n".join(sections)


def build_prompt_diff_summary(
    raw_prompt: str,
    structured_prompt: str,
    scene_type: str,
    has_reference_image: bool,
) -> dict[str, Any]:
    """Summarize deterministic differences between raw_baseline and structured prompts."""
    template = SCENE_TEMPLATES.get(scene_type)
    added_directives = [
        "subject_and_selling_points",
        "scene_composition_and_lighting",
        "negative_quality_guards",
    ]
    if has_reference_image:
        added_directives.append("reference_identity_lock")

    return {
        "scene_type": scene_type,
        "scene_name": template.name if template else scene_type,
        "raw_length": len(raw_prompt),
        "structured_length": len(structured_prompt),
        "length_delta": len(structured_prompt) - len(raw_prompt),
        "has_reference_image": has_reference_image,
        "added_directives": added_directives,
    }
