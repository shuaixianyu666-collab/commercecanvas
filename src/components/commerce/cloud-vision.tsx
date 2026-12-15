"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  Download,
  ExternalLink,
  FileCode2,
  Maximize2,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { z } from "zod";
import { StudioModal } from "./studio-modal";
import {
  ASPECT_RATIOS,
  SCENE_TYPES,
  resolveSampleReferenceImage,
  visionGenerateRequestSchema,
  visionStreamMessageSchema,
} from "./vision-contract";
import type {
  AspectRatio,
  GeneratedAssetMeta,
  SceneType,
  VisionAsset,
  VisionGenerateRequestInput,
} from "./vision-contract";

export interface VisionGenerationOrigin {
  productId?: string;
  sourceCardId?: string;
}

interface CloudVisionProps {
  category?: string;
  onSceneChange: (scene: SceneType) => void;
  productId?: string;
  productName?: string;
  scene: SceneType;
  sellingPoints?: string[];
  sourceCardId?: string;
  isDemoProduct: boolean;
  brief: string;
  onAssetGenerated: (asset: VisionAsset, origin: VisionGenerationOrigin) => void;
  selectedAsset?: GeneratedAssetMeta;
  onLocateSource: (productId: string, sourceBlockId?: string) => void;
  onPrepareTask: () => void;
  canPrepareTask: boolean;
  visibleTask: string;
}

interface Generation {
  busy: boolean;
  status: string;
  trace?: string;
  asset?: VisionAsset;
  error?: string;
}

const resultStart = "<commerce-vision-result>";
const resultBlocks = /<commerce-vision-result>[\s\S]*?(?:<\/commerce-vision-result>|$)/gu;
const cleanTrace = (raw: string) => {
  const text = raw.replaceAll(resultBlocks, "");
  // A delta can end partway through the opening tag, even before the first JSON byte.
  const tail = text.lastIndexOf("<");
  return tail !== -1 && resultStart.startsWith(text.slice(tail)) ? text.slice(0, tail) : text;
};

const errorResponse = z.object({ error: z.string() });
// Only render local descriptions: provider errors may include request data or credentials.
const failureReasons = [
  [/参考图|REF_IMAGE|REFERENCE_IMAGE/iu, "参考图不可用，请关闭参考图或允许降级为文生图后重试。"],
  [/超时|TIMEOUT|TIMED_OUT/iu, "云端生图超时，请稍后重试。"],
  [/审核|敏感|SAFETY|CONTENT_FILTER/iu, "内容未通过审核，请调整创作要求。"],
  [/配额|限流|QUOTA|RATE_LIMIT/iu, "云端生图额度不足或请求过多，请稍后重试。"],
  [/校验失败|结果不完整/u, "生成结果不完整或未通过校验，未写入画布。"],
  [/开发模式|来源不允许/u, "请在本地开发工作台中使用生图功能。"],
  [/环境变量|配置错误/u, "智果服务配置不完整，请检查服务端配置。"],
  [/参数无效/u, "请检查所选商品和营销图创作要求。"],
] satisfies [RegExp, string][];

const failureReason = (message?: string, code?: string) => {
  for (const detail of [message, code]) {
    const match = detail && failureReasons.find(([pattern]) => pattern.test(detail));
    if (match) {
      return match[1];
    }
  }
  return "智果未能完成生图，请稍后重试。";
};

const readMessages = async function* readMessages(
  body: ReadableStream<Uint8Array>,
  isCurrent: () => boolean,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (isCurrent()) {
      const { done, value } = await reader.read();
      if (!isCurrent()) {
        return;
      }
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        if (!isCurrent()) {
          return;
        }
        if (line.trim()) {
          yield visionStreamMessageSchema.parse(JSON.parse(line));
        }
      }
      if (done) {
        return;
      }
    }
  } finally {
    await reader.cancel().catch(() => null);
    reader.releaseLock();
  }
};

interface GenerationRun {
  signal: AbortSignal;
  isCurrent: () => boolean;
  publish: (patch: Partial<Generation>) => void;
  onAssetGenerated: (asset: VisionAsset) => void;
}

const consume = async (
  body: ReadableStream<Uint8Array>,
  productId: string,
  { isCurrent, publish, onAssetGenerated }: GenerationRun,
) => {
  const fail = (error: string) => publish({ busy: false, error, status: "" });
  let trace = "";
  let pendingAsset: VisionAsset | undefined;
  for await (const message of readMessages(body, isCurrent)) {
    if (!isCurrent()) {
      return;
    }
    switch (message.event_type) {
      case "status": {
        publish({ status: message.message || message.stage || "智果生图中…" });
        break;
      }
      case "text": {
        trace += message.content ?? "";
        publish({ trace: cleanTrace(trace) });
        break;
      }
      case "asset": {
        const { asset: received } = message;
        if (pendingAsset || received?.source_product_id !== productId) {
          fail("生成结果与本次请求不符，请重试。");
          return;
        }
        pendingAsset = received;
        publish({ status: "已收到生成结果，正在等待完成确认…" });
        break;
      }
      case "done": {
        if (!pendingAsset) {
          fail("智果未返回营销图，请重试。");
          return;
        }
        if (!isCurrent()) {
          return;
        }
        if (pendingAsset.status === "failed") {
          publish({
            asset: pendingAsset,
            busy: false,
            error: failureReason(pendingAsset.error_message, pendingAsset.error_code),
            status: "",
          });
          return;
        }
        publish({ asset: pendingAsset, busy: false, status: "营销图已加入画布。" });
        if (isCurrent()) {
          onAssetGenerated(pendingAsset);
        }
        return;
      }
      case "error": {
        fail(failureReason(message.error));
        return;
      }
      default: {
        break;
      }
    }
  }
  fail("连接提前结束，未收到完成确认。");
};

const generate = async (input: VisionGenerateRequestInput, run: GenerationRun) => {
  const { signal, isCurrent, publish } = run;
  const fail = (error: string) => publish({ busy: false, error, status: "" });
  try {
    const request = visionGenerateRequestSchema.parse(input);
    const response = await fetch("/api/commerce/generate", {
      body: JSON.stringify(request),
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal,
    });
    if (!isCurrent()) {
      return;
    }
    if (!response.ok) {
      const result = errorResponse.safeParse(await response.json().catch(() => null));
      fail(failureReason(result.data?.error));
      return;
    }
    if (!response.body) {
      fail("未收到生图响应，请重试。");
      return;
    }
    await consume(response.body, request.product_id, run);
  } catch {
    fail("连接中断或生图响应格式异常，请重试。");
  }
};

const IDLE_GENERATION: Generation = { busy: false, status: "" };

const useVisionGenerations = (onAssetGenerated: CloudVisionProps["onAssetGenerated"]) => {
  const [sessions, setSessions] = useState<Record<string, Generation>>({});
  const onAssetGeneratedRef = useRef(onAssetGenerated);
  useLayoutEffect(() => {
    onAssetGeneratedRef.current = onAssetGenerated;
  }, [onAssetGenerated]);

  const requestSeqRef = useRef(0);
  const activeMapRef = useRef<Map<string, { controller: AbortController; requestId: number }>>(
    new Map(),
  );

  const abortKey = useCallback((key: string) => {
    const entry = activeMapRef.current.get(key);
    if (entry) {
      entry.controller.abort();
      activeMapRef.current.delete(key);
    }
  }, []);

  useEffect(() => {
    const activeMap = activeMapRef.current;
    return () => {
      for (const entry of activeMap.values()) {
        entry.controller.abort();
      }
      activeMap.clear();
    };
  }, []);

  const start = useCallback(
    (key: string, origin: VisionGenerationOrigin, input: VisionGenerateRequestInput) => {
      abortKey(key);
      requestSeqRef.current += 1;
      const requestId = requestSeqRef.current;
      const controller = new AbortController();
      activeMapRef.current.set(key, { controller, requestId });
      const isCurrent = () =>
        activeMapRef.current.get(key)?.requestId === requestId && !controller.signal.aborted;
      let next: Generation = { busy: true, status: "正在连接智果…" };
      const publish = (patch: Partial<Generation>) => {
        if (isCurrent()) {
          next = { ...next, ...patch };
          setSessions((previous) => ({ ...previous, [key]: next }));
        }
      };
      publish({});
      const runTask = async () => {
        await generate(input, {
          isCurrent,
          onAssetGenerated: (asset) => {
            onAssetGeneratedRef.current(asset, origin);
          },
          publish,
          signal: controller.signal,
        });
        if (activeMapRef.current.get(key)?.requestId === requestId) {
          activeMapRef.current.delete(key);
        }
      };
      void runTask();
    },
    [abortKey],
  );

  const stop = useCallback(
    (key: string) => {
      abortKey(key);
      setSessions((previous) => ({
        ...previous,
        [key]: { ...(previous[key] ?? IDLE_GENERATION), busy: false, status: "已停止等待。" },
      }));
    },
    [abortKey],
  );

  return { sessions, start, stop };
};

const VisionLightbox = ({
  asset,
  fallback,
  onClose,
  productName,
  scene,
}: {
  asset: VisionAsset | GeneratedAssetMeta;
  fallback: boolean;
  onClose: () => void;
  productName?: string;
  scene?: string;
}) => {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <dialog open className="cc-scrim cc-lightbox-scrim" aria-label="高清营销图预览">
      <button
        type="button"
        className="cc-scrim-backdrop"
        aria-label="关闭大图预览"
        onClick={onClose}
      />
      <div className="cc-lightbox-card">
        <div className="cc-lightbox-head">
          <div>
            <strong>
              {productName || asset.source_product_id} · {scene}
            </strong>
            <div className="cc-vision-tags">
              <span>{asset.aspect_ratio}</span>
              <span>{asset.asset_id}</span>
              {fallback ? (
                <span className="cc-fallback">降级文生图</span>
              ) : (
                <span>{asset.used_reference_image ? "命中参考图" : "纯文生图"}</span>
              )}
            </div>
          </div>
          <button
            type="button"
            className="cc-island-close"
            onClick={onClose}
            aria-label="关闭大图预览"
          >
            <X size={16} />
          </button>
        </div>
        <div className="cc-lightbox-stage">
          {/* oxlint-disable-next-line nextjs/no-img-element -- Generated PNGs use the runtime's configurable asset origin. */}
          <img src={asset.image_url} alt={`${productName || asset.source_product_id}的${scene}`} />
        </div>
        <details>
          <summary>查看完整生图提示词</summary>
          <pre>{asset.final_prompt}</pre>
        </details>
        <div className="cc-lightbox-actions">
          <a
            className="cc-lightbox-link"
            href={asset.image_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink size={14} />
            打开 PNG 原图
          </a>
          <a
            className="cc-lightbox-link is-primary"
            href={asset.image_url}
            download={`${asset.asset_id}.png`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Download size={14} />
            下载高清 PNG
          </a>
        </div>
      </div>
    </dialog>
  );
};

const fallbackCode = /FALLBACK|REF(?:ERENCE)?_IMAGE/iu;
const VisionResult = ({
  asset,
  productName,
  sourceCardId,
  onLocateSource,
}: {
  asset: VisionAsset | GeneratedAssetMeta;
  productName?: string;
  sourceCardId?: string;
  onLocateSource?: CloudVisionProps["onLocateSource"];
}) => {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const scene = SCENE_TYPES.find(({ id }) => id === asset.scene_type)?.label;
  const fallback =
    asset.error_code === "REF_IMAGE_FALLBACK" ||
    (!asset.used_reference_image && fallbackCode.test(asset.error_code ?? ""));
  return (
    <article className="cc-selection cc-vision-result" aria-label="营销图信息">
      <strong>
        {productName || asset.source_product_id} · {scene}
      </strong>
      <button
        type="button"
        className="cc-vision-thumb-btn"
        onClick={() => setLightboxOpen(true)}
        aria-label="点击查看大图"
      >
        {/* oxlint-disable-next-line nextjs/no-img-element -- Generated PNGs use the runtime's configurable asset origin. */}
        <img src={asset.image_url} alt={`${productName || asset.source_product_id}的${scene}`} />
        <span className="cc-vision-thumb-badge">
          <Maximize2 size={12} />
          大图检视
        </span>
      </button>
      <div className="cc-vision-tags">
        <span>{scene}</span>
        <span>{asset.aspect_ratio}</span>
        {fallback ? (
          <span className="cc-fallback">降级文生图</span>
        ) : (
          <span>{asset.used_reference_image ? "命中参考图" : "纯文生图"}</span>
        )}
      </div>
      {fallback && <div className="cc-fallback">参考图未生效，已自动降级为文生图。</div>}
      <div>关联商品 ID：{asset.source_product_id}</div>
      <div>资产 ID：{asset.asset_id}</div>
      {onLocateSource && (
        <button
          type="button"
          className="cc-ghost-btn cc-wide"
          onClick={() => onLocateSource(asset.source_product_id, sourceCardId)}
        >
          一键定位回源卡片
        </button>
      )}
      <div className="cc-utility-pills">
        <button type="button" className="cc-ghost-btn" onClick={() => setLightboxOpen(true)}>
          <Maximize2 size={12} />
          大图与提示词
        </button>
        <a
          className="cc-ghost-link-pill"
          href={asset.image_url}
          download={`${asset.asset_id}.png`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Download size={12} />
          下载 PNG
        </a>
      </div>
      {lightboxOpen && (
        <VisionLightbox
          asset={asset}
          fallback={fallback}
          onClose={() => setLightboxOpen(false)}
          productName={productName}
          scene={scene}
        />
      )}
    </article>
  );
};

const VisionSettingsModal = ({
  busy,
  fallback,
  hasSample,
  isDemoProduct,
  onClose,
  onFallbackChange,
  onUseSampleChange,
  open,
  useSample,
  validProduct,
}: {
  busy: boolean;
  fallback: boolean;
  hasSample: boolean;
  isDemoProduct: boolean;
  onClose: () => void;
  onFallbackChange: (value: boolean) => void;
  onUseSampleChange: (value: boolean) => void;
  open: boolean;
  useSample: boolean;
  validProduct: boolean;
}) => (
  <StudioModal
    open={open}
    onClose={onClose}
    title="生图参考与高级设置"
    subtitle="配置预置商品参考图匹配策略及降级回退行为"
    icon={<SlidersHorizontal size={18} />}
    maxWidth={520}
    footer={
      <button type="button" className="cc-primary" onClick={onClose}>
        完成设置
      </button>
    }
  >
    {validProduct &&
      (hasSample ? (
        <>
          <div className="cc-vision-status">
            {useSample
              ? "已命中预置商品参考图，将优先保持商品外观一致。"
              : "已命中预置商品参考图，本次已关闭，将使用纯文生图。"}
          </div>
          <label className="cc-toggle">
            <input
              type="checkbox"
              checked={useSample}
              disabled={busy}
              onChange={(event) => onUseSampleChange(event.target.checked)}
            />
            使用预置商品参考图（推荐）
          </label>
        </>
      ) : (
        <p className="cc-demo-note">当前商品无预置参考图，将直接使用文生图模式。</p>
      ))}
    <label className="cc-toggle">
      <input
        type="checkbox"
        checked={fallback}
        disabled={busy}
        onChange={(event) => onFallbackChange(event.target.checked)}
      />
      参考图不可用或图生图失败时，自动降级为文生图
    </label>
    {isDemoProduct && (
      <p className="cc-demo-note">当前为本地演示商品样例，点击生成仍将实际调用云端智果生图服务。</p>
    )}
  </StudioModal>
);

const VisionFormActions = ({
  busy,
  canPrepareTask,
  hasTrace,
  onOpenDraft,
  onOpenSettings,
  onOpenTrace,
  onStop,
  onSubmit,
  validBrief,
  validProduct,
}: {
  busy: boolean;
  canPrepareTask: boolean;
  hasTrace: boolean;
  onOpenDraft: () => void;
  onOpenSettings: () => void;
  onOpenTrace: () => void;
  onStop: () => void;
  onSubmit: () => void;
  validBrief: boolean;
  validProduct: boolean;
}) => (
  <>
    <button
      className={busy ? "cc-primary cc-wide is-busy" : "cc-primary cc-wide"}
      disabled={busy || !validProduct || !validBrief}
      onClick={onSubmit}
      type="button"
    >
      <Sparkles size={16} />
      {busy ? "智果生图中…" : "调用智果生成营销图"}
    </button>
    <div className="cc-utility-pills cc-utility-pills-3">
      <button
        type="button"
        className={busy || hasTrace ? "cc-ghost-btn is-lit" : "cc-ghost-btn"}
        onClick={onOpenTrace}
      >
        {busy ? <span className="cc-pulse-dot" aria-hidden="true" /> : <Activity size={12} />}
        {busy ? "实时思考" : "思考轨迹"}
      </button>
      <button type="button" className="cc-ghost-btn" onClick={onOpenSettings}>
        <SlidersHorizontal size={12} />
        生图设置
      </button>
      {busy ? (
        <button type="button" className="cc-ghost-btn" onClick={onStop}>
          <Square size={11} />
          停止生图
        </button>
      ) : (
        <button
          type="button"
          className="cc-ghost-btn"
          disabled={!canPrepareTask}
          onClick={onOpenDraft}
        >
          <FileCode2 size={12} />
          任务草稿
        </button>
      )}
    </div>
  </>
);

const VisionForm = ({
  category,
  onSceneChange,
  productId = "",
  productName = "",
  scene,
  sellingPoints,
  sourceCardId,
  isDemoProduct,
  brief,
  canPrepareTask,
  busy,
  hasTrace,
  onOpenDraft,
  onOpenTrace,
  onStop,
  start,
}: CloudVisionProps & {
  busy: boolean;
  hasTrace: boolean;
  onOpenDraft: () => void;
  onOpenTrace: () => void;
  onStop: () => void;
  start: (input: VisionGenerateRequestInput) => void;
}) => {
  const [ratio, setRatio] = useState<AspectRatio>("1:1");
  const [useSample, setUseSample] = useState(true);
  const [fallback, setFallback] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const hasSample = Boolean(resolveSampleReferenceImage(productId));
  const validProduct = Boolean(productId.trim() && productName.trim() && sourceCardId);
  const validBrief = Boolean(brief.trim()) && brief.length <= 5000;
  const submit = () => {
    if (busy || !validBrief || !validProduct) {
      return;
    }
    const points = sellingPoints?.map((point) => point.trim()).filter(Boolean);
    start({
      aspect_ratio: ratio,
      brief,
      category: category?.trim() || undefined,
      fallback_to_txt2img: fallback,
      product_id: productId,
      product_name: productName,
      scene_type: scene,
      selling_points: points?.length ? points : undefined,
      use_sample_reference: hasSample && useSample,
    });
  };
  return (
    <>
      <fieldset className="cc-field" disabled={busy}>
        <legend>生图场景</legend>
        <div className="cc-scenes">
          {SCENE_TYPES.map(({ id, label, description }) => (
            <button
              key={id}
              type="button"
              aria-pressed={scene === id}
              title={description}
              onClick={() => onSceneChange(id)}
            >
              <strong>{label}</strong>
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="cc-field" disabled={busy}>
        <legend>画幅比例</legend>
        <div className="cc-ratios">
          {ASPECT_RATIOS.map(({ id, label, ratioHeight, ratioWidth }) => (
            <button key={id} type="button" aria-pressed={ratio === id} onClick={() => setRatio(id)}>
              <span
                aria-hidden="true"
                style={{
                  aspectRatio: `${ratioWidth} / ${ratioHeight}`,
                  [ratioWidth >= ratioHeight ? "width" : "height"]: 15,
                }}
              />
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      {!validProduct && <p className="cc-demo-note">请先选择一张有效的商品卡片。</p>}
      {!validBrief && <p className="cc-demo-note">请填写 1 至 5000 字的营销图创作要求。</p>}
      <VisionFormActions
        busy={busy}
        canPrepareTask={canPrepareTask}
        hasTrace={hasTrace}
        onOpenDraft={onOpenDraft}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenTrace={onOpenTrace}
        onStop={onStop}
        onSubmit={submit}
        validBrief={validBrief}
        validProduct={validProduct}
      />
      <VisionSettingsModal
        busy={busy}
        fallback={fallback}
        hasSample={hasSample}
        isDemoProduct={isDemoProduct}
        onClose={() => setSettingsOpen(false)}
        onFallbackChange={setFallback}
        onUseSampleChange={setUseSample}
        open={settingsOpen}
        useSample={useSample}
        validProduct={validProduct}
      />
    </>
  );
};

const VisionTraceModal = ({
  busy,
  onClose,
  onStop,
  open,
  status,
  trace,
}: {
  busy: boolean;
  onClose: () => void;
  onStop: () => void;
  open: boolean;
  status: string;
  trace?: string;
}) => (
  <StudioModal
    open={open}
    onClose={onClose}
    title="AgentArts 思考与执行轨迹"
    subtitle="实时查看智果视觉代理的推理过程、MCP 工具调用与状态流"
    icon={<Activity size={18} />}
    badge={
      busy ? (
        <span className="cc-projects-owner-pill">
          <span className="cc-pulse-dot" aria-hidden="true" />
          流式运行中
        </span>
      ) : undefined
    }
    footer={
      <>
        {busy && (
          <button type="button" className="cc-ghost-btn" onClick={onStop}>
            <Square size={12} />
            停止等待
          </button>
        )}
        <button type="button" className="cc-primary" onClick={onClose}>
          关闭窗口
        </button>
      </>
    }
  >
    {status && (
      <output className={busy ? "cc-busy-surface is-streaming" : "cc-vision-status"}>
        {status}
      </output>
    )}
    {trace?.trim() ? (
      <pre className="cc-trace-pre">{trace}</pre>
    ) : (
      <p className="cc-empty-result">
        暂无思考轨迹。点击右侧「调用智果生成营销图」后，AgentArts
        的实时思考步骤与执行日志将自动呈现在此窗口中。
      </p>
    )}
  </StudioModal>
);

const VisionDraftModal = ({
  brief,
  onClose,
  open,
  productName,
  visibleTask,
}: {
  brief: string;
  onClose: () => void;
  open: boolean;
  productName?: string;
  visibleTask: string;
}) => (
  <StudioModal
    open={open}
    onClose={onClose}
    title="营销图任务草稿 JSON"
    subtitle="尚未提交云端生图，可用于联调检查或导出交接"
    icon={<FileCode2 size={18} />}
    footer={
      <>
        <a
          className="cc-lightbox-link is-primary"
          href={`data:application/json;charset=utf-8,${encodeURIComponent(visibleTask)}`}
          download="commerce-marketing-task.json"
        >
          <Download size={13} />
          导出任务 JSON
        </a>
        <button type="button" className="cc-ghost-btn" onClick={onClose}>
          关闭窗口
        </button>
      </>
    }
  >
    <div className="cc-selection">
      <strong>{productName || "当前选中商品"}</strong>
      <p>{brief}</p>
    </div>
    <pre className="cc-trace-pre">{visibleTask}</pre>
  </StudioModal>
);

export const CloudVision = (props: CloudVisionProps) => {
  const {
    brief,
    onAssetGenerated,
    onLocateSource,
    onPrepareTask,
    productId,
    productName,
    selectedAsset,
    sourceCardId,
    visibleTask,
  } = props;
  const [traceOpen, setTraceOpen] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const sessionKey = JSON.stringify([productId, sourceCardId]);
  const { sessions, start, stop } = useVisionGenerations(onAssetGenerated);
  const progress = sessions[sessionKey] ?? IDLE_GENERATION;
  const { busy, status, error, trace, asset } = progress;
  const backgroundBusyCount = Object.entries(sessions).filter(
    ([key, item]) => key !== sessionKey && item.busy,
  ).length;
  const result = selectedAsset ?? (asset?.status === "succeeded" ? asset : undefined);
  const startForCurrent = (input: VisionGenerateRequestInput) =>
    start(sessionKey, { productId, sourceCardId }, input);
  const openDraft = () => {
    onPrepareTask();
    setDraftOpen(true);
  };
  return (
    <section className="cc-vision" aria-label="智果视觉生成">
      {backgroundBusyCount > 0 && (
        <output className="cc-busy-surface is-streaming">
          后台有 {backgroundBusyCount} 个生图任务进行中，完成后将自动加入画布。
        </output>
      )}
      {!selectedAsset && (
        <VisionForm
          {...props}
          busy={busy}
          hasTrace={Boolean(trace?.trim())}
          onOpenDraft={openDraft}
          onOpenTrace={() => setTraceOpen(true)}
          onStop={() => stop(sessionKey)}
          start={startForCurrent}
        />
      )}
      {status && (
        <output className={busy ? "cc-busy-surface is-streaming" : "cc-vision-status"}>
          {status}
        </output>
      )}
      {error && (
        <div role="alert" className="cc-task cc-vision-error">
          {error}
        </div>
      )}
      {result && (
        <VisionResult
          asset={result}
          productName={productName}
          sourceCardId={sourceCardId}
          onLocateSource={selectedAsset ? onLocateSource : undefined}
        />
      )}
      <VisionTraceModal
        busy={busy}
        onClose={() => setTraceOpen(false)}
        onStop={() => stop(sessionKey)}
        open={traceOpen}
        status={status}
        trace={trace}
      />
      <VisionDraftModal
        brief={brief}
        onClose={() => setDraftOpen(false)}
        open={draftOpen && Boolean(visibleTask)}
        productName={productName}
        visibleTask={visibleTask}
      />
    </section>
  );
};
