/**
 * 商绘智界 · Vision Studio & AgentArts Hub
 * Native ES Module workbench client — zero build / zero CDN dependencies.
 */

const API_KEY_STORAGE_KEY = "commercecanvas_vision_api_key";

const PRESET_SKUS = [
  {
    product_id: "sku-earbuds-pro",
    label: "降噪蓝牙耳机",
    marketTag: "Europe · Electronics",
    product_name: "AeroBuds Pro ANC Wireless Earbuds",
    category: "Electronics",
    selling_points: "45dB混合主动降噪, 40h超长续航, IPX5级防水, 空间音频",
    target_market: "Europe",
    style_preset: "minimalist_nordic",
    scene_type: "lifestyle",
    aspect_ratio: "3:2",
    reference_image_url: "",
    user_prompt: "置于北欧胡桃木极简书桌上，晨光从左侧45度柔和洒入，突出哑光金属质感与精致充电仓",
  },
  {
    product_id: "sku-espresso-go",
    label: "便携意式咖啡机",
    marketTag: "North America · Kitchen",
    product_name: "NomadPress 20Bar Portable Espresso Maker",
    category: "Home & Kitchen",
    selling_points: "20Bar黄金高压萃取, Type-C车载快充, 316食品级不锈钢内胆",
    target_market: "North America",
    style_preset: "commercial_studio",
    scene_type: "detail_banner",
    aspect_ratio: "16:9",
    reference_image_url: "",
    user_prompt: "深岩灰厨房台面旁搭配现磨浓缩咖啡油脂，右侧保留干净留白区域供画布叠加卖点文案",
  },
  {
    product_id: "sku-lantern-camp",
    label: "太阳能露营灯",
    marketTag: "Japan & Korea · Outdoor",
    product_name: "LumaCamp Solar Vintage Camping Lantern",
    category: "Outdoor & Sports",
    selling_points: "无级暖光调光, 太阳能+Type-C双充, IPX6暴雨级防水, 72h长续航",
    target_market: "Japan & Korea",
    style_preset: "outdoor_natural",
    scene_type: "social_poster",
    aspect_ratio: "9:16",
    reference_image_url: "",
    user_prompt: "黄昏森林露营实木折叠桌上点亮柔和2700K暖光，背景虚化帐篷与晚霞氛围感",
  },
  {
    product_id: "sku-serum-botanic",
    label: "多肽修护精华液",
    marketTag: "Southeast Asia · Beauty",
    product_name: "Verdant Peptide Barrier Repair Serum",
    category: "Beauty & Skincare",
    selling_points: "高纯度植物多肽, 72h深层锁水, 敏肌零酒精配方, 磨砂玻璃滴管瓶",
    target_market: "Southeast Asia",
    style_preset: "high_contrast_editorial",
    scene_type: "white_bg",
    aspect_ratio: "1:1",
    reference_image_url: "",
    user_prompt: "商业柔光棚拍纯白背景，清晰呈现半透明磨砂玻璃滴管瓶身光泽与自然底部投影",
  },
];

const FALLBACK_TEMPLATES = [
  {
    scene_type: "white_bg",
    title: "纯白主图",
    description: "#FFFFFF 纯白底、主体占比 85%、商业柔光棚拍",
  },
  {
    scene_type: "lifestyle",
    title: "场景实拍",
    description: "贴合目标市场真实居家/户外环境与自然光影",
  },
  {
    scene_type: "social_poster",
    title: "社媒种草",
    description: "高视觉张力构图、氛围感色调与道具搭配",
  },
  {
    scene_type: "detail_banner",
    title: "详情横幅",
    description: "黄金分割偏置，预留 30%~35% 干净留白且严禁渲染文字",
  },
];

const ASPECT_SIZE_HINTS = {
  "1:1": "1024×1024",
  "3:2": "1536×1024",
  "16:9": "1536×1024",
  "2:3": "1024×1536",
  "9:16": "1024×1536",
};

const state = {
  apiKey: "",
  health: null,
  providers: [],
  templates: [...FALLBACK_TEMPLATES],
  selectedSceneType: "white_bg",
  selectedAspectRatio: "1:1",
  activeView: "single",
  activeInspectorTab: "prompt",
  currentAsset: null,
  currentCompare: null,
  cachedOpenApiSchema: null,
  pollAbortController: null,
  isBusy: false,
};

const els = {};

function $(id) {
  return document.getElementById(id);
}

function cacheDom() {
  const ids = [
    "healthStatusChip", "healthDot", "healthStatusText", "defaultEngineText", "providerLights",
    "authBox", "apiKeyInput", "toggleApiKeyVisBtn", "apiKeyVisLabel", "applyApiKeyBtn",
    "toggleHubBtn", "refreshServiceBtn", "authAlertBanner", "authAlertMessage", "dismissAuthAlertBtn",
    "agentArtsHub", "mcpHttpUrl", "mcpSseUrl", "probeMcpBtn", "mcpSessionBadge",
    "mcpToolCountBadge", "mcpToolsList", "httpsComplianceBadge", "agentArtsServerUrl",
    "refImageBaseUrl", "httpsComplianceNote", "previewOpenApiBtn", "copyOpenApiBtn", "downloadOpenApiBtn",
    "skuPresetGrid", "productIdInput", "categoryInput", "productNameInput", "sellingPointsInput",
    "targetMarketSelect", "stylePresetSelect", "refImageUrlInput", "refThumbImg",
    "refThumbPlaceholder", "refPreviewStatus", "refResolvedUrl", "resolvedSizeHint",
    "templateGrid", "aspectRatioGroup", "providerSelect", "modelInput", "userPromptInput",
    "promptModeSelect", "waitTimeoutInput", "fallbackCheckbox", "asyncTaskCheckbox",
    "generateBtn", "compareBtn", "formErrorBox",
    "tabSingle", "tabCompare", "stageStatusLine",
    "pollingBanner", "pollingTaskId", "pollingStats", "cancelPollBtn", "pollingProgressBar",
    "singleViewPanel", "singleEmptyState", "singleResultImg",
    "metaStatusBadge", "metaRefBadge", "metaFallbackBadge", "metaSizeBadge", "metaLatencyBadge", "metaEngineBadge",
    "copyImageUrlBtn", "downloadSingleBtn",
    "inspTabPrompt", "inspTabJson", "copyInspectorBtn", "inspectorPromptView", "inspectorJsonView",
    "compareViewPanel", "cmpRefImg", "cmpRefEmpty", "cmpRefUrl",
    "cmpRawImg", "cmpRawEmpty", "cmpRawLatency", "cmpRawRefBadge", "cmpRawDownload", "cmpRawPrompt",
    "cmpSkillImg", "cmpSkillEmpty", "cmpSkillLatency", "cmpSkillRefBadge", "cmpSkillDownload", "cmpSkillPrompt",
    "cmpDiffMeta", "cmpDiffGrid",
    "galleryCountBadge", "refreshGalleryBtn", "assetGalleryGrid",
    "openApiModal", "openApiModalMeta", "openApiModalCode",
    "modalCopySchemaBtn", "modalDownloadSchemaBtn", "closeModalBtn", "toastRegion",
  ];
  for (const id of ids) {
    els[id] = $(id);
  }
}

/* ==========================================================================
   Toast, Clipboard & Helpers
   ========================================================================== */

function showToast(message, variant = "info") {
  const node = document.createElement("div");
  node.className = `toast ${variant === "ok" ? "toast-ok" : variant === "err" ? "toast-err" : ""}`;
  node.textContent = message;
  els.toastRegion.appendChild(node);
  window.setTimeout(() => {
    node.remove();
  }, 3200);
}

async function copyText(text, successMsg = "已复制到剪贴板") {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg, "ok");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast(successMsg, "ok");
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function showAuthError(detail) {
  els.authBox.classList.add("auth-error");
  els.authAlertBanner.classList.remove("hidden");
  if (detail) {
    els.authAlertMessage.textContent = `鉴权未通过 (401)：${detail}。请在右上角输入有效 X-API-Key 并点击「应用」。`;
  }
}

function clearAuthError() {
  els.authBox.classList.remove("auth-error");
  els.authAlertBanner.classList.add("hidden");
}

function buildAuthHeaders(extra = {}) {
  const headers = { ...extra };
  if (state.apiKey) {
    headers["X-API-Key"] = state.apiKey;
  }
  return headers;
}

async function apiFetchJson(url, options = {}) {
  const headers = buildAuthHeaders(options.headers || {});
  const resp = await fetch(url, { ...options, headers });
  let payload = null;
  const ctype = (resp.headers.get("content-type") || "").toLowerCase();
  if (ctype.includes("application/json")) {
    payload = await resp.json().catch(() => null);
  } else {
    const text = await resp.text().catch(() => "");
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { raw: text };
    }
  }

  if (resp.status === 401) {
    const msg =
      payload?.message ||
      payload?.detail?.message ||
      payload?.detail ||
      "缺少或无效的 X-API-Key";
    showAuthError(typeof msg === "string" ? msg : JSON.stringify(msg));
    const err = new Error("UNAUTHORIZED");
    err.status = 401;
    err.payload = payload;
    throw err;
  }

  if (!resp.ok) {
    const msg =
      payload?.message ||
      payload?.detail?.message ||
      payload?.detail ||
      `HTTP ${resp.status}`;
    const err = new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
    err.status = resp.status;
    err.payload = payload;
    throw err;
  }

  clearAuthError();
  return payload;
}

function isPublicHttpsUrl(urlStr) {
  if (!urlStr || typeof urlStr !== "string") {
    return { valid: false, reason: "未配置公网 HTTPS 域名" };
  }
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "https:") {
      return { valid: false, reason: "协议必须为 https://" };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith(".local")
    ) {
      return { valid: false, reason: `禁止内网或回环地址 (${host})` };
    }
    return { valid: true, reason: "满足 AgentArts 公网 HTTPS 接入规范" };
  } catch {
    return { valid: false, reason: "URL 格式不合法" };
  }
}

/* ==========================================================================
   Boot & Service Discovery (/health, /providers, /templates, /assets)
   ========================================================================== */

async function loadHealth() {
  try {
    const resp = await fetch("/health");
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    state.health = data;

    els.healthDot.className = "dot dot-ok";
    els.healthStatusText.textContent = data.auth_required ? "在线 · 鉴权已启" : "在线 · 就绪";

    const defProvider = data.default_provider || "openai_compat";
    const defModel = data.default_model || "gpt-image-2.6";
    els.defaultEngineText.textContent = `${defProvider} / ${defModel}`;

    const serverUrl = data.agentarts_server_url || "";
    const publicBase = data.public_base_url || window.location.origin;
    const mcpBase = (serverUrl || publicBase || window.location.origin).replace(/\/+$/, "");

    els.mcpHttpUrl.textContent = `${mcpBase}/mcp`;
    els.mcpSseUrl.textContent = `${mcpBase}/mcp/sse`;
    els.agentArtsServerUrl.textContent = serverUrl || "(未配置，回退当前站点)";
    els.refImageBaseUrl.textContent = data.ref_image_base_url || "(未配置)";

    const compliance =
      typeof data.agentarts_server_url_valid === "boolean"
        ? {
            valid: data.agentarts_server_url_valid,
            reason: data.agentarts_server_url_reason || (data.agentarts_server_url_valid ? "满足 AgentArts 公网 HTTPS 规范" : "非公网 HTTPS 域名"),
          }
        : isPublicHttpsUrl(serverUrl);

    updateComplianceBadge(compliance.valid, compliance.reason);
    updateRefPreview();
  } catch (err) {
    els.healthDot.className = "dot dot-err";
    els.healthStatusText.textContent = "离线";
    els.mcpHttpUrl.textContent = `${window.location.origin}/mcp`;
    els.mcpSseUrl.textContent = `${window.location.origin}/mcp/sse`;
    showToast(`健康检查失败: ${err.message}`, "err");
  }
}

function updateComplianceBadge(valid, reason) {
  els.httpsComplianceBadge.textContent = valid ? "公网 HTTPS 合规" : "需配置公网 HTTPS";
  els.httpsComplianceBadge.className = `badge ${valid ? "badge-ok" : "badge-warning"}`;
  els.httpsComplianceNote.textContent = reason || "";
}

async function loadProviders() {
  try {
    const data = await apiFetchJson("/api/v1/vision/providers");
    const list = Array.isArray(data) ? data : data.providers || data.items || [];
    state.providers = list;

    const defaultProvider = data.default_provider || state.health?.default_provider || list[0]?.name || "openai_compat";
    const activeProvObj = list.find((p) => p.name === defaultProvider) || list[0];
    if (activeProvObj) {
      els.defaultEngineText.textContent = `${activeProvObj.name} / ${activeProvObj.default_model || "gpt-image-2.6"}`;
    }

    // Render topbar provider readiness lights
    els.providerLights.innerHTML = "";
    for (const p of list) {
      const ready = Boolean(p.configured ?? p.is_configured ?? p.ready);
      const pill = document.createElement("span");
      pill.className = "provider-pill mono";
      pill.title = `${p.name} (${p.default_model || "default"}) - ${ready ? "已就绪" : "未配置密钥"}`;
      pill.innerHTML = `<span class="dot ${ready ? "dot-ok" : "dot-warn"}"></span><span>${escapeHtml(p.name)}</span>`;
      els.providerLights.appendChild(pill);
    }

    // Populate provider <select>
    const prevVal = els.providerSelect.value;
    els.providerSelect.innerHTML = "";
    for (const p of list) {
      const ready = Boolean(p.configured ?? p.is_configured ?? p.ready);
      const opt = document.createElement("option");
      opt.value = p.name;
      opt.textContent = `${p.name}${ready ? "" : " (未配置)"}`;
      els.providerSelect.appendChild(opt);
    }

    const targetProvider = list.some((p) => p.name === prevVal) ? prevVal : defaultProvider;
    if (targetProvider) {
      els.providerSelect.value = targetProvider;
      syncModelInputFromProvider(targetProvider, !els.modelInput.value);
    }
  } catch (err) {
    if (err.status !== 401) {
      els.providerLights.innerHTML = `<span class="provider-pill"><span class="dot dot-warn"></span>加载失败</span>`;
    }
  }
}

function syncModelInputFromProvider(providerName, force = true) {
  const found = state.providers.find((p) => p.name === providerName);
  if (found && found.default_model && (force || !els.modelInput.value.trim())) {
    els.modelInput.value = found.default_model;
  } else if (force) {
    if (providerName === "openai_compat") els.modelInput.value = "gpt-image-2.6";
    else if (providerName === "mock") els.modelInput.value = "mock-v1";
  }
}

async function loadTemplates() {
  try {
    const data = await apiFetchJson("/api/v1/vision/templates");
    const list = Array.isArray(data) ? data : data.templates || data.items || [];
    if (list.length > 0) {
      state.templates = list.map((item) => {
        const key = item.scene_type || item.id || item.key;
        const fallback = FALLBACK_TEMPLATES.find((f) => f.scene_type === key);
        return {
          scene_type: key,
          title: item.name || item.title || item.label || fallback?.title || key,
          description: item.description || item.summary || item.composition_directive || fallback?.description || "",
        };
      });
    }
  } catch {
    // Keep FALLBACK_TEMPLATES
  }
  renderTemplates();
}

function renderTemplates() {
  els.templateGrid.innerHTML = "";
  for (const tpl of state.templates) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `template-card ${tpl.scene_type === state.selectedSceneType ? "active" : ""}`;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(tpl.scene_type === state.selectedSceneType));
    btn.dataset.sceneType = tpl.scene_type;
    btn.innerHTML = `
      <div class="template-card-head">
        <span class="template-card-title">${escapeHtml(tpl.title)}</span>
        <span class="template-card-key mono">${escapeHtml(tpl.scene_type)}</span>
      </div>
      <div class="template-card-desc">${escapeHtml(tpl.description)}</div>
    `;
    btn.addEventListener("click", () => {
      state.selectedSceneType = tpl.scene_type;
      renderTemplates();
    });
    els.templateGrid.appendChild(btn);
  }
}

async function loadGallery() {
  try {
    const data = await apiFetchJson("/api/v1/vision/assets?limit=12");
    const items = Array.isArray(data) ? data : data.items || data.assets || [];
    const total = typeof data.total === "number" ? data.total : items.length;
    els.galleryCountBadge.textContent = `${total} 项`;
    renderGallery(items);
  } catch (err) {
    if (err.status !== 401) {
      els.galleryCountBadge.textContent = "加载失败";
    }
  }
}

function renderGallery(items) {
  if (!items || items.length === 0) {
    els.assetGalleryGrid.innerHTML =
      '<div class="empty-hint">暂无持久化历史资产。生成图片后将自动落盘并显示在此处，点击缩略图可回填检视。</div>';
    return;
  }

  els.assetGalleryGrid.innerHTML = "";
  for (const item of items) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = `gallery-card ${state.currentAsset?.asset_id === item.asset_id ? "active" : ""}`;
    const imgSrc = item.image_url || "";
    const scene = item.scene_type || "--";
    const ratio = item.aspect_ratio || "--";
    const mode = item.prompt_mode === "raw_baseline" ? "baseline" : "skill";
    const latency = item.latency_ms != null ? `${item.latency_ms}ms` : "--";

    card.innerHTML = `
      <img class="gallery-thumb" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(item.asset_id || "asset")}" loading="lazy" />
      <div class="gallery-meta">
        <div class="gallery-line-1">
          <span>${escapeHtml(scene)}</span>
          <span class="mono">${escapeHtml(ratio)}</span>
        </div>
        <div class="gallery-line-2 mono">
          <span>${escapeHtml(mode)}</span>
          <span>${escapeHtml(latency)}</span>
        </div>
      </div>
    `;
    card.addEventListener("click", () => {
      switchView("single");
      renderSingleAsset(item);
      els.singleViewPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      showToast(`已回填资产 ${item.asset_id || ""}`, "ok");
    });
    els.assetGalleryGrid.appendChild(card);
  }
}

/* ==========================================================================
   AgentArts Hub: Live MCP Handshake & OpenAPI 3.0.3 Schema
   ========================================================================== */

async function parseMcpHttpResponse(resp) {
  const ctype = (resp.headers.get("content-type") || "").toLowerCase();
  if (ctype.includes("text/event-stream")) {
    const text = await resp.text();
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        const raw = line.slice(5).trim();
        if (raw) return JSON.parse(raw);
      }
    }
    throw new Error("SSE 响应中未找到有效 data 帧");
  }
  return resp.json();
}

async function probeMcpServer() {
  els.probeMcpBtn.disabled = true;
  els.probeMcpBtn.textContent = "握手中...";
  els.mcpSessionBadge.textContent = "Session: 正在初始化...";

  try {
    const baseHeaders = buildAuthHeaders({
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    });

    // Step 1: initialize
    const initResp = await fetch("/mcp", {
      method: "POST",
      headers: baseHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "commercecanvas-workbench", version: "2.1.0" },
        },
      }),
    });

    if (initResp.status === 401) {
      showAuthError("POST /mcp 需要有效 X-API-Key");
      throw new Error("MCP 鉴权失败 (401)");
    }
    if (!initResp.ok) {
      throw new Error(`initialize 失败: HTTP ${initResp.status}`);
    }

    clearAuthError();
    const sessionId = initResp.headers.get("mcp-session-id") || "stateless";
    await parseMcpHttpResponse(initResp);

    const sessionHeaders = { ...baseHeaders };
    if (sessionId && sessionId !== "stateless") {
      sessionHeaders["Mcp-Session-Id"] = sessionId;
    }

    // Step 2: notifications/initialized (best-effort)
    await fetch("/mcp", {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    }).catch(() => {});

    // Step 3: tools/list
    const listResp = await fetch("/mcp", {
      method: "POST",
      headers: sessionHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      }),
    });

    if (!listResp.ok) {
      throw new Error(`tools/list 失败: HTTP ${listResp.status}`);
    }

    const listData = await parseMcpHttpResponse(listResp);
    const tools = listData?.result?.tools || [];

    els.mcpSessionBadge.textContent = `Session: ${sessionId}`;
    els.mcpToolCountBadge.textContent = `${tools.length} / 5 TOOLS`;
    els.mcpToolCountBadge.className = `badge mono ${tools.length >= 5 ? "badge-ok" : "badge-warning"}`;

    els.mcpToolsList.innerHTML = "";
    if (tools.length === 0) {
      els.mcpToolsList.innerHTML = '<div class="empty-hint">握手成功，但未返回工具列表。</div>';
    } else {
      for (const tool of tools) {
        const row = document.createElement("div");
        row.className = "mcp-tool-item";
        row.innerHTML = `
          <span class="mcp-tool-name mono">${escapeHtml(tool.name)}</span>
          <span class="mcp-tool-desc" title="${escapeHtml(tool.description || "")}">${escapeHtml(tool.description || "标准 MCP 工具")}</span>
        `;
        els.mcpToolsList.appendChild(row);
      }
    }

    showToast(`MCP 握手成功，发现 ${tools.length} 个标准工具`, "ok");
  } catch (err) {
    els.mcpSessionBadge.textContent = "Session: 握手失败";
    els.mcpToolCountBadge.className = "badge mono badge-error";
    showToast(err.message, "err");
  } finally {
    els.probeMcpBtn.disabled = false;
    els.probeMcpBtn.textContent = "在线 MCP 握手与工具探测";
  }
}

async function fetchOpenApiSchema() {
  const schema = await apiFetchJson("/api/v1/vision/agentarts-schema");
  state.cachedOpenApiSchema = schema;
  const serverUrl = schema?.servers?.[0]?.url || "";
  if (serverUrl) {
    els.agentArtsServerUrl.textContent = serverUrl;
    const check = isPublicHttpsUrl(serverUrl);
    updateComplianceBadge(check.valid, check.reason);
  }
  return schema;
}

async function handleOpenApiAction(mode) {
  try {
    const schema = await fetchOpenApiSchema();
    const formatted = JSON.stringify(schema, null, 2);

    if (mode === "preview") {
      const opCount = Object.values(schema.paths || {}).reduce(
        (acc, methods) => acc + Object.keys(methods).filter((k) => !k.startsWith("x-")).length,
        0
      );
      els.openApiModalMeta.textContent = `OpenAPI ${schema.openapi || "3.0.3"} · ${opCount} Operations · server: ${schema.servers?.[0]?.url || "--"}`;
      els.openApiModalCode.textContent = formatted;
      els.openApiModal.classList.remove("hidden");
    } else if (mode === "copy") {
      await copyText(formatted, "已复制 AgentArts OpenAPI 3.0.3 JSON");
    } else if (mode === "download") {
      const blob = new Blob([formatted], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "vision-agentarts-openapi.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("已开始下载 vision-agentarts-openapi.json", "ok");
    }
  } catch (err) {
    if (err.status !== 401) {
      showToast(`获取 OpenAPI Schema 失败: ${err.message}`, "err");
    }
  }
}

/* ==========================================================================
   Preset SKUs, Reference Image Preview & Request Payload Builder
   ========================================================================== */

function renderSkuPresets() {
  els.skuPresetGrid.innerHTML = "";
  PRESET_SKUS.forEach((sku, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sku-preset-btn";
    btn.dataset.skuIndex = String(idx);
    btn.innerHTML = `
      <span class="sku-preset-name">${escapeHtml(sku.label)}</span>
      <span class="sku-preset-meta mono">${escapeHtml(sku.marketTag)}</span>
    `;
    btn.addEventListener("click", () => applyPresetSku(idx));
    els.skuPresetGrid.appendChild(btn);
  });
}

function applyPresetSku(index) {
  const sku = PRESET_SKUS[index];
  if (!sku) return;

  els.productIdInput.value = sku.product_id;
  els.productNameInput.value = sku.product_name;
  els.categoryInput.value = sku.category;
  els.sellingPointsInput.value = sku.selling_points;
  els.targetMarketSelect.value = sku.target_market;
  els.stylePresetSelect.value = sku.style_preset;
  els.userPromptInput.value = sku.user_prompt;
  els.refImageUrlInput.value = sku.reference_image_url;

  state.selectedSceneType = sku.scene_type;
  renderTemplates();
  setAspectRatio(sku.aspect_ratio);
  updateRefPreview();

  for (const btn of els.skuPresetGrid.querySelectorAll(".sku-preset-btn")) {
    btn.classList.toggle("active", btn.dataset.skuIndex === String(index));
  }
}

function setAspectRatio(ratio) {
  state.selectedAspectRatio = ratio;
  for (const btn of els.aspectRatioGroup.querySelectorAll(".ratio-btn")) {
    btn.classList.toggle("active", btn.dataset.ratio === ratio);
  }
  els.resolvedSizeHint.textContent = ASPECT_SIZE_HINTS[ratio] || "1024×1024";
}

function resolveRefPreviewUrl(rawInput) {
  const trimmed = (rawInput || "").trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const base = (state.health?.ref_image_base_url || "").trim().replace(/\/+$/, "");
  if (base) {
    return `${base}/${trimmed.replace(/^\/+/, "")}`;
  }
  return trimmed;
}

function updateRefPreview() {
  const raw = els.refImageUrlInput.value.trim();
  if (!raw) {
    els.refThumbImg.classList.add("hidden");
    els.refThumbImg.removeAttribute("src");
    els.refThumbPlaceholder.classList.remove("hidden");
    els.refThumbPlaceholder.textContent = "无参考图";
    els.refPreviewStatus.textContent = "未填写参考图（将执行文生图）";
    els.refResolvedUrl.textContent = "--";
    return;
  }

  const resolved = resolveRefPreviewUrl(raw);
  els.refResolvedUrl.textContent = resolved;
  els.refPreviewStatus.textContent = "正在加载参考图缩略图...";
  els.refThumbPlaceholder.classList.add("hidden");
  els.refThumbImg.classList.remove("hidden");

  els.refThumbImg.onload = () => {
    els.refPreviewStatus.textContent = "参考图可访问（将启用主体保持图生图）";
  };
  els.refThumbImg.onerror = () => {
    els.refThumbImg.classList.add("hidden");
    els.refThumbPlaceholder.classList.remove("hidden");
    els.refThumbPlaceholder.textContent = "预览失败";
    els.refPreviewStatus.textContent = "浏览器预览失败（仍可提交由服务端拉取或触发降级测试）";
  };
  els.refThumbImg.src = resolved;
}

function buildRequestPayload(includeWaitTimeout = true) {
  const productName = els.productNameInput.value.trim();
  if (!productName) {
    throw new Error("请填写商品名称 (product_name)");
  }

  const payload = {
    product_id: els.productIdInput.value.trim() || "sku-custom-01",
    product_name: productName,
    category: els.categoryInput.value.trim() || "General",
    selling_points: els.sellingPointsInput.value.trim(),
    target_market: els.targetMarketSelect.value,
    style_preset: els.stylePresetSelect.value,
    scene_type: state.selectedSceneType,
    aspect_ratio: state.selectedAspectRatio,
    provider: els.providerSelect.value,
    user_prompt: els.userPromptInput.value.trim(),
    prompt_mode: els.promptModeSelect.value,
    fallback_to_txt2img: els.fallbackCheckbox.checked,
  };

  const model = els.modelInput.value.trim();
  if (model) {
    payload.model = model;
  }

  const refUrl = els.refImageUrlInput.value.trim();
  if (refUrl) {
    payload.reference_image_url = refUrl;
  }

  if (includeWaitTimeout) {
    const wt = Number(els.waitTimeoutInput.value);
    if (!Number.isNaN(wt) && wt >= 0) {
      payload.wait_timeout_seconds = wt;
    }
  }

  return payload;
}

function showFormError(msg) {
  if (!msg) {
    els.formErrorBox.classList.add("hidden");
    els.formErrorBox.textContent = "";
  } else {
    els.formErrorBox.classList.remove("hidden");
    els.formErrorBox.textContent = msg;
  }
}

function setBusy(busy, statusText = "") {
  state.isBusy = busy;
  els.generateBtn.disabled = busy;
  els.compareBtn.disabled = busy;
  if (statusText) {
    els.stageStatusLine.textContent = statusText;
  }
}

/* ==========================================================================
   Single Generation & Async Task Live Polling
   ========================================================================== */

function stopPolling() {
  if (state.pollAbortController) {
    state.pollAbortController.abort();
    state.pollAbortController = null;
  }
  els.pollingBanner.classList.add("hidden");
}

async function pollTaskUntilDone(taskId) {
  stopPolling();
  const controller = new AbortController();
  state.pollAbortController = controller;

  els.pollingBanner.classList.remove("hidden");
  els.pollingTaskId.textContent = taskId;
  els.pollingProgressBar.style.width = "16%";

  const startMs = Date.now();
  let attempt = 0;

  while (!controller.signal.aborted) {
    attempt += 1;
    const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(1);
    els.pollingStats.textContent = `第 ${attempt} 次轮询 · ${elapsedSec}s`;
    const pct = Math.min(92, 16 + attempt * 8);
    els.pollingProgressBar.style.width = `${pct}%`;

    try {
      const taskData = await apiFetchJson(`/api/v1/vision/tasks/${encodeURIComponent(taskId)}`, {
        signal: controller.signal,
      });

      if (taskData.status === "succeeded" || taskData.status === "failed") {
        els.pollingProgressBar.style.width = "100%";
        window.setTimeout(() => els.pollingBanner.classList.add("hidden"), 450);
        state.pollAbortController = null;
        return taskData;
      }
    } catch (err) {
      if (controller.signal.aborted) return null;
      els.pollingBanner.classList.add("hidden");
      state.pollAbortController = null;
      throw err;
    }

    await new Promise((resolve) => {
      const timer = window.setTimeout(resolve, 1200);
      controller.signal.addEventListener(
        "abort",
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    });
  }

  return null;
}

async function handleGenerate() {
  showFormError("");
  let payload;
  try {
    payload = buildRequestPayload(!els.asyncTaskCheckbox.checked);
  } catch (err) {
    showFormError(err.message);
    return;
  }

  switchView("single");
  const isAsyncSubmit = els.asyncTaskCheckbox.checked;
  const endpoint = isAsyncSubmit ? "/api/v1/vision/tasks" : "/api/v1/vision/generate";
  setBusy(true, isAsyncSubmit ? "正在提交异步任务..." : "正在生成视觉资产...");

  try {
    let result = await apiFetchJson(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    renderSingleAsset(result);

    if (result.status === "running" && result.task_id) {
      els.stageStatusLine.textContent = `任务已转入后台异步执行 (${result.task_id})，自动轮询中...`;
      const finalResult = await pollTaskUntilDone(result.task_id);
      if (finalResult) {
        result = finalResult;
        renderSingleAsset(result);
      } else {
        els.stageStatusLine.textContent = "已手动停止轮询";
        return;
      }
    }

    if (result.status === "succeeded") {
      els.stageStatusLine.textContent = `生成完成 · ${result.latency_ms ?? "--"} ms · ${result.asset_id || ""}`;
      showToast("视觉资产生成完成", "ok");
      await loadGallery();
    } else if (result.status === "failed") {
      els.stageStatusLine.textContent = `生成失败 · ${result.error_code || "ERROR"}`;
      showFormError(`生成失败 (${result.error_code || "ERROR"}): ${result.error_message || result.message || "请检查参数或引擎配置"}`);
    }
  } catch (err) {
    if (err.status !== 401) {
      showFormError(`请求异常: ${err.message}`);
      els.stageStatusLine.textContent = "请求失败";
    }
  } finally {
    setBusy(false);
  }
}

function renderSingleAsset(asset) {
  state.currentAsset = asset;

  // Image stage
  if (asset.image_url) {
    els.singleResultImg.src = asset.image_url;
    els.singleResultImg.classList.remove("hidden");
    els.singleEmptyState.classList.add("hidden");
    els.copyImageUrlBtn.disabled = false;
    els.downloadSingleBtn.href = asset.image_url;
    els.downloadSingleBtn.download = `${asset.asset_id || "commerce-asset"}.png`;
    els.downloadSingleBtn.classList.remove("disabled");
  } else {
    els.singleResultImg.classList.add("hidden");
    els.singleEmptyState.classList.remove("hidden");
    els.copyImageUrlBtn.disabled = true;
    els.downloadSingleBtn.classList.add("disabled");
  }

  // Status badge
  const status = asset.status || "unknown";
  els.metaStatusBadge.textContent = status.toUpperCase();
  els.metaStatusBadge.className = `badge ${
    status === "succeeded"
      ? "badge-ok"
      : status === "running"
      ? "badge-accent"
      : status === "failed"
      ? "badge-error"
      : "badge-neutral"
  }`;

  // Reference image usage badge
  if (asset.used_reference_image) {
    els.metaRefBadge.textContent = "参考图主体保持";
    els.metaRefBadge.className = "badge badge-ok";
  } else {
    els.metaRefBadge.textContent = "纯文生图";
    els.metaRefBadge.className = "badge badge-neutral";
  }

  // Fallback warning badge
  if (asset.error_code === "REF_IMAGE_FALLBACK") {
    els.metaFallbackBadge.classList.remove("hidden");
    els.metaFallbackBadge.textContent = "REF_IMAGE_FALLBACK (已自动降级)";
  } else {
    els.metaFallbackBadge.classList.add("hidden");
  }

  // Dimensions, latency, engine
  els.metaSizeBadge.textContent = `${asset.size || "--"} (${asset.aspect_ratio || "--"})`;
  els.metaLatencyBadge.textContent = asset.latency_ms != null ? `${asset.latency_ms} ms` : "-- ms";
  els.metaEngineBadge.textContent = `${asset.provider || "--"} / ${asset.model || "--"}`;

  // Prompt & Member C Canvas JSON
  els.inspectorPromptView.textContent = asset.final_prompt || "(暂无 final_prompt)";
  els.inspectorJsonView.textContent = JSON.stringify(asset, null, 2);
}

/* ==========================================================================
   Tri-Pane Comparison Benchmark (/api/v1/vision/compare)
   ========================================================================== */

async function handleCompare() {
  showFormError("");
  let payload;
  try {
    payload = buildRequestPayload(false);
  } catch (err) {
    showFormError(err.message);
    return;
  }

  switchView("compare");
  setBusy(true, "正在执行三联对比评测 (Baseline vs Skill)...");

  try {
    const data = await apiFetchJson("/api/v1/vision/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    state.currentCompare = data;
    renderCompareResult(data);
    els.stageStatusLine.textContent = "三联对比评测完成";
    showToast("三联对比评测完成", "ok");
    await loadGallery();
  } catch (err) {
    if (err.status !== 401) {
      showFormError(`对比评测异常: ${err.message}`);
      els.stageStatusLine.textContent = "对比评测失败";
    }
  } finally {
    setBusy(false);
  }
}

function renderComparePane(asset, imgEl, emptyEl, latencyEl, refBadgeEl, dlEl, promptEl, defaultFilename) {
  if (!asset) return;
  if (asset.image_url) {
    imgEl.src = asset.image_url;
    imgEl.classList.remove("hidden");
    emptyEl.classList.add("hidden");
    dlEl.href = asset.image_url;
    dlEl.download = `${asset.asset_id || defaultFilename}.png`;
    dlEl.classList.remove("disabled");
  } else {
    imgEl.classList.add("hidden");
    emptyEl.classList.remove("hidden");
    emptyEl.textContent = asset.error_message || "未生成图像";
    dlEl.classList.add("disabled");
  }

  latencyEl.textContent = asset.latency_ms != null ? `${asset.latency_ms} ms` : "-- ms";
  if (asset.error_code === "REF_IMAGE_FALLBACK") {
    refBadgeEl.textContent = "REF_IMAGE_FALLBACK";
    refBadgeEl.className = "badge badge-warning";
  } else if (asset.used_reference_image) {
    refBadgeEl.textContent = "参考图保持";
    refBadgeEl.className = "badge badge-ok";
  } else {
    refBadgeEl.textContent = "纯文生图";
    refBadgeEl.className = "badge badge-neutral";
  }
  promptEl.textContent = asset.final_prompt || "--";
}

function renderCompareResult(data) {
  // Pane 1: Reference image
  const refUrl = data.reference_image_resolved_url || resolveRefPreviewUrl(els.refImageUrlInput.value);
  els.cmpRefUrl.textContent = refUrl || "无参考图（纯文生图对照）";
  if (refUrl) {
    els.cmpRefImg.src = refUrl;
    els.cmpRefImg.classList.remove("hidden");
    els.cmpRefEmpty.classList.add("hidden");
  } else {
    els.cmpRefImg.classList.add("hidden");
    els.cmpRefEmpty.classList.remove("hidden");
    els.cmpRefEmpty.textContent = "未提供参考图";
  }

  // Pane 2 & 3
  renderComparePane(
    data.raw_baseline,
    els.cmpRawImg,
    els.cmpRawEmpty,
    els.cmpRawLatency,
    els.cmpRawRefBadge,
    els.cmpRawDownload,
    els.cmpRawPrompt,
    "raw-baseline"
  );
  renderComparePane(
    data.structured,
    els.cmpSkillImg,
    els.cmpSkillEmpty,
    els.cmpSkillLatency,
    els.cmpSkillRefBadge,
    els.cmpSkillDownload,
    els.cmpSkillPrompt,
    "commercecanvas-skill"
  );

  // Prompt Diff Summary
  const diff = data.prompt_diff_summary || {};
  const entries = Object.entries(diff);
  els.cmpDiffMeta.textContent = `${entries.length} 项结构化对比指标`;
  els.cmpDiffGrid.innerHTML = "";

  if (entries.length === 0) {
    els.cmpDiffGrid.innerHTML = '<div class="empty-hint">服务端未返回 prompt_diff_summary 字段。</div>';
    return;
  }

  for (const [key, val] of entries) {
    const item = document.createElement("div");
    item.className = "diff-item";
    const formattedVal = Array.isArray(val)
      ? val.join(" · ")
      : typeof val === "object" && val !== null
      ? JSON.stringify(val)
      : String(val);
    item.innerHTML = `
      <span class="diff-key">${escapeHtml(key)}</span>
      <span class="diff-val">${escapeHtml(formattedVal)}</span>
    `;
    els.cmpDiffGrid.appendChild(item);
  }
}

/* ==========================================================================
   View & Inspector Switching
   ========================================================================== */

function switchView(view) {
  state.activeView = view;
  const isSingle = view === "single";
  els.tabSingle.classList.toggle("active", isSingle);
  els.tabSingle.setAttribute("aria-selected", String(isSingle));
  els.tabCompare.classList.toggle("active", !isSingle);
  els.tabCompare.setAttribute("aria-selected", String(!isSingle));
  els.singleViewPanel.classList.toggle("hidden", !isSingle);
  els.compareViewPanel.classList.toggle("hidden", isSingle);
}

function switchInspectorTab(tab) {
  state.activeInspectorTab = tab;
  const isPrompt = tab === "prompt";
  els.inspTabPrompt.classList.toggle("active", isPrompt);
  els.inspTabPrompt.setAttribute("aria-selected", String(isPrompt));
  els.inspTabJson.classList.toggle("active", !isPrompt);
  els.inspTabJson.setAttribute("aria-selected", String(!isPrompt));
  els.inspectorPromptView.classList.toggle("hidden", !isPrompt);
  els.inspectorJsonView.classList.toggle("hidden", isPrompt);
}

/* ==========================================================================
   Event Wiring & Initialization
   ========================================================================== */

function bindEvents() {
  // Auth key management
  els.toggleApiKeyVisBtn.addEventListener("click", () => {
    const isPass = els.apiKeyInput.type === "password";
    els.apiKeyInput.type = isPass ? "text" : "password";
    els.apiKeyVisLabel.textContent = isPass ? "隐" : "显";
  });

  const applyKey = async () => {
    state.apiKey = els.apiKeyInput.value.trim();
    if (state.apiKey) {
      sessionStorage.setItem(API_KEY_STORAGE_KEY, state.apiKey);
    } else {
      sessionStorage.removeItem(API_KEY_STORAGE_KEY);
    }
    clearAuthError();
    showToast(state.apiKey ? "X-API-Key 已存入会话并应用" : "已清除 X-API-Key", "ok");
    await refreshAll();
  };

  els.applyApiKeyBtn.addEventListener("click", applyKey);
  els.apiKeyInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") applyKey();
  });

  els.dismissAuthAlertBtn.addEventListener("click", () => {
    els.authAlertBanner.classList.add("hidden");
  });

  // Hub toggle & copy buttons
  els.toggleHubBtn.addEventListener("click", () => {
    const collapsed = els.agentArtsHub.classList.toggle("hidden");
    els.toggleHubBtn.setAttribute("aria-expanded", String(!collapsed));
  });

  els.refreshServiceBtn.addEventListener("click", refreshAll);

  document.querySelectorAll("[data-copy-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetEl = $(btn.dataset.copyTarget);
      if (targetEl) copyText(targetEl.textContent.trim(), "已复制接入端点 URL");
    });
  });

  els.probeMcpBtn.addEventListener("click", probeMcpServer);
  els.previewOpenApiBtn.addEventListener("click", () => handleOpenApiAction("preview"));
  els.copyOpenApiBtn.addEventListener("click", () => handleOpenApiAction("copy"));
  els.downloadOpenApiBtn.addEventListener("click", () => handleOpenApiAction("download"));

  // OpenAPI modal
  els.closeModalBtn.addEventListener("click", () => els.openApiModal.classList.add("hidden"));
  els.openApiModal.addEventListener("click", (e) => {
    if (e.target === els.openApiModal) els.openApiModal.classList.add("hidden");
  });
  els.modalCopySchemaBtn.addEventListener("click", () => {
    if (state.cachedOpenApiSchema) {
      copyText(JSON.stringify(state.cachedOpenApiSchema, null, 2), "已复制 OpenAPI JSON");
    }
  });
  els.modalDownloadSchemaBtn.addEventListener("click", () => handleOpenApiAction("download"));

  // Aspect ratios & provider change
  els.aspectRatioGroup.querySelectorAll(".ratio-btn").forEach((btn) => {
    btn.addEventListener("click", () => setAspectRatio(btn.dataset.ratio));
  });

  els.providerSelect.addEventListener("change", () => {
    syncModelInputFromProvider(els.providerSelect.value, true);
  });

  // Reference image live preview (debounced)
  let refTimer = null;
  els.refImageUrlInput.addEventListener("input", () => {
    window.clearTimeout(refTimer);
    refTimer = window.setTimeout(updateRefPreview, 260);
  });

  // Main actions
  els.generateBtn.addEventListener("click", handleGenerate);
  els.compareBtn.addEventListener("click", handleCompare);
  els.cancelPollBtn.addEventListener("click", () => {
    stopPolling();
    setBusy(false, "已停止异步轮询");
  });

  // View & inspector tabs
  els.tabSingle.addEventListener("click", () => switchView("single"));
  els.tabCompare.addEventListener("click", () => switchView("compare"));
  els.inspTabPrompt.addEventListener("click", () => switchInspectorTab("prompt"));
  els.inspTabJson.addEventListener("click", () => switchInspectorTab("json"));

  els.copyImageUrlBtn.addEventListener("click", () => {
    if (state.currentAsset?.image_url) {
      copyText(state.currentAsset.image_url, "已复制图片链接");
    }
  });

  els.copyInspectorBtn.addEventListener("click", () => {
    const content =
      state.activeInspectorTab === "prompt"
        ? els.inspectorPromptView.textContent
        : els.inspectorJsonView.textContent;
    copyText(content, "已复制检视内容");
  });

  els.refreshGalleryBtn.addEventListener("click", loadGallery);
}

async function refreshAll() {
  await loadHealth();
  await Promise.all([loadProviders(), loadTemplates(), loadGallery()]);
}

async function init() {
  cacheDom();

  // Restore API key from sessionStorage
  const savedKey = sessionStorage.getItem(API_KEY_STORAGE_KEY) || "";
  state.apiKey = savedKey;
  els.apiKeyInput.value = savedKey;

  renderSkuPresets();
  renderTemplates();
  applyPresetSku(0);
  bindEvents();

  await refreshAll();
}

document.addEventListener("DOMContentLoaded", init);
