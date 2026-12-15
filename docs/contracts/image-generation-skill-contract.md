# 商品视觉生成 · 跨成员接入契约

**边界：** A（选品）提供商品事实，C（画布）传递当前选中的卡片与创作参数，B（视觉服务）生成并持久化素材。调用方向 A → C → B；回流方向 B → C。不要用商品名代替商品 ID 关联素材，也不要把供应商临时下载地址写进画布。

## 1. 从商品卡片发起请求

| A / C 持有的数据 | C → B 字段 | 约定 |
|---|---|---|
| 商品 ID、名称 | `product_id`, `product_name` | ID 原样透传；名称必填，去空白后不得为空。缺少 ID 仍可生成，但不能自动关联上游卡片。 |
| 品类、目标市场 | `category`, `target_market` | 字符串；未知则省略，不推断商品事实。 |
| 商品卖点 | `selling_points` | MCP/OpenAPI 用逗号分隔的字符串；REST 也接受字符串数组。 |
| 原图链接 / 对象路径 | `reference_image_url` | 公开 HTTP(S) 图片，或相对于 `REF_IMAGE_BASE_URL` 的路径；不是本地文件。无参考图则省略。 |
| 创作要求 | `user_prompt`, `scene_type`, `aspect_ratio` | 场景 `white_bg/lifestyle/social_poster/detail_banner`；画幅 `1:1/3:2/2:3/16:9/9:16`。单图默认白底，对比默认生活场景；默认画幅 1:1。 |
| 执行选项 | `provider`, `model`, `prompt_mode` | 引擎/模型省略时使用服务配置。单图默认 `structured`；对比接口自行分别指定两种模式。工作台的 `style_preset` 不是 Wave 1 提示词参数。 |
| 参考图失败策略 | `fallback_to_txt2img` | 默认 `true`；必须保留主体参考时显式传 `false`。 |
| 长任务 | `async_mode`, `wait_timeout_seconds` | 单图可立即异步返回，或设非负软等待秒数；超时不会取消生图协程。也可直接 POST `/tasks`。 |

示例（HTTP 请求体，也是 MCP 单图工具的 `arguments`）：

```json
{"product_id":"sku-lamp-01","product_name":"床头灯","selling_points":"无级调光,暖白光","reference_image_url":"lamps/front.png","scene_type":"detail_banner","aspect_ratio":"3:2","wait_timeout_seconds":15}
```

## 2. B → C：按状态消费素材

REST 前缀为 `/api/v1/vision`。`POST /generate`、`POST /tasks` 和 `GET /tasks/{task_id}` 共用资产响应。**HTTP 200 不等于生图成功。**

| 返回字段 | 画布动作 |
|---|---|
| `status`, `task_id` | `running`：占位并保存任务 ID，每 2–3 秒查原任务；停止轮询不等于取消任务。不要重新提交。`failed`：展示错误，不创建图片卡片。 |
| `asset_id`, `source_product_id`, `image_url` | `succeeded` 且 URL 非空时，以资产 ID 识别素材，以来源 ID 挂回商品，以完整 URL 渲染/导出。一个商品可对应多个资产。 |
| `provider`, `model`, `scene_type`, `aspect_ratio`, `size`, `prompt_mode` | 展示实际引擎、模型、场景、逻辑画幅与实际像素尺寸。逻辑画幅不保证等于像素宽高比。 |
| `final_prompt`, `revised_prompt` | 检视实际发送的提示词及供应商返回的改写；后者可能为空。 |
| `used_reference_image`, `reference_image_resolved_url` | 指示实际使用的参考图；不能仅凭入参 URL 判断已使用。 |
| `error_code`, `error_msg`, `error_message` | 后两者为资产响应中同义的诊断文字，兼容工作台；`REF_IMAGE_FALLBACK` 是成功附带的警告。 |
| `latency_ms`, `created_at`, `updated_at` | 耗时为毫秒；时间戳按 UTC 记录。 |

`POST /compare` 仅拉取一次参考图，返回 `reference_image_resolved_url`、`raw_baseline`、`structured`、`prompt_diff_summary`。分别检查两份资产状态，再渲染「原图 / 裸调 / 结构化」；不要把同一请求中的两个 `asset_id` 合并。对比是同步操作，不返回可轮询的对比任务。

`GET /assets?limit=20&product_id=...` 返回 `{total, items}`，数量是过滤后总数；`GET /providers`、`GET /templates` 用于发现配置与模板。**只有公开图片 `/assets/generated/...` 免鉴权**；素材清单和任务接口仍需鉴权。图片 URL 本身不是保密通道，不应生成或发布敏感原图。

| 情况 / 错误码 | 协议表现 | C / 运维处理 |
|---|---|---|
| `UNAUTHORIZED` | HTTP 401，`error_msg` | 核对服务端与客户端密钥；不要写进卡片或提交到版本库。 |
| `TASK_NOT_FOUND` | REST 404 / MCP 查询工具 `isError=true` | 核对环境、任务 ID 和存储卷。 |
| 参数不合法 | REST 422 / MCP 无效参数 `-32602` | 检查商品名、场景、画幅及等待秒数。 |
| `REF_IMAGE_FALLBACK` | `succeeded`, `used_reference_image=false` | 可渲染，但必须提示未使用原图；错误文字保留拉取原因。 |
| `INVALID_REF_URL`, `DISALLOWED_REF_HOST` | 禁止降级时 `failed` | 检查协议、基地址和域名白名单。 |
| `REF_FETCH_HTTP_ERROR`, `REF_FETCH_TIMEOUT` | 同上 | 检查对象权限、上游状态与网络。 |
| `REF_IMAGE_TOO_LARGE`, `INVALID_IMAGE_MAGIC` | 同上 | 缩小图片，或提供真正的 PNG/JPEG/WebP。 |
| `PROVIDER_NOT_FOUND`, `PROVIDER_NOT_CONFIGURED` | `failed` | 核对 `/providers` 的名称与 configured 字段。 |
| `PROVIDER_TIMEOUT`, `PROVIDER_HTTP_ERROR`, `PROVIDER_INVALID_RESPONSE`, `INVALID_IMAGE_SIZE` | `failed` | 检查上游端点、规格、可用额度和响应格式；软等待不是供应商超时。 |
| `GENERATION_FAILED`, `TASK_CANCELLED` | `failed` | 按资产/任务 ID 查服务日志和磁盘空间；勿把失败当成图片 URL。 |

## 3. 部署：本地先走 mock，云端再启用模型

从仓库根执行 `python -m pip install -r services/vision/requirements.txt`。将 `.env.example` 复制为 `services/vision/.env`（不提交）；非空进程环境变量优先。本地最小配置：

```dotenv
VISION_DEFAULT_PROVIDER=mock
PUBLIC_BASE_URL=http://127.0.0.1:8002
# Windows 示例：使用工作区以外的可写目录
VISION_STORAGE_DIR=C:/CommerceCanvasData/vision
```

启动：`python -m uvicorn services.vision.main:app --host 127.0.0.1 --port 8002 --workers 1`。打开 `/workbench/`，从 `/health` 确认默认模型。离线验收：`python -B -m services.vision.cli --provider mock --product-name 台灯 --compare --temp-storage --pack-skill-temp`。临时模式在退出时删除图片和 ZIP，输出 URL 不用于正式画布。CLI 的 `--async-mode` 会报告任务 ID 并等待后台完成再退出；远程调用需要立即返回时用 HTTP `/tasks`。

云端示例（替换域名、端点和密钥，使用服务账号可写持久卷；密钥由部署环境注入）：

```dotenv
VISION_DEFAULT_PROVIDER=openai_compat
OPENAI_BASE_URL=https://your-compatible-provider.example/v1
OPENAI_IMAGE_MODEL=gpt-image-2.6
OPENAI_SIZE_PROFILE=standard
OPENAI_TIMEOUT_SEC=120
# OPENAI_API_KEY=<兼容服务的凭证>
# 改用方舟：VISION_DEFAULT_PROVIDER=volc_ark
ARK_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
# ARK_API_KEY=<方舟凭证>
# ARK_MODEL_ENDPOINT=<当前账号已开通的图像推理端点或模型标识>
ARK_TIMEOUT_SEC=120
PUBLIC_BASE_URL=https://vision.your-domain.example
AGENTARTS_SERVER_URL=https://vision.your-domain.example
REF_IMAGE_BASE_URL=https://cdn.your-domain.example/sku
REF_IMAGE_ALLOWED_HOSTS=cdn.your-domain.example
REF_IMAGE_MAX_BYTES=10485760
REF_IMAGE_TIMEOUT_SEC=15
# /generate 未显式指定等待窗口时使用此值；不设置则等待完成
VISION_DEFAULT_WAIT_TIMEOUT_SEC=15
VISION_STORAGE_DIR=/var/lib/commercecanvas/vision
VISION_CORS_ALLOW_ORIGINS=https://canvas.your-domain.example,https://vision.your-domain.example
# VISION_API_KEY=<部署时必须注入高熵密钥>
```

`gpt-image-2.6` 是本仓库的兼容服务模型配置，不代表任一供应商必然提供该模型；开通的服务须支持对应生成/编辑接口。`REF_IMAGE_BASE_URL` 用于读原图，`PUBLIC_BASE_URL` 用于发布生成图，勿混淆。空 `REF_IMAGE_ALLOWED_HOSTS` 不限制主机，生产必须明确配置可信 CDN，限制服务出站访问。单 worker 持有 MCP 会话和运行中的协程；持久卷保存任务记录但不能在进程被杀后续跑。停机应等待在途任务结束。

### HTTPS 反代（二选一）

Nginx：将域名指向网关并装好证书。在 `http` 块定义不含查询串的访问日志格式，在 `server` 中启用；不要让 URL 中的 `api_key` / `session_id` 进入代理、应用或链路追踪日志。首选请求头鉴权。

```nginx
log_format vision '$remote_addr $request_method $uri $status';
server {
    listen 443 ssl;
    server_name vision.your-domain.example;
    ssl_certificate /etc/ssl/vision/fullchain.pem;
    ssl_certificate_key /etc/ssl/vision/privkey.pem;
    access_log /var/log/nginx/vision-access.log vision;
    location ^~ /mcp {
        # 同时覆盖 /mcp、/mcp/sse、/mcp/messages；不改写路径或查询串
        proxy_buffering off;
        proxy_read_timeout 120s;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_pass http://127.0.0.1:8002;
    }
    location / {
        proxy_read_timeout 120s;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_pass http://127.0.0.1:8002;
    }
}
```

Caddy：同样保留原始路径，让 SSE 帧立即刷出。**`/mcp` 与 `/mcp/sse` 都要禁用代理响应缓冲，并为上游读取留出 120 秒**；Nginx 的 `proxy_buffering off` / `proxy_read_timeout 120s` 不可原样写入 Caddyfile。

```caddyfile
vision.your-domain.example {
    @mcp path /mcp /mcp/*
    reverse_proxy @mcp 127.0.0.1:8002 {
        flush_interval -1
        transport http {
            read_timeout 120s
        }
    }
    reverse_proxy 127.0.0.1:8002
}
```

正式部署前用 `nginx -t` 或 `caddy validate` 检查配置。后端仅监听回环，公网开放 HTTPS；使用查询串凭证时关闭 Uvicorn 默认访问日志（`--no-access-log`）或使用脱敏配置。反代读取超时不替代任务轮询；空闲 SSE 连接断开后重新握手，不复用旧 session。

## 4. 华为云 AgentArts 接入与验收清单

1. **验证公网服务。** 从云端可达网络访问 `/health`，确认 `auth_required=true`、`agentarts_server_url_valid=true`。校验器只检查 URL 语法和 IP 范围，不验证 DNS、证书或实际连通性。用实际 `image_url` 验证图片可以无密钥直接读取。
2. **注册远程 MCP 服务。** 在工具管理中选择远程服务，首选 Streamable HTTP，地址为 `https://<公网域名>/mcp`；若客户端使用传统 SSE，则选 `https://<公网域名>/mcp/sse`，不要填 `/mcp/messages`。配置 `Authorization: Bearer <key>` 或 `X-API-Key: <key>`。仅在客户端不能传头时用 `?api_key=...`。
3. **探测工具与会话。** HTTP 客户端 `initialize` 后保存 `Mcp-Session-Id`，发 `notifications/initialized`，再 `tools/list`。SSE 应立即收到 `endpoint` 帧，向其给出的地址 POST，接收 `message` 帧。会话 ID 是临时凭据：只允许该 SSE 会话收消息和关闭，不解锁 REST 或其他会话。用 `DELETE /mcp` 关闭。两种传输均应发现 5 个工具：`generate_commerce_image`、`submit_image_generation_task`、`get_image_generation_task`、`compare_commerce_image`、`list_vision_templates_and_providers`。
4. **导入技能包。** 先运行 `python -B -m services.vision.cli --pack-skill-temp`；再用 `--pack-skill /tmp/image-generation.zip`（Windows 用工作区外的绝对路径）生成上传件。包须小于 5 MiB，根目录 `image-generation/` 含 `SKILL.md`、参考文档及标准库客户端。导入为技能并绑定到目标智能体，同时启用上述工具。若使用技能脚本，还须提供可达的 `VISION_BASE_URL` 和 `VISION_API_KEY`；不要把密钥打入 ZIP。
5. **OpenAPI 备选。** 无 MCP 时，从已鉴权的 `GET /api/v1/vision/agentarts-schema` 获取导入文件，确认响应头 `X-AgentArts-Server-Valid: true`、`X-AgentArts-Server-Placeholder: false`。离线静态文件 `vision-agentarts-openapi.json` 的 `servers[0].url` 是占位符，导入副本中必须替换为真实公网 HTTPS。不要导入 FastAPI 的通用 `/openapi.json`。此备选只提供单图、提交、查询、模板（`list_scene_templates`）四个操作，不含双轨对比或引擎发现。按所选鉴权方式在平台单独配置密钥。
6. **端到端验收。** 先用 mock 提交一个带商品 ID 的任务，凭原 ID 轮询并将公开 PNG 挂回同一商品；再用可控的无效参考图分别验证降级成功与禁止降级时失败。切换真实供应商后再做一次有授权图片的生成与费用验收。工具注册、技能导入和模型实际出图是三个独立检查点。
