---
name: image-generation
description: 商绘智界（CommerceCanvas）跨境电商商品视觉创作与主体一致性生图技能。支持从选品卡片提取商品上下文与逗号分隔卖点，按四大电商场景构图模板与目标市场审美规范调用远程视觉 MCP/OpenAPI 工具，自动处理长耗时防 504 异步任务轮询与双轨对比，输出标准画布素材 JSON 回流前端画布。
---

# 跨境电商商品视觉创作技能（`image-generation`）

## 一、技能定位与职责边界

`image-generation` 是商绘智界（CommerceCanvas）面向跨境电商选品与视觉营销的核心生成技能：

1. **承接上游商品上下文**：接收成员 A（`product-research` 选品技能）输出的候选商品数据或成员 C 画布前端当前选中的商品卡片上下文。
2. **主体一致性锁定与结构化构图**：将原始商品属性转化为确定性的四段式商业摄影指令，严格保持云服务器参考图中的商品外观、配色、材质与结构细节不走样。
3. **双模 MCP / OpenAPI 远程工具编排**：调用远程视觉服务的 5 个标准工具完成单图生成、异步任务轮询与裸调/结构化双轨对比评测。
4. **画布素材持久化回流**：始终输出可公开直连的持久化 `image_url`（`/assets/generated/...`）与标准化资产元数据 JSON，供成员 C 画布直接渲染卡片、展示三联对比及导出归档。

---

## 二、跨境电商商品上下文提取规范

在调用任何生图工具前，按以下字段规则从对话上下文或选中商品卡片中提取并规范化参数：

| 字段名 | 类型 | 必填 | 提取与归一化规范 |
| :--- | :--- | :---: | :--- |
| `product_name` | `string` | 是 | 提取核心商品标准名称（去除冗余促销前缀，如保留 `"Portable Espresso Maker"` 或 `"无线主动降噪耳机"`），严禁传空白字符串。 |
| `product_id` | `string` | 否 | 原样透传上游选品卡片的商品唯一标识（如 `"sku-earbuds-01"`），用于回流画布时自动挂载至对应商品节点。 |
| `category` | `string` | 否 | 商品所属垂类（如 `"Electronics"`、`"Home & Kitchen"`、`"Outdoor"`），辅助匹配摄影棚材质与环境光质感。 |
| `selling_points` | `string` | 否 | **必须拼装为逗号分隔的扁平字符串**（如 `"IPX7防水, 40h续航, ANC主动降噪"`），避免大模型在 OpenAPI/MCP 调用时出现数组序列化偏差；服务端会自动切分中英文逗号与分号并去重空白。 |
| `target_market` | `string` | 否 | 目标区域市场，标准值推荐：`North America`（北美）、`Europe`（欧洲）、`Japan & Korea`（日韩）、`Southeast Asia`（东南亚）。详细市场审美见 `references/ecommerce-visual-guidelines.md`。 |
| `reference_image_url` | `string` | 否 | 云服务器托管的商品原图 `https://`（或白名单 `http://`）完整链接，或相对于 `REF_IMAGE_BASE_URL` 的安全路径（如 `"earbuds/front.jpg"`）。**严禁传入 `file://`、`ftp://` 或内网私有地址**。 |
| `scene_type` | `string` | 否 | 枚举值：`white_bg`（默认）、`lifestyle`、`social_poster`、`detail_banner`。 |
| `aspect_ratio` | `string` | 否 | 枚举值：`1:1`（默认）、`3:2`、`16:9`、`2:3`、`9:16`。 |
| `user_prompt` | `string` | 否 | 用户额外指定的镜头、道具、色调或摆放补充说明（如 `"放在北欧风浅色原木书桌上，晨光斜射"`）。 |
| `fallback_to_txt2img` | `boolean` | 否 | 默认为 `true`。当 `reference_image_url` 出现 404 或网络拉取异常时，自动平滑降级为基于商品名称与卖点的结构化纯文生图，并在返回结果标记 `used_reference_image=false` 与 `error_code="REF_IMAGE_FALLBACK"`。 |

---

## 三、商品主体一致性锁定 SOP（Subject Identity Lock）

1. **有参考图模式（`reference_image_url` 非空）**：
   - 优先走图像编辑 / 图生图链路（如 `gpt-image-2.6` `/v1/images/edits` 或火山方舟参考图通道）。
   - 锁定原图商品的几何轮廓、工业设计比例、物理按键/接口位置、表面材质纹理与主体配色；**仅替换背景环境、光影氛围与辅助陈列道具**，严禁私自增删商品组件或篡改品牌标识。
2. **无参考图 / 降级文生图模式**：
   - 基于 `product_name`、`category` 与前 3~5 条核心物理外观类 `selling_points` 构建高确定性的单主体商业静物描述，确保画面焦点唯一、无多主体拼贴畸变。
3. **四段式确定性 Prompt 注入顺序（`structured` 模式）**：
   - **第 1 段（主体一致性锁定段）**：锁定商品名称、品类属性、核心卖点物理特征及参考图外观保持指令。
   - **第 2 段（电商场景与目标市场审美规范段）**：注入 `scene_type` 标准构图指令与 `target_market` 地域光影审美参数。
   - **第 3 段（用户补充创作指令段）**：融合 `user_prompt` 个性化场景细节（不破坏第 1 段主体结构与第 2 段留白铁律）。
   - **第 4 段（硬性负面与合规约束段）**：强制排除水印（`watermark`）、乱码文字、促销牛皮癣贴纸、畸形结构与侵权商标。

---

## 四、4 套场景构图模板与画幅选择决策表

当用户未显式指定 `scene_type` 或 `aspect_ratio` 时，根据营销用途按下表决策（完整市场视觉细则请查阅 [ecommerce-visual-guidelines.md](references/ecommerce-visual-guidelines.md)）：

| 营销诉求 / 投放渠道 | 推荐 `scene_type` | 推荐 `aspect_ratio` | 标准像素尺寸 (`standard` / `legacy_dalle`) | 核心构图与光影硬约束 |
| :--- | :--- | :---: | :---: | :--- |
| **电商平台搜索首图 / SKU 标准白底主图**（Amazon / Temu / Shopee） | `white_bg` | `1:1` | `1024x1024` / `1024x1024` | 纯白背景 `#FFFFFF`，商品主体居中且画面占比约 **85%**，柔和商业棚拍布光，边缘锐利干净，无杂物道具遮挡。 |
| **详情页场景种草图 / 独立站产品故事图**（Shopify / 品牌站） | `lifestyle` | `3:2` 或 `16:9` | `1536x1024` / `1792x1024` | 结合 `target_market` 匹配真实居家、桌面或户外使用情境，自然采光与柔和景深虚化，道具克制衬托主体。 |
| **短视频封面 / 社媒竖版种草海报**（TikTok / Instagram Reels / 小红书） | `social_poster` | `9:16` 或 `2:3` | `1024x1536` / `1024x1792` | 高视觉张力对角线或前中后景层次构图，强化材质高光与氛围感色调，上下安全区适配移动端全屏信息流。 |
| **详情页首屏横幅 / 画布配文营销 Banner** | `detail_banner` | `3:2` 或 `16:9` | `1536x1024` / `1792x1024` | 黄金分割偏置构图，单侧预留 **30%~35%** 纯净低噪点背景留白供画布叠加标题卖点文案，**严禁模型在画面内自行渲染任何促销文字或乱码字母**。 |

---

## 五、5 个远程 MCP / OpenAPI 同名工具调用 SOP 与异步轮询闭环

远程视觉服务在 MCP（Streamable HTTP `POST /mcp` 与 SSE `GET /mcp/sse`）及 OpenAPI 3.0 接口上暴露完全同名的能力。请严格按以下 SOP 调用：

### 5.1 工具清单与职责对照

1. **`list_vision_templates_and_providers`**（对应 `GET /api/v1/vision/templates` & `/providers`）
   - **用途**：首次会话探测或用户询问当前支持的场景模板、画幅枚举及已就绪模型引擎（`openai_compat` 默认 `gpt-image-2.6`、`volc_ark`、`mock`）时调用。
2. **`generate_commerce_image`**（对应 `POST /api/v1/vision/generate`）
   - **用途**：常规单张电商视觉图生成首选入口。支持设置 `wait_timeout_seconds`（建议传 `15`~`20` 秒防网关 504 超时）。
   - **关键特性**：若在 `wait_timeout_seconds` 内完成，直接返回 `status="succeeded"` 与持久化 `image_url`；若超过软等待时间，服务端**不会取消后台生图协程**，而是立即返回 HTTP 200、`status="running"` 及有效 `task_id`。
3. **`submit_image_generation_task`**（对应 `POST /api/v1/vision/tasks`）
   - **用途**：面向已知高耗时高清生图、批量多图并发编排或严格限时网关环境，立即创建后台异步任务并毫秒级返回 `status="running"` 与 `task_id`。
4. **`get_image_generation_task`**（对应 `GET /api/v1/vision/tasks/{task_id}`）
   - **用途**：凭 `task_id` 查询后台生图任务实时进度，直至获取最终 `status="succeeded"` 的持久化 `image_url` 或 `status="failed"` 的错误诊断码。
5. **`compare_commerce_image`**（对应 `POST /api/v1/vision/compare`）
   - **用途**：初赛评测、提示词优化验证或用户要求“对比裸调与 Skill 效果”时调用。服务端对同一云服务器参考图仅安全拉取 1 次，并成对生成 `raw_baseline`（裸调基线）与 `structured`（本技能结构化规范）两张成图及 `prompt_diff_summary`。

### 5.2 防网关 HTTP 504 超时：异步轮询标准闭环流程（必守规则！）

由于真实大模型（如 `gpt-image-2.6`）单次高清渲染通常耗时 15~45 秒，必须严格执行以下状态机闭环：

1. **发起请求**：调用 `generate_commerce_image`（或 `submit_image_generation_task`），确保 `selling_points` 已格式化为逗号分隔字符串。
2. **检查返回 `status`**：
   - 若 `status == "succeeded"` 且 `image_url` 非空：任务已完成，直接进入第 6 节输出画布回流载荷。
   - **若 `status == "running"` 且包含非空 `task_id`**：
     - **严禁将其判定为失败，严禁重复调用 `generate_commerce_image` 重新提交任务！**
     - 立即进入轮询循环：每次间隔 **2~3 秒**，携带原 `task_id` 调用 **`get_image_generation_task`**（`{"task_id": "<返回的task_id>"}`）。
     - 持续轮询（建议上限 35~45 次，总计约 90 秒），直到返回 `status == "succeeded"`（提取非空 `image_url`）或 `status == "failed"`（中止轮询并报告 `error_code` 与 `error_message`）。
   - 若 `status == "failed"`：根据 `error_code`（如 `INVALID_REF_URL`、`DISALLOWED_REF_HOST`、`REF_FETCH_HTTP_ERROR`、`PROVIDER_NOT_CONFIGURED`）向用户给出清晰修复建议。

### 5.3 沙箱纯标准库脚本兜底调用（`scripts/vision_skill_client.py`）

当运行在仅开放命令行执行的受限沙箱环境（无第三方 Python 包）时，可直接调用技能包内置的 **100% Python 标准库客户端**自动完成鉴权注入（`X-API-Key` + `Authorization: Bearer`）与 `running -> succeeded` 轮询：

```bash
python scripts/vision_skill_client.py \
  --base-url "https://vision.commercecanvas.cn" \
  --api-key "$VISION_API_KEY" \
  --product-id "sku-lantern-01" \
  --product-name "Outdoor Solar Camping Lantern" \
  --selling-points "太阳能充电, IP65防水, 三档暖光调光" \
  --target-market "North America" \
  --scene-type "lifestyle" \
  --aspect-ratio "3:2"
```

---

## 六、回流成员 C 画布的结构化 JSON 规范

生图成功（或双轨对比完成）后，除了向用户简要说明构图亮点与参考图使用情况外，必须在回复末尾附上与成员 C 画布卡片渲染协议完全一致的结构化 JSON 代码块，确保画布前端零解析歧义回流渲染与导出：

### 6.1 单图资产回流格式（对齐 `VisionAssetResponse`）

```json
{
  "task_id": "task_9f8a7b6c5d4e",
  "asset_id": "asset_3a2b1c4d5e6f",
  "image_url": "https://vision.commercecanvas.cn/assets/generated/20261205/asset_3a2b1c4d5e6f.png",
  "source_product_id": "sku-lantern-01",
  "provider": "openai_compat",
  "model": "gpt-image-2.6",
  "scene_type": "lifestyle",
  "aspect_ratio": "3:2",
  "size": "1536x1024",
  "prompt_mode": "structured",
  "final_prompt": "...",
  "used_reference_image": true,
  "status": "succeeded",
  "error_code": "",
  "latency_ms": 18420,
  "created_at": "2026-12-05T08:30:00Z"
}
```

### 6.2 双轨对比回流要点（`compare_commerce_image`）

- 同时保留 `reference_image_resolved_url`、`raw_baseline`（`prompt_mode="raw_baseline"`）、`structured`（`prompt_mode="structured"`）与 `prompt_diff_summary` 四个顶层字段，以便画布或工作台同屏呈现「原参考图 vs 裸调 Baseline vs CommerceCanvas Skill」三联视觉对比卡片。
- 校验两张成图的 `image_url` 均为公开可访问的 `/assets/generated/...` 持久化静态链接（免鉴权公开路由，杜绝画布跨域裂图或上游临时链接过期）。
