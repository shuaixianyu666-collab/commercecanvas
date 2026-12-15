"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";
import {
  ArrowUpRight,
  Check,
  CircleHelp,
  Command,
  Download,
  FolderOpen,
  Layers,
  Leaf,
  LogOut,
  Maximize2,
  MessageSquareText,
  MousePointer2,
  PanelLeft,
  PanelRight,
  PencilLine,
  Plus,
  Save,
  Search,
  Sparkles,
  Undo2,
  Hand,
  ImageIcon,
  Type,
  RotateCcw,
  X,
} from "lucide-react";
import type { IEditorBlock } from "@/lib/schema";
import EditorCanvas from "@/components/canvas/views/editor-canvas";
import { blockNodeId } from "@/components/canvas/utils";
import {
  initializeEditorStore,
  useEditorStore,
  selectOrderedBlocks,
} from "@/components/canvas/use-editor";
import {
  blankTemplate,
  demoProducts,
  draftSchema,
  filterDemoProducts,
  makeProductBlock,
  storageKey,
} from "./model";
import "./workspace.css";
import type { CatalogProduct } from "./catalog-result";
import { CloudSelection } from "./cloud-selection";
import { CloudVision } from "./cloud-vision";
import type { VisionGenerationOrigin } from "./cloud-vision";
import { CommandPalette } from "./command-palette";
import type { PaletteCommand } from "./command-palette";
import {
  fetchCloudProjectById,
  fetchCloudProjects,
  removeCloudProject,
  saveCloudProject,
} from "./projects-client";
import { ProjectsModal } from "./projects-modal";
import type { ProjectSummary } from "./project-schema";
import {
  mapPromptSceneToVisionScene,
  PROMPT_SCENE_META,
} from "./prompt-chat-contract";
import type { BriefDraft } from "./prompt-chat-contract";
import { PromptChatPanel } from "./prompt-chat-panel";
import { StudioModal } from "./studio-modal";
import { generatedAssetMetaSchema, makeGeneratedImageBlock } from "./vision-contract";
import type { GeneratedAssetMeta, SceneType, VisionAsset } from "./vision-contract";
import type { ResearchProduct } from "./product-result";
import { createMarketingTask } from "./marketing-task";

const panelInset = (open: boolean, mobile: boolean, narrow: boolean, wide: number, slim: number) => {
  if (mobile || !open) {
    return 24;
  }
  return narrow ? slim : wide;
};

const fitCanvas = (leftOpen = true, rightOpen = true) => {
  const editor = useEditorStore.getState();
  const { containerSize, size } = editor.canvas;
  if (!containerSize.width || !containerSize.height) {
    return;
  }
  const narrow = containerSize.width <= 1180;
  const mobile = containerSize.width <= 820;
  const leftInset = panelInset(leftOpen, mobile, narrow, 348, 314);
  const rightInset = panelInset(rightOpen, mobile, narrow, 352, 320);
  const topInset = 76;
  const bottomInset = 114;
  const safeWidth = Math.max(220, containerSize.width - leftInset - rightInset);
  const safeHeight = Math.max(220, containerSize.height - topInset - bottomInset);
  const zoom = Math.max(0.2, Math.min(1, safeWidth / size.width, safeHeight / size.height));
  editor.setStageZoom(zoom);
  editor.setStagePosition({
    x: leftInset + (safeWidth - size.width * zoom) / 2,
    y: topInset + (safeHeight - size.height * zoom) / 2,
  });
};

type GeneratedAssets = Record<string, GeneratedAssetMeta>;

const canvasAssets = <T,>(assets: Record<string, T>, blocks: Record<string, IEditorBlock>) => {
  const entries = Object.entries(assets);
  const remaining = entries.filter(([id]) => blocks[id]?.type === "image");
  return remaining.length === entries.length ? assets : Object.fromEntries(remaining);
};

const findSource = (
  blocks: Record<string, IEditorBlock>,
  productId: string,
  sourceBlockId?: string,
) => {
  if (sourceBlockId !== undefined) {
    return blocks[sourceBlockId];
  }
  // Legacy drafts have only a product ID, which can be shared by several cards.
  const candidates = [
    blocks[`catalog-product-${productId}`],
    blocks[`research-product-${productId}`],
    blocks[`product-${productId}`],
  ].filter((block) => block?.type === "text");
  return candidates.length === 1 ? candidates[0] : undefined;
};

const centerOnSource = (source: IEditorBlock) => {
  const { canvas, stage, setStagePosition } = useEditorStore.getState();
  const { containerSize, zoom } = canvas;
  const bounds =
    stage?.findOne(`#${blockNodeId(source.id)}`)?.getClientRect({ relativeTo: stage }) ?? source;
  const position = {
    x: containerSize.width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: containerSize.height / 2 - (bounds.y + bounds.height / 2) * zoom,
  };
  if (!stage || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    setStagePosition(position);
    return;
  }
  stage.to({
    ...position,
    onFinish: () => {
      if (useEditorStore.getState().stage === stage) {
        setStagePosition(position);
      }
    },
  });
};

const cardProductContext = (
  sourceCardId: string | undefined,
  products: Record<string, ResearchProduct>,
  catalogProducts: Record<string, CatalogProduct>,
  assetProductId?: string,
) => {
  const catalog = sourceCardId?.startsWith("catalog-product-")
    ? catalogProducts[assetProductId ?? sourceCardId.slice("catalog-product-".length)]
    : undefined;
  const research = sourceCardId?.startsWith("research-product-")
    ? products[sourceCardId]
    : undefined;
  const demo = sourceCardId?.startsWith("product-")
    ? demoProducts.find((product) => sourceCardId === `product-${product.id}`)
    : undefined;
  return {
    category: catalog?.category,
    productId: catalog?.product_id ?? research?.product_id ?? demo?.id,
    productName: catalog?.name ?? research?.name ?? demo?.name,
    sellingPoints: catalog?.selling_points,
  };
};

const visionContext = (
  selected: IEditorBlock | undefined,
  blocks: Record<string, IEditorBlock>,
  assets: GeneratedAssets,
  assetSourceBlocks: Record<string, string>,
  products: Record<string, ResearchProduct>,
  catalogProducts: Record<string, CatalogProduct>,
) => {
  const selectedAsset = selected?.type === "image" ? assets[selected.id] : undefined;
  if (!selectedAsset) {
    return {
      ...cardProductContext(
        selected?.type === "text" ? selected.id : undefined,
        products,
        catalogProducts,
      ),
      selectedAsset,
      sourceCardId: selected?.id,
    };
  }
  const productId = selectedAsset.source_product_id;
  const recordedSourceId = assetSourceBlocks[selectedAsset.block_id];
  const source = findSource(blocks, productId, recordedSourceId);
  // Keep the recorded identity even after deletion so a same-SKU card cannot take its place.
  const sourceCardId = recordedSourceId ?? source?.id;
  const context = cardProductContext(sourceCardId, products, catalogProducts, productId);
  return {
    ...context,
    productId,
    productName: context.productName ?? source?.label,
    selectedAsset,
    sourceCardId,
  };
};

const selectionHint = ({ category, productId, sourceCardId }: ReturnType<typeof visionContext>) => {
  if (sourceCardId?.startsWith("catalog-product-")) {
    return category ? `目录商品 · ${category}` : "缺少目录商品信息，请重新选品并加入商品卡片。";
  }
  if (sourceCardId?.startsWith("research-product-")) {
    return productId
      ? "历史样本 · 已关联原始商品证据"
      : "旧卡片缺少商品元数据，请重新选品并点击加入商品卡片。";
  }
  return productId ? "本地演示商品" : "选择左侧商品卡片以关联上下文";
};

const taskContext = (
  selected: IEditorBlock | undefined,
  products: Record<string, ResearchProduct>,
  brief: string,
  market: string,
  task: string,
  taskKey: string,
) => {
  const researchProduct = selected?.type === "text" ? products[selected.id] : undefined;
  const selectedProduct = demoProducts.find((product) => selected?.id === `product-${product.id}`);
  const currentTaskKey = JSON.stringify([
    selected?.id,
    selected?.type === "text" ? selected.text : "",
    brief,
    market,
    researchProduct,
  ]);
  return {
    canPrepareTask: Boolean(
      (selectedProduct || researchProduct) && brief.trim() && brief.length <= 5000,
    ),
    currentTaskKey,
    researchProduct,
    selectedProduct,
    visibleTask: task && taskKey === currentTaskKey ? task : "",
  };
};

const logoutFromWorkspace = async () => {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
  } catch {
    // Ignore network errors and proceed to login screen.
  } finally {
    window.location.assign("/login");
  }
};

const FloatingDock = ({
  blockCount,
  mode,
  notice,
  onDismissNotice,
  onFitCanvas,
  onOpenLayers,
}: {
  blockCount: number;
  mode: string;
  notice: string;
  onDismissNotice: () => void;
  onFitCanvas: () => void;
  onOpenLayers: () => void;
}) => (
  <div className="cc-dock-wrap">
    {notice && (
      <output key={notice} className="cc-toast-pill">
        <Check size={13} />
        <span>{notice}</span>
        <button
          type="button"
          className="cc-toast-close"
          onClick={onDismissNotice}
          aria-label="关闭提示"
        >
          <X size={12} />
        </button>
      </output>
    )}
    <nav className="cc-dock" aria-label="画布工具停靠栏">
      <button
        aria-label="选择对象"
        aria-pressed={mode === "select"}
        onClick={() => useEditorStore.getState().setMode("select")}
        type="button"
      >
        <MousePointer2 size={17} />
        <span className="cc-dock-tip">选择 (V)</span>
      </button>
      <button
        aria-label="平移画布"
        aria-pressed={mode === "move"}
        onClick={() => useEditorStore.getState().setMode("move")}
        type="button"
      >
        <Hand size={17} />
        <span className="cc-dock-tip">平移画布 (H)</span>
      </button>
      <span className="cc-dock-sep" aria-hidden="true" />
      <button
        aria-label="添加文字"
        onClick={() => useEditorStore.getState().addTextBlock()}
        type="button"
      >
        <Type size={17} />
        <span className="cc-dock-tip">添加文字</span>
      </button>
      <button
        aria-label="撤销"
        onClick={() => useEditorStore.getState().handleUndo()}
        type="button"
      >
        <Undo2 size={17} />
        <span className="cc-dock-tip">撤销</span>
      </button>
      <button aria-label="适应画布" onClick={onFitCanvas} type="button">
        <Maximize2 size={16} />
        <span className="cc-dock-tip">适应画布</span>
      </button>
      <span className="cc-dock-sep" aria-hidden="true" />
      <button aria-label="查看图层列表" onClick={onOpenLayers} type="button">
        <Layers size={17} />
        {blockCount > 0 && <span className="cc-dock-badge">{blockCount}</span>}
        <span className="cc-dock-tip">图层 ({blockCount})</span>
      </button>
      <button
        aria-label="导出画布 JSON"
        onClick={() => useEditorStore.getState().exportToJson()}
        type="button"
      >
        <Download size={16} />
        <span className="cc-dock-tip">导出 JSON</span>
      </button>
    </nav>
  </div>
);

const FloatingTopBar = ({
  blockCount,
  leftOpen,
  onFitCanvas,
  onOpenPalette,
  onOpenProjects,
  onRestore,
  onSave,
  onToggleLeft,
  onToggleRight,
  projectCount,
  projectName,
  rightOpen,
}: {
  blockCount: number;
  leftOpen: boolean;
  onFitCanvas: () => void;
  onOpenPalette: () => void;
  onOpenProjects: () => void;
  onRestore: () => void;
  onSave: () => void;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  projectCount: number;
  projectName: string;
  rightOpen: boolean;
}) => (
  <header className="cc-topbar">
    <div className="cc-pill-bar cc-brand-pill">
      <span className="cc-logo">
        <Layers size={18} />
      </span>
      <div className="cc-brand-text">
        <strong>商绘智界</strong>
        <span>CommerceCanvas</span>
      </div>
      <span className="cc-pill-sep" />
      <button
        className="cc-drawer-toggle"
        aria-expanded={leftOpen}
        aria-label={leftOpen ? "收起左侧选品栏" : "展开左侧选品栏"}
        onClick={onToggleLeft}
        type="button"
      >
        <PanelLeft size={15} />
        <span>选品库</span>
      </button>
    </div>

    <div className="cc-pill-bar cc-center-pill">
      <span className="cc-live-badge">
        <span className="cc-live-dot" />
        {projectName}
      </span>
      <span className="cc-count-chip">{blockCount} 对象</span>
      <span className="cc-pill-sep" />
      <button onClick={onFitCanvas} type="button">
        <Maximize2 size={13} />
        适应画布
      </button>
      <button
        className="cc-cmd-trigger"
        onClick={onOpenPalette}
        type="button"
        title="打开快捷命令面板 (Ctrl+K / ⌘K)"
      >
        <Command size={12} />
        <span>K</span>
      </button>
    </div>

    <div className="cc-pill-bar cc-actions-pill">
      <button onClick={onOpenProjects} type="button" title="打开账号云端作品库">
        <FolderOpen size={14} />
        <span>作品库</span>
        <span className="cc-count-chip">{projectCount}</span>
      </button>
      <button onClick={onRestore} type="button" title="从本机浏览器恢复草稿">
        <RotateCcw size={14} />
        <span>恢复</span>
      </button>
      <button className="cc-primary" onClick={onSave} type="button" title="保存到云端作品库与本机">
        <Save size={14} />
        <span>保存</span>
      </button>
      <span className="cc-pill-sep" />
      <button
        className="cc-drawer-toggle"
        aria-expanded={rightOpen}
        aria-label={rightOpen ? "收起右侧视觉检查器" : "展开右侧视觉检查器"}
        onClick={onToggleRight}
        type="button"
      >
        <PanelRight size={15} />
        <span>创作</span>
      </button>
      <button
        className="cc-icon-only"
        onClick={logoutFromWorkspace}
        type="button"
        title="退出登录"
        aria-label="退出登录"
      >
        <LogOut size={14} />
      </button>
    </div>
  </header>
);

const buildPaletteCommands = ({
  fitCurrentCanvas,
  onNewBlank,
  onOpenBriefEditor,
  onOpenProjects,
  onOpenPromptChat,
  panelsOpen,
  restore,
  save,
  setLeftOpen,
  setLeftTab,
  setRightOpen,
  setRightTab,
}: {
  fitCurrentCanvas: () => void;
  onNewBlank: () => void;
  onOpenBriefEditor: () => void;
  onOpenProjects: () => void;
  onOpenPromptChat: () => void;
  panelsOpen: boolean;
  restore: () => void;
  save: () => void;
  setLeftOpen: (open: boolean) => void;
  setLeftTab: (tab: "cloud" | "demo") => void;
  setRightOpen: (open: boolean) => void;
  setRightTab: (tab: "vision" | "layers") => void;
}): PaletteCommand[] => [
  {
    group: "创作",
    id: "edit-brief",
    keywords: "创作 要求 提示词 编辑 brief prompt",
    label: "编辑营销图创作要求",
    run: onOpenBriefEditor,
  },
  {
    group: "创作",
    id: "open-prompt-chat",
    keywords: "ai 沟通 提示词 润色 对话 brief prompt chat",
    label: "打开 AI 沟通生图要求助手",
    run: onOpenPromptChat,
  },
  {
    group: "作品",
    id: "open-projects",
    keywords: "作品 储存库 云端 历史 projects library",
    label: "打开我的云端作品库",
    run: onOpenProjects,
  },
  {
    group: "作品",
    id: "new-blank-project",
    keywords: "新建 空白 画布 作品 new",
    label: "新建空白画布作品",
    run: onNewBlank,
  },
  {
    group: "选品",
    id: "open-cloud-selection",
    keywords: "agentarts 选品 目录 搜索 cloud",
    label: "打开智果云端选品",
    run: () => {
      setLeftOpen(true);
      setLeftTab("cloud");
    },
  },
  {
    group: "选品",
    id: "open-demo-library",
    keywords: "演示 商品库 demo",
    label: "切换至演示商品库",
    run: () => {
      setLeftOpen(true);
      setLeftTab("demo");
    },
  },
  {
    group: "创作",
    id: "open-vision-studio",
    keywords: "视觉 生图 营销图 vision",
    label: "打开右侧视觉创作面板",
    run: () => {
      setRightOpen(true);
      setRightTab("vision");
    },
  },
  {
    group: "创作",
    id: "open-layers",
    keywords: "图层 卡片 对象 layers",
    label: "查看画布卡片与图层",
    run: () => {
      setRightOpen(true);
      setRightTab("layers");
    },
  },
  {
    group: "画布",
    id: "fit-canvas",
    keywords: "居中 适应 缩放 fit",
    label: "适应并居中画布",
    run: fitCurrentCanvas,
  },
  {
    group: "画布",
    id: "toggle-panels",
    keywords: "专注 全屏 收起 展开 浮岛",
    label: panelsOpen ? "收起左右浮岛（专注画布）" : "展开左右浮岛",
    run: () => {
      setLeftOpen(!panelsOpen);
      setRightOpen(!panelsOpen);
    },
  },
  {
    group: "画布",
    id: "add-text",
    keywords: "文字 文本 text",
    label: "在画布添加文字块",
    run: () => useEditorStore.getState().addTextBlock(),
  },
  {
    group: "草稿",
    id: "save-draft",
    keywords: "保存 草稿 save",
    label: "保存草稿到本机浏览器",
    run: save,
  },
  {
    group: "草稿",
    id: "restore-draft",
    keywords: "恢复 草稿 restore",
    label: "从本机恢复已保存草稿",
    run: restore,
  },
  {
    group: "导出",
    id: "export-json",
    keywords: "导出 json 备份 export",
    label: "导出画布 JSON",
    run: () => useEditorStore.getState().exportToJson(),
  },
  {
    group: "账号",
    id: "logout",
    keywords: "退出 登录 logout",
    label: "退出当前账号",
    run: () => {
      logoutFromWorkspace();
    },
  },
];

const LayersTabPanel = ({
  blockOrder,
  blocksById,
  generatedAssets,
  selected,
  selectedIds,
}: {
  blockOrder: string[];
  blocksById: Record<string, IEditorBlock>;
  generatedAssets: GeneratedAssets;
  selected: IEditorBlock | undefined;
  selectedIds: string[];
}) => (
  <div className="cc-form-stack">
    {selected?.type === "text" && (
      <>
        <label className="cc-field">
          卡片文字内容
          <textarea
            rows={5}
            value={selected.text}
            onChange={(event) =>
              useEditorStore
                .getState()
                .updateBlockValues(selected.id, { text: event.target.value })
            }
          />
        </label>
        <div className="cc-inline">
          <label className="cc-field">
            字号
            <input
              type="number"
              min="8"
              max="160"
              value={selected.fontSize}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (value >= 8 && value <= 160) {
                  useEditorStore.getState().updateBlockValues(selected.id, { fontSize: value });
                }
              }}
            />
          </label>
          <label className="cc-field">
            文字颜色
            <input
              type="color"
              value={selected.color}
              onChange={(event) =>
                useEditorStore
                  .getState()
                  .updateBlockValues(selected.id, { color: event.target.value })
              }
            />
          </label>
        </div>
      </>
    )}
    <div className="cc-layer-heading">
      <Layers size={14} />
      <strong>画布对象</strong>
      <span className="cc-count-chip">{blockOrder.length}</span>
    </div>
    <div className="cc-layer-list">
      {blockOrder.map((id) => (
        <button
          key={id}
          type="button"
          aria-pressed={selectedIds.includes(id)}
          onClick={() => useEditorStore.getState().setSelectedIds([id])}
        >
          {blocksById[id]?.type === "image" ? <ImageIcon size={14} /> : <Type size={14} />}
          <span>{blocksById[id]?.label}</span>
          {blocksById[id]?.type === "image" && (
            <small>{generatedAssets[id]?.aspect_ratio ?? "图片"}</small>
          )}
        </button>
      ))}
      {blockOrder.length === 0 && (
        <p className="cc-empty-result">加入商品卡片或生成图片后，会显示在这里。</p>
      )}
    </div>
    <button
      className="cc-export"
      onClick={() => useEditorStore.getState().exportToJson()}
      type="button"
    >
      <Download size={14} />
      导出画布 JSON
    </button>
  </div>
);

const BRIEF_PRESETS = [
  {
    label: "极简白底棚拍",
    text: "纯白无瑕电商棚拍背景，柔和自然顶部漫射光，清晰还原商品材质与结构细节，保留商品原外观，无多余装饰与文字。",
  },
  {
    label: "北欧日光场景",
    text: "北欧自然风格，柔和窗边日光与浅木台面，真实居家生活氛围，保留商品外观与比例，用于电商详情与社媒展示。",
  },
  {
    label: "高端氛围大片",
    text: "低饱和度高级灰暖石材台面，电影感侧逆光勾勒商品轮廓与微距质感，干净留白构图，突出高端跨境品牌调性。",
  },
] as const;

const BriefSummaryCard = ({
  brief,
  onOpenEditor,
  onToggleChat,
  promptChatOpen,
}: {
  brief: string;
  onOpenEditor: () => void;
  onToggleChat: () => void;
  promptChatOpen: boolean;
}) => (
  <div className="cc-brief-summary-card">
    <div className="cc-brief-head">
      <span className="cc-section-label">营销图创作要求</span>
      <span className="cc-count-chip">{brief.trim().length} 字</span>
    </div>
    <button
      type="button"
      className="cc-brief-preview-btn"
      onClick={onOpenEditor}
      title="点击打开创作要求编辑窗口"
    >
      <span className="cc-brief-preview-text">
        {brief.trim() || "点击编辑场景、光线、构图与商品保留要求…"}
      </span>
    </button>
    <div className="cc-utility-pills">
      <button type="button" className="cc-ghost-btn" onClick={onOpenEditor}>
        <PencilLine size={12} />
        编辑要求
      </button>
      <button
        type="button"
        className={promptChatOpen ? "cc-ai-chat-trigger is-active" : "cc-ai-chat-trigger"}
        aria-expanded={promptChatOpen}
        onClick={onToggleChat}
      >
        <MessageSquareText size={12} />
        <span>AI 沟通打磨</span>
      </button>
    </div>
  </div>
);

const BriefEditorModal = ({
  brief,
  onChange,
  onClose,
  onSwitchToChat,
  open,
}: {
  brief: string;
  onChange: (value: string) => void;
  onClose: () => void;
  onSwitchToChat: () => void;
  open: boolean;
}) => (
  <StudioModal
    open={open}
    onClose={onClose}
    title="营销图创作要求"
    subtitle="描述目标场景、光线氛围、构图留白与商品保留要求，修改后即时生效"
    icon={<PencilLine size={18} />}
    badge={<span className="cc-projects-owner-pill">{brief.trim().length} / 5000 字</span>}
    footer={
      <>
        <button type="button" className="cc-ghost-btn" onClick={onSwitchToChat}>
          <MessageSquareText size={13} />
          AI 沟通打磨
        </button>
        <button type="button" className="cc-primary" onClick={onClose}>
          完成编辑
        </button>
      </>
    }
  >
    <div className="cc-brief-presets" aria-label="快速套用风格模板">
      {BRIEF_PRESETS.map((preset) => (
        <button
          key={preset.label}
          type="button"
          className="cc-ghost-btn"
          onClick={() => onChange(preset.text)}
        >
          {preset.label}
        </button>
      ))}
    </div>
    <textarea
      className="cc-brief-modal-textarea"
      aria-label="营销图创作要求内容"
      rows={7}
      maxLength={5000}
      value={brief}
      onChange={(event) => onChange(event.target.value)}
      placeholder="描述场景、风格、光线、构图与商品保留要求…"
    />
  </StudioModal>
);

export const CommerceWorkspace = () => {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [briefModalOpen, setBriefModalOpen] = useState(false);
  const [promptChatOpen, setPromptChatOpen] = useState(false);
  const [visionScene, setVisionScene] = useState<SceneType>("white_bg");
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projectsBusy, setProjectsBusy] = useState(false);
  const [projectOwner, setProjectOwner] = useState("admin");
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("未命名作品");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftTab, setLeftTab] = useState<"cloud" | "demo">("cloud");
  const [rightTab, setRightTab] = useState<"vision" | "layers">("vision");
  const [market, setMarket] = useState("美国");
  const [category, setCategory] = useState("全部品类");
  const [budget, setBudget] = useState("50");
  const [brief, setBrief] = useState("北欧自然风格，柔和日光，保留商品外观，用于电商营销展示。");
  const [searched, setSearched] = useState(false);
  const [results, setResults] = useState(demoProducts);
  const [notice, setNotice] = useState("准备就绪。请从左侧选择目录商品或演示商品，加入画布。");
  const [task, setTask] = useState("");
  const [taskKey, setTaskKey] = useState("");
  const [catalogProducts, setCatalogProducts] = useState<Record<string, CatalogProduct>>({});
  const [researchProducts, setResearchProducts] = useState<Record<string, ResearchProduct>>({});
  const [generatedAssets, setGeneratedAssets] = useState<GeneratedAssets>({});
  const [assetSourceBlocks, setAssetSourceBlocks] = useState<Record<string, string>>({});
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const blocksById = useEditorStore((state) => state.blocksById);
  const blockOrder = useEditorStore((state) => state.blockOrder);
  const mode = useEditorStore((state) => state.canvas.mode);
  const selected = selectedIds.length === 1 ? blocksById[selectedIds[0]] : undefined;
  const vision = visionContext(
    selected,
    blocksById,
    generatedAssets,
    assetSourceBlocks,
    researchProducts,
    catalogProducts,
  );
  const { selectedAsset, productId, productName, sourceCardId } = vision;
  const { researchProduct, selectedProduct, currentTaskKey, visibleTask, canPrepareTask } =
    taskContext(selected, researchProducts, brief, market, task, taskKey);

  const fitCurrentCanvas = () => fitCanvas(leftOpen, rightOpen);

  useLayoutEffect(() => {
    initializeEditorStore(blankTemplate);
    return useEditorStore.subscribe((current, previous) => {
      if (current.blocksById !== previous.blocksById) {
        setGeneratedAssets((assets) => canvasAssets(assets, current.blocksById));
        setAssetSourceBlocks((sources) => canvasAssets(sources, current.blocksById));
      }
    });
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      const data = await fetchCloudProjects();
      setProjectOwner(data.owner);
      setProjects(data.projects);
    } catch {
      // Keep local workspace usable even if cloud project list is temporarily unreachable.
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const run = async () => {
      await refreshProjects();
    };
    run();
  }, [refreshProjects]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      fitCanvas(leftOpen, rightOpen);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [leftOpen, rightOpen]);

  const addGeneratedImage = (asset: VisionAsset, origin?: VisionGenerationOrigin) => {
    const editor = useEditorStore.getState();
    const targetProductId = origin?.productId ?? productId;
    const targetSourceId = origin?.sourceCardId ?? sourceCardId;
    const source = targetSourceId ? editor.blocksById[targetSourceId] : undefined;
    if (
      asset.status !== "succeeded" ||
      asset.source_product_id !== targetProductId ||
      source?.type !== "text"
    ) {
      return;
    }
    const stillOnSource =
      editor.selectedIds.length === 0 ||
      (editor.selectedIds.length === 1 && editor.selectedIds[0] === source.id);
    const previousSelectedIds = editor.selectedIds;
    let existingCount = Object.values(canvasAssets(generatedAssets, editor.blocksById)).filter(
      (meta) => meta.source_product_id === asset.source_product_id,
    ).length;
    let block = makeGeneratedImageBlock(asset, source, existingCount);
    while (editor.blocksById[block.id]) {
      existingCount += 1;
      block = makeGeneratedImageBlock(asset, source, existingCount);
    }
    const meta = generatedAssetMetaSchema.parse({
      ...asset,
      block_id: block.id,
      created_at: asset.created_at ?? new Date().toISOString(),
    });
    flushSync(() => {
      editor.addBlock(block);
      editor.setSelectedIds(stillOnSource ? [block.id] : previousSelectedIds);
      setGeneratedAssets((assets) => ({ ...assets, [block.id]: meta }));
      setAssetSourceBlocks((sources) => ({ ...sources, [block.id]: source.id }));
    });
    setNotice(`已将「${block.label}」加入画布。可保存到本机或定位回源卡片。`);
  };

  const locateSource = (id: string, sourceBlockId?: string) => {
    const editor = useEditorStore.getState();
    const sourceId =
      sourceBlockId ?? (selectedAsset ? assetSourceBlocks[selectedAsset.block_id] : undefined);
    const source = findSource(editor.blocksById, id, sourceId);
    if (!source) {
      setNotice(sourceId ? `商品 ${id} 的源卡片已不存在。` : `无法唯一确定商品 ${id} 的源卡片。`);
      return;
    }
    editor.setSelectedIds([source.id]);
    centerOnSource(source);
    setNotice(`已定位到源商品卡片「${source.label}」。`);
  };

  const search = () => {
    const amount = Number(budget);
    if (!budget.trim() || !Number.isFinite(amount) || amount <= 0) {
      setNotice("请输入大于 0 的有效预算。");
      return;
    }
    const matches = filterDemoProducts(category, amount);
    setResults(matches);
    setSearched(true);
    setNotice(
      `已按品类和预算筛选 ${matches.length} 个演示商品。市场仅作为创作背景，未查询真实市场数据。`,
    );
  };
  const addProduct = (product: (typeof demoProducts)[number]) => {
    const editor = useEditorStore.getState();
    const id = `product-${product.id}`;
    if (!editor.blocksById[id]) {
      editor.addBlock(makeProductBlock(product, market, editor.blockOrder.length));
    }
    editor.setSelectedIds([id]);
    fitCurrentCanvas();
    setNotice(`已选择「${product.name}」。可在右侧编辑卡片或生成营销图。`);
  };
  const buildCurrentDraft = () => {
    const editor = useEditorStore.getState();
    return draftSchema.parse({
      assetSourceBlocks: canvasAssets(assetSourceBlocks, editor.blocksById),
      brief,
      budget,
      catalogProducts,
      category,
      generatedAssets: canvasAssets(generatedAssets, editor.blocksById),
      market,
      researchProducts,
      template: {
        background: editor.canvas.background,
        blocks: selectOrderedBlocks(editor),
        size: editor.canvas.size,
      },
      version: 1,
    });
  };

  const applyDraft = (draft: ReturnType<typeof buildCurrentDraft>) => {
    useEditorStore.getState().loadTemplate(draft.template);
    fitCurrentCanvas();
    setCatalogProducts(draft.catalogProducts);
    setResearchProducts(draft.researchProducts);
    const restoredBlocks = useEditorStore.getState().blocksById;
    setGeneratedAssets(canvasAssets(draft.generatedAssets, restoredBlocks));
    setAssetSourceBlocks(canvasAssets(draft.assetSourceBlocks, restoredBlocks));
    setMarket(draft.market);
    setCategory(draft.category);
    setBudget(draft.budget);
    setBrief(draft.brief);
    setTask("");
    setSearched(false);
  };

  const saveToCloud = async (asNew = false) => {
    const draft = buildCurrentDraft();
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
    } catch {
      // Ignore localStorage quota failure; still persist to cloud.
    }
    const cleanName = projectName.trim() || "未命名作品";
    setProjectsBusy(true);
    try {
      const saved = await saveCloudProject({
        draft,
        id: asNew ? null : activeProjectId,
        name: cleanName,
      });
      setActiveProjectId(saved.id);
      setProjectName(saved.name);
      await refreshProjects();
      setNotice(`已保存到云端作品库「${saved.name}」。`);
    } catch {
      setNotice("已保存到当前浏览器本机草稿（云端保存失败，请稍后重试）。");
    }
    setProjectsBusy(false);
  };

  const openCloudProject = async (id: string) => {
    setProjectsBusy(true);
    try {
      const project = await fetchCloudProjectById(id);
      applyDraft(project.draft);
      setActiveProjectId(project.id);
      setProjectName(project.name);
      setNotice(`已打开云端作品「${project.name}」。`);
    } catch {
      setNotice("打开云端作品失败，请刷新后重试。");
    }
    setProjectsBusy(false);
  };

  const deleteCloudWork = async (id: string) => {
    setProjectsBusy(true);
    try {
      await removeCloudProject(id);
      if (activeProjectId === id) {
        setActiveProjectId(null);
      }
      await refreshProjects();
      setNotice("已从云端作品库删除该作品。");
    } catch {
      setNotice("删除作品失败，请稍后重试。");
    }
    setProjectsBusy(false);
  };

  const createBlankProject = () => {
    setActiveProjectId(null);
    setProjectName("未命名作品");
    setCatalogProducts({});
    setResearchProducts({});
    setGeneratedAssets({});
    setAssetSourceBlocks({});
    setTask("");
    setTaskKey("");
    useEditorStore.getState().loadTemplate(blankTemplate);
    fitCurrentCanvas();
    setNotice("已新建空白画布，可随时保存到云端作品库。");
  };

  const save = () => {
    saveToCloud(false);
  };
  const restore = () => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        setNotice("当前浏览器中还没有已保存的本机草稿，可点顶部「作品库」查看云端作品。");
        return;
      }
      const draft = draftSchema.parse(JSON.parse(raw));
      applyDraft(draft);
      setNotice("已恢复上次手动保存的本机画布草稿。");
    } catch {
      setNotice("恢复失败：草稿格式不兼容或已损坏，现有画布未被替换。");
    }
  };
  const prepareTask = () => {
    if (!selected || !brief.trim()) {
      setNotice("请先选择商品并填写创作要求。");
      return;
    }
    if (researchProduct) {
      try {
        const draft = createMarketingTask({
          brief,
          canvas_text: selected.type === "text" ? selected.text : selected.label,
          market,
          product: researchProduct,
        });
        setTask(JSON.stringify(draft, null, 2));
        setTaskKey(currentTaskKey);
        setNotice("已整理真实商品任务草稿；未提交智果、未调用生图。可导出 JSON 交接。");
      } catch {
        setNotice("任务草稿校验失败：请检查创作要求长度和商品上下文。");
      }
      return;
    }
    if (selectedProduct) {
      setTask(
        JSON.stringify(
          {
            brief: brief.trim(),
            note: "虚构演示商品，不用于真实商品生图",
            product_name: selectedProduct.name,
            status: "demo_draft",
          },
          null,
          2,
        ),
      );
      setTaskKey(currentTaskKey);
      setNotice("已整理演示任务，未调用生图服务。");
    }
  };

  const applyPromptDraft = (draft: BriefDraft) => {
    setBrief(draft.brief);
    if (draft.scene_type) {
      setVisionScene(mapPromptSceneToVisionScene(draft.scene_type));
      const sceneLabel = PROMPT_SCENE_META[draft.scene_type].label;
      setNotice(`已将 AI 建议填入创作要求，并同步切换场景为「${sceneLabel}」。`);
      return;
    }
    setNotice("已将 AI 建议填入营销图创作要求。");
  };

  const paletteCommands = buildPaletteCommands({
    fitCurrentCanvas,
    onNewBlank: createBlankProject,
    onOpenBriefEditor: () => {
      setRightOpen(true);
      setRightTab("vision");
      setBriefModalOpen(true);
    },
    onOpenProjects: () => {
      setProjectsOpen(true);
      refreshProjects();
    },
    onOpenPromptChat: () => {
      setRightOpen(true);
      setRightTab("vision");
      setPromptChatOpen(true);
    },
    panelsOpen: leftOpen || rightOpen,
    restore,
    save,
    setLeftOpen,
    setLeftTab,
    setRightOpen,
    setRightTab,
  });

  return (
    <main className="commerce-app" data-right-open={rightOpen ? "true" : "false"}>
      {/* 1. Full-Bleed Daylight Engineering Dot-Grid Canvas */}
      <section className="cc-stage-shell" aria-label="设计画布">
        <div className="cc-canvas-area editor-canvas-wrapper">
          <EditorCanvas />
          {blockOrder.length === 0 && (
            <div className="cc-welcome">
              <div className="cc-welcome-card">
                <div className="cc-welcome-mark">
                  <Leaf size={28} strokeWidth={1.5} />
                </div>
                <span className="cc-section-label">COMMERCECANVAS STUDIO</span>
                <h2>给下一个好想法，留一张画布</h2>
                <p>
                  从左侧调用智果选品或选择演示商品加入画布，
                  <br />
                  自由排版卖点，再一键生成商业营销图。
                </p>
                <button
                  className="cc-primary"
                  type="button"
                  onClick={() => {
                    const [first] = demoProducts;
                    if (first) {
                      addProduct(first);
                    }
                  }}
                >
                  <Plus size={15} />
                  试试第一张商品卡片
                </button>
                <div className="cc-welcome-tags">
                  <span>01 智果选品</span>
                  <span>02 自由编排</span>
                  <span>03 视觉生图</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 2. Floating Top Bar (3 Liquid Glass Capsules) */}
      <FloatingTopBar
        blockCount={blockOrder.length}
        leftOpen={leftOpen}
        onFitCanvas={fitCurrentCanvas}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenProjects={() => {
          setProjectsOpen(true);
          refreshProjects();
        }}
        onRestore={restore}
        onSave={save}
        onToggleLeft={() => setLeftOpen((open) => !open)}
        onToggleRight={() => setRightOpen((open) => !open)}
        projectCount={projects.length}
        projectName={projectName}
        rightOpen={rightOpen}
      />

      {/* 3. Left Floating Glass Island — Product Research & Demo Library */}
      <aside
        className={leftOpen ? "cc-island cc-island-left" : "cc-island cc-island-left is-collapsed"}
        aria-label="商品与选品面板"
      >
        <div className="cc-island-head">
          <div className="cc-island-title-row">
            <span className="cc-island-title">
              <span className="cc-step-tag">01</span>
              发现商品
            </span>
            <button
              className="cc-island-close"
              onClick={() => setLeftOpen(false)}
              type="button"
              aria-label="收起选品面板"
            >
              <X size={14} />
            </button>
          </div>
          <div
            className="cc-segmented"
            role="tablist"
            aria-label="选品来源切换"
            data-active-index={leftTab === "cloud" ? "0" : "1"}
          >
            <span className="cc-segmented-indicator" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === "cloud"}
              onClick={() => setLeftTab("cloud")}
            >
              智果云端选品
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leftTab === "demo"}
              onClick={() => setLeftTab("demo")}
            >
              演示商品库
            </button>
          </div>
        </div>

        <div className="cc-island-body">
          <div hidden={leftTab !== "cloud"}>
            <CloudSelection
              onCatalogProductAdded={(product) =>
                setCatalogProducts((previous) => ({
                  ...previous,
                  [product.product_id]: product,
                }))
              }
              onProductAdded={(product) =>
                setResearchProducts((previous) => ({
                  ...previous,
                  [`research-product-${product.product_id}`]: product,
                }))
              }
            />
          </div>
          {leftTab === "demo" && (
            <div className="cc-form-stack">
              <div className="cc-inline">
                <label className="cc-field">
                  目标市场
                  <select value={market} onChange={(event) => setMarket(event.target.value)}>
                    <option>美国</option>
                    <option>英国</option>
                    <option>德国</option>
                    <option>日本</option>
                  </select>
                </label>
                <label className="cc-field">
                  商品类别
                  <select value={category} onChange={(event) => setCategory(event.target.value)}>
                    <option>全部品类</option>
                    <option>家居装饰</option>
                    <option>配饰箱包</option>
                  </select>
                </label>
              </div>
              <label className="cc-field">
                单品价格上限（USD）
                <input
                  type="number"
                  min="1"
                  value={budget}
                  onChange={(event) => setBudget(event.target.value)}
                />
              </label>
              <button className="cc-primary cc-wide" type="button" onClick={search}>
                <Search size={14} />
                筛选演示商品
                <ArrowUpRight size={14} />
              </button>
              <div className="cc-results-title">
                <strong>{searched ? "筛选结果" : "示例商品库"}</strong>
                <span className="cc-count-chip">{results.length}</span>
              </div>
              <div className="cc-products">
                {results.map((product) => (
                  <article className="cc-product" key={product.id}>
                    <div
                      className="cc-product-art"
                      style={{ background: product.color }}
                      aria-hidden="true"
                    >
                      {product.symbol}
                    </div>
                    <div className="cc-product-body">
                      <span className="cc-caption">{product.category} · 演示</span>
                      <h2>{product.name}</h2>
                      <p>
                        ${product.price.toFixed(2)} <small>示例价格</small>
                      </p>
                      <button type="button" onClick={() => addProduct(product)}>
                        <Plus size={12} />
                        {blocksById[`product-${product.id}`] ? "定位卡片" : "加入画布"}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
              {results.length === 0 && (
                <p className="cc-empty-result">没有符合条件的演示商品。可提高预算或切换品类。</p>
              )}
              <div className="cc-source">
                <CircleHelp size={14} />
                <span>本地自建演示样例 v1 · 仅用于离线体验画布交互，无真实销量或趋势评分。</span>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* 4. Right Floating Glass Island — Vision Studio & Layer Inspector */}
      <aside
        className={
          rightOpen ? "cc-island cc-island-right" : "cc-island cc-island-right is-collapsed"
        }
        aria-label="视觉创作与图层检查器"
      >
        <div className="cc-island-head">
          <div className="cc-island-title-row">
            <span className="cc-island-title">
              <span className="cc-step-tag">02</span>
              视觉创作与检查器
              <Sparkles size={14} />
            </span>
            <button
              className="cc-island-close"
              onClick={() => setRightOpen(false)}
              type="button"
              aria-label="收起创作检查器"
            >
              <X size={14} />
            </button>
          </div>
          <div
            className="cc-segmented"
            role="tablist"
            aria-label="检查器视图切换"
            data-active-index={rightTab === "vision" ? "0" : "1"}
          >
            <span className="cc-segmented-indicator" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "vision"}
              onClick={() => setRightTab("vision")}
            >
              视觉创作
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "layers"}
              onClick={() => setRightTab("layers")}
            >
              卡片与图层 ({blockOrder.length})
            </button>
          </div>
        </div>

        <div className="cc-island-body">
          <div hidden={rightTab !== "vision"}>
            <div className="cc-form-stack">
              {!selectedAsset && (
                <div
                  className="cc-selection cc-selection-compact"
                  title={selectionHint(vision)}
                >
                  <strong>{selected?.label ?? "尚未选择商品卡片"}</strong>
                  <span className="cc-selection-tag">{selectionHint(vision)}</span>
                </div>
              )}
              {!selectedAsset && (
                <BriefSummaryCard
                  brief={brief}
                  onOpenEditor={() => setBriefModalOpen(true)}
                  onToggleChat={() => setPromptChatOpen((open) => !open)}
                  promptChatOpen={promptChatOpen}
                />
              )}
              <CloudVision
                category={vision.category}
                onSceneChange={setVisionScene}
                productId={productId}
                productName={productName}
                scene={visionScene}
                sellingPoints={vision.sellingPoints}
                sourceCardId={sourceCardId}
                isDemoProduct={Boolean(selectedProduct)}
                brief={brief}
                onAssetGenerated={addGeneratedImage}
                selectedAsset={selectedAsset}
                onLocateSource={locateSource}
                canPrepareTask={canPrepareTask}
                onPrepareTask={prepareTask}
                visibleTask={visibleTask}
              />
            </div>
          </div>
          {rightTab === "layers" && (
            <LayersTabPanel
              blockOrder={blockOrder}
              blocksById={blocksById}
              generatedAssets={generatedAssets}
              selected={selected}
              selectedIds={selectedIds}
            />
          )}
        </div>
      </aside>

      {/* 5. Floating Bottom Dock + Compact Status Pill (SPT Lab #04) */}
      <FloatingDock
        blockCount={blockOrder.length}
        mode={mode}
        notice={notice}
        onDismissNotice={() => setNotice("")}
        onFitCanvas={fitCurrentCanvas}
        onOpenLayers={() => {
          setRightOpen(true);
          setRightTab("layers");
        }}
      />

      {/* 6. Command Palette Modal (⌘K / Ctrl+K, SPT Lab #05) */}
      <CommandPalette
        commands={paletteCommands}
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
      />

      {/* 7. Per-Account Cloud Projects / Works Library Modal */}
      <ProjectsModal
        activeProjectId={activeProjectId}
        busy={projectsBusy}
        onClose={() => setProjectsOpen(false)}
        onDelete={deleteCloudWork}
        onNewBlank={createBlankProject}
        onOpenProject={openCloudProject}
        onProjectNameChange={setProjectName}
        onSaveAsNew={() => saveToCloud(true)}
        onSaveCurrent={() => saveToCloud(false)}
        open={projectsOpen}
        owner={projectOwner}
        projectName={projectName}
        projects={projects}
      />

      {/* 8. Floating Multi-Turn AI Prompt Chat Panel */}
      <PromptChatPanel
        brief={brief}
        category={vision.category}
        onApplyDraft={applyPromptDraft}
        onClose={() => setPromptChatOpen(false)}
        open={promptChatOpen && !selectedAsset}
        productId={productId}
        productName={productName}
        sellingPoints={vision.sellingPoints}
        sourceCardId={sourceCardId}
        visionScene={visionScene}
      />

      {/* 9. Brief Editor Liquid Glass Modal */}
      <BriefEditorModal
        brief={brief}
        onChange={setBrief}
        onClose={() => setBriefModalOpen(false)}
        onSwitchToChat={() => {
          setBriefModalOpen(false);
          setPromptChatOpen(true);
        }}
        open={briefModalOpen && !selectedAsset}
      />
    </main>
  );
};
