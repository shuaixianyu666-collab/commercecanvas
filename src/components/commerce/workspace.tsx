"use client";

import { z } from "zod";
import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CircleHelp,
  Download,
  FileUp,
  Layers,
  Leaf,
  MousePointer2,
  Plus,
  Save,
  Search,
  Sparkles,
  Undo2,
  Hand,
  Type,
  RotateCcw,
} from "lucide-react";
import type { IEditorBlock } from "@/lib/schema";
import EditorCanvas from "@/components/canvas/views/editor-canvas";
import {
  initializeEditorStore,
  useEditorStore,
  selectOrderedBlocks,
} from "@/components/canvas/use-editor";
import {
  blankTemplate,
  currentIsoTimestamp,
  createLocalMarketingTask,
  demoProducts,
  draftSchema,
  filterDemoProducts,
  makeProductBlock,
  maxProjectFileSize,
  projectFileSchema,
  storageKey,
  taskDraftSchema,
} from "./model";
import "./workspace.css";
import { CloudSelection } from "./cloud-selection";
import { catalogProductPrice } from "./product-result";
import type { CatalogProduct, ResearchProduct } from "./product-result";
import { createMarketingTask } from "./marketing-task";
import { generateId } from "@/lib/id-generator";
import type { LocalImageAsset, LocalTask } from "./model";
import {
  validateVisionResult,
  visionRequestSchema,
  visionResultSchema,
} from "@/app/api/commerce/vision/vision-contract";
import type { VisionResult } from "@/app/api/commerce/vision/vision-contract";

const imageDimensions = (size: string) => {
  const match = /^(?<width>\d{2,5})x(?<height>\d{2,5})$/u.exec(size);
  const sourceWidth = Number(match?.groups?.width ?? 1024);
  const sourceHeight = Number(match?.groups?.height ?? 1024);
  const scale = Math.min(1, 900 / sourceWidth, 900 / sourceHeight);
  return {
    height: Math.max(240, Math.round(sourceHeight * scale)),
    width: Math.max(240, Math.round(sourceWidth * scale)),
  };
};

const imageAssetFromResult = (
  result: VisionResult,
  productId: string,
  taskId: string,
  canvasObjectId: string,
): LocalImageAsset => ({
  aspect_ratio: result.aspect_ratio,
  asset_id: result.asset_id,
  canvas_object_id: canvasObjectId,
  created_at: result.created_at,
  image_url: result.image_url,
  model: result.model,
  product_id: productId,
  provider: result.provider,
  scene_type: result.scene_type,
  size: result.size,
  source_product_id: result.source_product_id,
  status: "available",
  storage_key: new URL(result.image_url).pathname,
  task_id: taskId,
});

const fitCanvas = () => {
  const editor = useEditorStore.getState();
  const { containerSize, size } = editor.canvas;
  if (containerSize.width && containerSize.height) {
    editor.setStageZoom(
      Math.min(
        1,
        (containerSize.width - 60) / size.width,
        (containerSize.height - 90) / size.height,
      ),
    );
    editor.centerStage();
  }
};

const localTaskStatus = (status: VisionResult["status"]): LocalTask["status"] => {
  if (status === "succeeded" || status === "failed") {
    return status;
  }
  return "running";
};

const taskDisplay = (task: LocalTask | undefined) => {
  if (!task) {
    return {
      detail: "尚未提交生图任务。商品来自模拟目录，生成结果将作为演示素材。",
      title: "任务草稿 · 尚未提交",
    };
  }
  if (task.status === "succeeded") {
    return { detail: "图片资产已加入画布，可保存项目。", title: "生图已完成" };
  }
  if (task.status === "failed") {
    return { detail: task.error?.message ?? "任务失败，未创建图片。", title: "生图失败" };
  }
  if (task.vision_task_id) {
    return {
      detail: `视觉任务编号：${task.vision_task_id}。可查询任务状态。`,
      title: "生图任务进行中",
    };
  }
  if (task.status === "unknown") {
    return {
      detail: "请先检查 AgentArts 运行记录，确认原任务状态后再操作。",
      title: "提交状态待核对",
    };
  }
  return {
    detail: "尚未提交生图任务。商品来自模拟目录，生成结果将作为演示素材。",
    title: "任务草稿 · 尚未提交",
  };
};

const findDemoProduct = (selected: IEditorBlock | undefined) => {
  const commerce = selected?.commerce;
  if (commerce?.kind === "product" && commerce.data_mode === "demo") {
    return demoProducts.find((product) => product.id === commerce.product_id);
  }
  return demoProducts.find((product) => selected?.id === `product-${product.id}`);
};

const findResearchProduct = (
  selected: IEditorBlock | undefined,
  products: Record<string, ResearchProduct>,
) => {
  let productId: string | undefined;
  if (
    selected?.commerce?.kind === "product" &&
    selected?.commerce?.data_mode === "historical_dataset"
  ) {
    productId = selected.commerce.product_id;
  } else if (selected?.id.startsWith("research-product-")) {
    productId = selected.id.slice("research-product-".length);
  }
  if (!productId) {
    return;
  }
  return (
    products[productId] ??
    Object.values(products).find((product) => product.product_id === productId)
  );
};

const findCatalogProduct = (
  selected: IEditorBlock | undefined,
  products: Record<string, CatalogProduct>,
) => {
  if (selected?.commerce?.kind !== "product" || selected.commerce.data_mode !== "synthetic") {
    return;
  }
  return products[selected.commerce.product_id];
};

const restoreResearchProducts = (products: Record<string, ResearchProduct>) =>
  Object.fromEntries(Object.values(products).map((product) => [product.product_id, product]));

const selectedProductSource = (
  selected: IEditorBlock | undefined,
  demoProduct: (typeof demoProducts)[number] | undefined,
  catalogProduct: CatalogProduct | undefined,
) => {
  if (catalogProduct) {
    return "模拟商品 · 演示价格与库存";
  }
  if (
    selected?.commerce?.kind === "product" &&
    selected?.commerce?.data_mode === "historical_dataset"
  ) {
    return "历史样本 · 已关联原始商品证据";
  }
  if (demoProduct) {
    return "本地演示商品 · 虚构样例";
  }
  return "选择商品卡片以查看关联上下文";
};

// oxlint-disable-next-line complexity -- the workspace coordinates independent UI sections and task states.
export const CommerceWorkspace = () => {
  const [projectId, setProjectId] = useState("");
  const [projectName, setProjectName] = useState("我的创作空间");
  const [market, setMarket] = useState("美国");
  const [category, setCategory] = useState("全部品类");
  const [budget, setBudget] = useState("50");
  const [brief, setBrief] = useState("北欧自然风格，柔和日光，保留商品外观，用于电商营销展示。");
  const [searched, setSearched] = useState(false);
  const [results, setResults] = useState(demoProducts);
  const [notice, setNotice] = useState("准备就绪。先筛选演示商品，再将商品加入画布。");
  const [task, setTask] = useState("");
  const [taskKey, setTaskKey] = useState("");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [tasks, setTasks] = useState<LocalTask[]>([]);
  const [imageAssets, setImageAssets] = useState<LocalImageAsset[]>([]);
  const [visionBusy, setVisionBusy] = useState(false);
  const [researchProducts, setResearchProducts] = useState<Record<string, ResearchProduct>>({});
  const [catalogProducts, setCatalogProducts] = useState<Record<string, CatalogProduct>>({});
  const importInputRef = useRef<HTMLInputElement>(null);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const blocksById = useEditorStore((state) => state.blocksById);
  const blockOrder = useEditorStore((state) => state.blockOrder);
  const mode = useEditorStore((state) => state.canvas.mode);
  const selected = selectedIds.length === 1 ? blocksById[selectedIds[0]] : undefined;
  const selectedProduct = findDemoProduct(selected);
  const selectedResearchProduct = findResearchProduct(selected, researchProducts);
  const selectedCatalogProduct = findCatalogProduct(selected, catalogProducts);
  const researchProduct = selectedResearchProduct;
  const activeTask = tasks.find((item) => item.task_id === activeTaskId);
  const visibleTask = task && taskKey === activeTaskId ? task : "";
  const activeTaskDisplay = taskDisplay(activeTask);

  useLayoutEffect(() => {
    initializeEditorStore(blankTemplate);
  }, []);

  const ensureProjectId = () => {
    if (projectId) {
      return projectId;
    }
    const nextProjectId = generateId();
    setProjectId(nextProjectId);
    return nextProjectId;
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
    const block = makeProductBlock(product, market, editor.blockOrder.length);
    editor.addBlock(block);
    editor.setSelectedIds([block.id]);
    fitCanvas();
    setNotice(`已选择「${product.name}」。可在右侧编辑卡片或准备营销图任务。`);
  };
  const save = () => {
    try {
      const editor = useEditorStore.getState();
      const draft = draftSchema.parse({
        brief,
        budget,
        catalogProducts,
        category,
        image_assets: imageAssets,
        market,
        project_id: ensureProjectId(),
        project_name: projectName,
        researchProducts,
        tasks,
        template: {
          background: editor.canvas.background,
          blocks: selectOrderedBlocks(editor),
          size: editor.canvas.size,
        },
        version: 1,
      });
      localStorage.setItem(storageKey, JSON.stringify(draft));
      setNotice("已保存到当前浏览器。下次打开后点击“恢复草稿”。");
    } catch {
      setNotice("保存失败：浏览器存储不可用或空间不足。请导出 JSON 备份。");
    }
  };
  const restore = () => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        setNotice("当前浏览器中还没有已保存的草稿。");
        return;
      }
      const draft = draftSchema.parse(JSON.parse(raw));
      useEditorStore.getState().loadTemplate(draft.template);
      fitCanvas();
      setProjectId(draft.project_id);
      setProjectName(draft.project_name);
      setTasks(draft.tasks);
      setImageAssets(draft.image_assets);
      setResearchProducts(restoreResearchProducts(draft.researchProducts));
      setCatalogProducts(draft.catalogProducts);
      setMarket(draft.market);
      setCategory(draft.category);
      setBudget(draft.budget);
      setBrief(draft.brief);
      setTask("");
      setActiveTaskId(null);
      setSearched(false);
      setNotice("已恢复上次手动保存的画布和创作要求。");
    } catch {
      setNotice("恢复失败：草稿格式不兼容或已损坏，现有画布未被替换。");
    }
  };
  const exportProject = () => {
    try {
      const editor = useEditorStore.getState();
      const draft = draftSchema.parse({
        brief,
        budget,
        catalogProducts,
        category,
        image_assets: imageAssets,
        market,
        project_id: ensureProjectId(),
        project_name: projectName,
        researchProducts,
        tasks,
        template: {
          background: editor.canvas.background,
          blocks: selectOrderedBlocks(editor),
          size: editor.canvas.size,
        },
        version: 1,
      });
      const projectFile = projectFileSchema.parse({
        draft,
        exported_at: new Date().toISOString(),
        format: "commercecanvas-project",
        format_version: 1,
      });
      const blob = new Blob([JSON.stringify(projectFile, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${projectName.replaceAll(/[\\/:*?"<>|]/gu, "-")}.commercecanvas.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("项目文件已导出，可用于备份或迁移到另一浏览器。");
    } catch {
      setNotice("导出失败：项目内容无法通过格式校验。");
    }
  };
  const importProject = async (file: File) => {
    if (file.size > maxProjectFileSize) {
      setNotice("导入失败：项目文件超过 5 MiB 限制，当前项目未替换。");
      return;
    }
    try {
      const projectFile = projectFileSchema.parse(JSON.parse(await file.text()));
      const { draft } = projectFile;
      localStorage.setItem(storageKey, JSON.stringify(draft));
      useEditorStore.getState().loadTemplate(draft.template);
      fitCanvas();
      setProjectId(draft.project_id);
      setProjectName(draft.project_name);
      setTasks(draft.tasks);
      setImageAssets(draft.image_assets);
      setMarket(draft.market);
      setCategory(draft.category);
      setBudget(draft.budget);
      setBrief(draft.brief);
      setResearchProducts(restoreResearchProducts(draft.researchProducts));
      setCatalogProducts(draft.catalogProducts);
      setTask("");
      setActiveTaskId(null);
      setSearched(false);
      setNotice("项目文件已校验并导入，当前本机草稿已更新。");
    } catch {
      setNotice("导入失败：文件过大、格式不支持或内容损坏，当前项目未替换。");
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
        const localTask = createLocalMarketingTask({
          brief,
          canvas_object_id: selected.id,
          data_mode: "historical_dataset",
          draft,
          market,
          product_id: researchProduct.product_id,
          product_name: researchProduct.name,
          project_id: ensureProjectId(),
        });
        setTasks((previous) => [localTask, ...previous]);
        setActiveTaskId(localTask.task_id);
        setTask(JSON.stringify(draft, null, 2));
        setTaskKey(localTask.task_id);
        setNotice("已整理真实商品任务草稿；未提交智果、未调用生图。可导出 JSON 交接。");
      } catch {
        setNotice("任务草稿校验失败：请检查创作要求长度和商品上下文。");
      }
      return;
    }
    if (selectedCatalogProduct) {
      const draft = taskDraftSchema.parse({
        creative_request: { brief, market_context: market },
        data_mode: "synthetic",
        product: selectedCatalogProduct,
        status: "draft_awaiting_image_setup",
        task_type: "commerce_marketing_image",
      });
      const localTask = createLocalMarketingTask({
        brief,
        canvas_object_id: selected.id,
        data_mode: "synthetic",
        draft,
        market,
        product_id: selectedCatalogProduct.product_id,
        product_name: selectedCatalogProduct.name_zh,
        project_id: ensureProjectId(),
      });
      setTasks((previous) => [localTask, ...previous]);
      setActiveTaskId(localTask.task_id);
      setTask(JSON.stringify({ ...draft, task_id: localTask.task_id }, null, 2));
      setTaskKey(localTask.task_id);
      setNotice("已创建模拟商品的本地创作任务草稿；尚未提交，也未生成图片。");
      return;
    }
    if (selectedProduct) {
      const draft = taskDraftSchema.parse({
        brief: brief.trim(),
        data_mode: "demo",
        note: "虚构演示商品，不用于真实商品生图",
        product_name: selectedProduct.name,
        status: "draft_awaiting_image_setup",
      });
      const localTask = createLocalMarketingTask({
        brief,
        canvas_object_id: selected.id,
        data_mode: "demo",
        draft,
        market,
        product_id: selectedProduct.id,
        product_name: selectedProduct.name,
        project_id: ensureProjectId(),
      });
      setTasks((previous) => [localTask, ...previous]);
      setActiveTaskId(localTask.task_id);
      setTask(JSON.stringify({ ...draft, task_id: localTask.task_id }, null, 2));
      setTaskKey(localTask.task_id);
      setNotice("已整理演示任务，未调用生图服务。");
    }
  };

  const addVisionImage = (result: VisionResult, taskRecord: LocalTask) => {
    if (
      result.status !== "succeeded" ||
      imageAssets.some((asset) => asset.asset_id === result.asset_id)
    ) {
      return;
    }
    const asset = imageAssetFromResult(
      result,
      taskRecord.input.product_id,
      taskRecord.task_id,
      generateId(),
    );
    const canvasObjectId = asset.canvas_object_id;
    setImageAssets((previous) => [...previous, asset]);
    useEditorStore.getState().addBlock({
      commerce: {
        asset_id: result.asset_id,
        data_mode: taskRecord.input.data_mode,
        kind: "image",
        product_id: taskRecord.input.product_id,
        task_id: taskRecord.task_id,
      },
      fit: "contain",
      height: imageDimensions(result.size).height,
      id: canvasObjectId,
      label: `营销图 · ${taskRecord.input.product_name}`,
      opacity: 100,
      position: "center",
      prompt: taskRecord.input.brief,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      type: "image",
      url: result.image_url,
      visible: true,
      width: imageDimensions(result.size).width,
      x: 80 + (blockOrder.length % 3) * 340,
      y: 100 + Math.floor(blockOrder.length / 3) * 340,
    });
    const now = currentIsoTimestamp();
    setTasks((previous) =>
      previous.map((item) =>
        item.task_id === taskRecord.task_id
          ? {
              ...item,
              result: {
                draft_schema_version: "1.0",
                image_asset_ids: [result.asset_id],
                vision_task_ids: result.task_id ? [result.task_id] : [],
              },
              status: "succeeded",
              updated_at: now,
            }
          : item,
      ),
    );
    setNotice("真实生图已完成，图片资产已加入画布。请保存项目以保留结果。");
  };

  const handleVisionResponse = async (response: Response, taskRecord: LocalTask) => {
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const errorBody = z.object({ message: z.string() }).safeParse(body);
      throw new Error(errorBody.success ? errorBody.data.message : "生图请求失败。");
    }
    const result = validateVisionResult(
      visionResultSchema.parse(body),
      taskRecord.input.product_id,
      taskRecord.vision_task_id ?? undefined,
    );
    const now = currentIsoTimestamp();
    const updatedTask = {
      ...taskRecord,
      error:
        result.status === "failed"
          ? {
              code: result.error_code || "GENERATION_FAILED",
              message: result.error_message || result.error_msg || "生图失败。",
              retryable: false,
            }
          : null,
      result:
        result.status === "succeeded"
          ? {
              draft_schema_version: "1.0",
              image_asset_ids: [result.asset_id],
              vision_task_ids: result.task_id ? [result.task_id] : [],
            }
          : taskRecord.result,
      status: localTaskStatus(result.status),
      updated_at: now,
      vision_task_id: result.task_id || taskRecord.vision_task_id,
    };
    setTasks((previous) =>
      previous.map((item) => (item.task_id === taskRecord.task_id ? updatedTask : item)),
    );
    setTaskKey(taskRecord.task_id);
    setTask(
      JSON.stringify(
        {
          ...updatedTask.task_draft,
          error: updatedTask.error,
          result: updatedTask.result,
          status: updatedTask.status,
          task_id: updatedTask.task_id,
          vision_task_id: updatedTask.vision_task_id,
        },
        null,
        2,
      ),
    );
    if (result.status === "succeeded") {
      addVisionImage(result, updatedTask);
    } else if (result.status === "failed") {
      setNotice(
        `生图失败（${result.error_code || "未知错误"}）：${result.error_message || result.error_msg || "未生成图片。"}`,
      );
    } else {
      setNotice(`图片仍在生成。任务编号 ${result.task_id} 已记录，请保存项目后可继续查询原任务。`);
    }
  };

  const submitVisionTask = async () => {
    const taskRecord = activeTask;
    if (
      !taskRecord ||
      taskRecord.input.data_mode === "historical_dataset" ||
      taskRecord.input.data_mode === "demo"
    ) {
      setNotice("请先选择云端模拟目录商品并准备创作任务，再提交生图。");
      return;
    }
    const product = catalogProducts[taskRecord.input.product_id];
    if (!product) {
      setNotice("任务中的模拟商品信息不可用，请重新从模拟目录选品。");
      return;
    }
    setVisionBusy(true);
    const now = currentIsoTimestamp();
    setNotice("正在通过 AgentArts 主控提交视觉 MCP 生图任务…");
    try {
      const input = visionRequestSchema.parse({
        aspect_ratio: "3:2",
        category: product.category_path.join(" / "),
        product_id: taskRecord.input.product_id,
        product_name: taskRecord.input.product_name,
        scene_type: "lifestyle",
        selling_points: product.attributes.map(
          (attribute) => `${attribute.key}: ${attribute.value ?? "未知"}`,
        ),
        target_market: taskRecord.input.market,
        user_prompt: taskRecord.input.brief,
      });
      const response = await fetch("/api/commerce/vision/tasks", {
        body: JSON.stringify(input),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      await handleVisionResponse(response, taskRecord);
    } catch (error) {
      setTasks((previous) =>
        previous.map((item) =>
          item.task_id === taskRecord.task_id
            ? {
                ...item,
                error: {
                  code: "SUBMISSION_UNKNOWN",
                  message: error instanceof Error ? error.message : "提交状态待核对。",
                  retryable: false,
                },
                status: "unknown",
                updated_at: now,
              }
            : item,
        ),
      );
      setTaskKey(taskRecord.task_id);
      setTask(
        JSON.stringify(
          {
            ...taskRecord.task_draft,
            error: {
              code: "SUBMISSION_UNKNOWN",
              message: error instanceof Error ? error.message : "提交状态待核对。",
              retryable: false,
            },
            status: "unknown",
            task_id: taskRecord.task_id,
          },
          null,
          2,
        ),
      );
      setNotice("提交状态待核对。请先检查 AgentArts 运行记录，再决定是否重试，避免重复生图。");
    }
    setVisionBusy(false);
  };

  const pollVisionTask = async () => {
    const taskRecord = activeTask;
    if (!taskRecord?.vision_task_id) {
      setNotice("当前任务没有已保存的视觉任务编号。请勿重复提交，请检查 AgentArts 运行记录。");
      return;
    }
    setVisionBusy(true);
    try {
      const response = await fetch(
        `/api/commerce/vision/tasks/${encodeURIComponent(taskRecord.vision_task_id)}?product_id=${encodeURIComponent(taskRecord.input.product_id)}`,
        { cache: "no-store" },
      );
      await handleVisionResponse(response, taskRecord);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "查询失败，请稍后查询原任务。");
    }
    setVisionBusy(false);
  };

  return (
    <main className="commerce-app">
      <header className="cc-header">
        <div className="cc-brand">
          <span className="cc-logo">
            <Layers size={23} />
          </span>
          <div>
            <strong>商绘智界</strong>
            <span>CommerceCanvas</span>
          </div>
          <span className="cc-divider" />
          <label className="cc-project">
            <span className="sr-only">项目名称</span>
            <input
              aria-label="项目名称"
              maxLength={100}
              value={projectName}
              onChange={(event) => setProjectName(event.target.value)}
            />
            <small>本机项目</small>
          </label>
        </div>
        <div className="cc-header-actions">
          <span className="cc-offline">
            <i />
            AgentArts 云端选品
          </span>
          <button onClick={restore} type="button">
            <RotateCcw size={15} />
            恢复草稿
          </button>
          <button onClick={exportProject} type="button">
            <Download size={15} />
            导出项目
          </button>
          <button onClick={() => importInputRef.current?.click()} type="button">
            <FileUp size={15} />
            导入项目
          </button>
          <button className="cc-primary" onClick={save} type="button">
            <Save size={15} />
            保存到本机
          </button>
          <input
            accept=".json,application/json"
            aria-label="导入 CommerceCanvas 项目文件"
            hidden
            ref={importInputRef}
            type="file"
            onChange={(event) => {
              const [file] = event.currentTarget.files ?? [];
              if (file) {
                void importProject(file);
              }
              event.currentTarget.value = "";
            }}
          />
        </div>
      </header>
      <div className="cc-body">
        <aside className="cc-sidebar">
          <CloudSelection
            onProductAdded={(product) =>
              setCatalogProducts((previous) => ({
                ...previous,
                [product.product_id]: product,
              }))
            }
          />
          <div className="cc-section-label">WORKSPACE / 工作台</div>
          <h1>
            从好商品，到好创意<span>让选品与视觉创作，在一处发生。</span>
          </h1>
          <div className="cc-step">
            <span>01</span>
            <strong>发现商品</strong>
            <Search size={16} />
          </div>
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
            <Search size={16} />
            筛选演示商品
            <ArrowUpRight size={15} />
          </button>
          <div className="cc-demo-note">
            本地演示模式 · 不调用模型
            <br />
            以下为项目自建虚构样例，不代表真实市场推荐。
          </div>
          <div className="cc-results-title">
            <strong>{searched ? "筛选结果" : "示例商品库"}</strong>
            <span>{results.length} 个商品</span>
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
                <div>
                  <span className="cc-caption">{product.category} / 演示</span>
                  <h2>{product.name}</h2>
                  <p>
                    ${product.price.toFixed(2)} <small>示例价格</small>
                  </p>
                  <button type="button" onClick={() => addProduct(product)}>
                    <Plus size={13} />
                    {blockOrder.some((id) => {
                      const block = blocksById[id];
                      return (
                        block?.commerce?.kind === "product" &&
                        block.commerce.product_id === product.id
                      );
                    })
                      ? "再加一张卡片"
                      : "加入画布"}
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
            <span>
              来源：项目自建演示样例 v1
              <br />
              无真实销量、趋势或竞争评分。
            </span>
          </div>
        </aside>
        <section className="cc-center" aria-label="设计画布">
          <div className="cc-canvas-heading">
            <div>
              <span className="cc-live-dot" />
              商品策划画布 <small>{blockOrder.length} 个对象</small>
            </div>
            <button type="button" onClick={fitCanvas}>
              适应画布
            </button>
          </div>
          <div className="cc-canvas-area editor-canvas-wrapper">
            <EditorCanvas />
            {blockOrder.length === 0 && (
              <div className="cc-welcome">
                <div className="cc-welcome-mark">
                  <Leaf size={35} strokeWidth={1.2} />
                </div>
                <span className="cc-section-label">YOUR NEXT IDEA STARTS HERE</span>
                <h2>给下一个好想法，留一张画布</h2>
                <p>
                  从左侧选择一个演示商品，加入画布。
                  <br />
                  自由排版，整理卖点，再准备你的视觉创作。
                </p>
                <button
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
                  <span>01 发现商品</span>
                  <span>02 自由编排</span>
                  <span>03 准备创作</span>
                </div>
              </div>
            )}
            <div className="cc-tools">
              <button
                title="选择对象"
                aria-label="选择对象"
                aria-pressed={mode === "select"}
                onClick={() => useEditorStore.getState().setMode("select")}
                type="button"
              >
                <MousePointer2 size={18} />
              </button>
              <button
                title="平移画布"
                aria-label="平移画布"
                aria-pressed={mode === "move"}
                onClick={() => useEditorStore.getState().setMode("move")}
                type="button"
              >
                <Hand size={18} />
              </button>
              <span />
              <button
                title="添加文字"
                aria-label="添加文字"
                onClick={() => useEditorStore.getState().addTextBlock()}
                type="button"
              >
                <Type size={18} />
              </button>
              <button
                title="撤销"
                aria-label="撤销"
                onClick={() => useEditorStore.getState().handleUndo()}
                type="button"
              >
                <Undo2 size={18} />
              </button>
            </div>
          </div>
          <output className="cc-status">
            <Check size={14} />
            <span>{notice}</span>
          </output>
        </section>
        <aside className="cc-inspector">
          <div className="cc-step">
            <span>02</span>
            <strong>视觉创作</strong>
            <Sparkles size={17} />
          </div>
          <p className="cc-muted">以选中的商品为起点，让创意有据可依。</p>
          <div className="cc-selection">
            <span className="cc-section-label">当前选择</span>
            <strong>{selected?.label ?? "尚未选择商品"}</strong>
            <p>{selectedProductSource(selected, selectedProduct, selectedCatalogProduct)}</p>
            {selected?.id.startsWith("research-product-") && !researchProduct && (
              <p>这张旧卡片缺少商品详情，请重新选品并加入新的商品卡片。</p>
            )}
            {researchProduct && (
              <div className="cc-product-details">
                <p>{researchProduct.name}</p>
                <p>
                  {researchProduct.currency} {researchProduct.price.toFixed(2)} · 历史标价
                </p>
                <p>
                  来源：{researchProduct.source.dataset} / {researchProduct.source.file} 第{" "}
                  {researchProduct.source.line} 行
                </p>
                <p>图片使用权限：未确认</p>
              </div>
            )}
            {selectedCatalogProduct && (
              <div className="cc-product-details">
                <p>{selectedCatalogProduct.name_zh}</p>
                <p>{catalogProductPrice(selectedCatalogProduct)}</p>
                <p>库存：{selectedCatalogProduct.availability} · 演示值</p>
                <p>目录版本：2026.12.0 · 合成来源</p>
                <p>{selectedCatalogProduct.source_ref}</p>
              </div>
            )}
          </div>
          {activeTask && (
            <div className="cc-task-record">
              <div className="cc-task-record-heading">
                <strong>本地任务记录</strong>
                <span>{tasks.length} 条</span>
              </div>
              <div>
                <p>任务 ID：{activeTask.task_id}</p>
                <p>
                  状态：
                  {activeTask.status === "draft_awaiting_image_setup"
                    ? "待提交，等待生图配置"
                    : activeTask.status}
                </p>
                <p>请求 ID：{activeTask.request_id}</p>
                <p>
                  商品：{activeTask.input.product_name} · {activeTask.input.product_id}
                </p>
                <p>数据模式：{activeTask.input.data_mode}</p>
                <p>画布对象：{activeTask.input.canvas_object_id || "旧任务未记录"}</p>
                <p>
                  图片资产：
                  {activeTask.result?.image_asset_ids.length
                    ? activeTask.result.image_asset_ids.join("、")
                    : "尚未创建"}
                </p>
                <p>创建时间：{new Date(activeTask.created_at).toLocaleString("zh-CN")}</p>
                {activeTask.vision_task_id && <p>视觉任务 ID：{activeTask.vision_task_id}</p>}
              </div>
            </div>
          )}
          {selected?.type === "text" && (
            <>
              <label className="cc-field">
                卡片文字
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
                        useEditorStore
                          .getState()
                          .updateBlockValues(selected.id, { fontSize: value });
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
          <label className="cc-field">
            营销图创作要求
            <textarea
              rows={4}
              value={brief}
              maxLength={5000}
              onChange={(event) => setBrief(event.target.value)}
              placeholder="描述场景、风格、用途与商品保留要求…"
            />
          </label>
          <button
            className="cc-primary cc-wide"
            disabled={
              (!selectedProduct && !researchProduct && !selectedCatalogProduct) ||
              !brief.trim() ||
              brief.length > 5000
            }
            onClick={prepareTask}
            type="button"
          >
            <Sparkles size={16} />
            准备营销图任务
          </button>
          {activeTask?.status === "draft_awaiting_image_setup" && (
            <button
              className="cc-wide"
              disabled={visionBusy}
              onClick={submitVisionTask}
              type="button"
            >
              {visionBusy ? "正在提交…" : `提交「${activeTask.input.product_name}」的真实生图`}
            </button>
          )}
          {activeTask?.vision_task_id &&
            activeTask.status !== "succeeded" &&
            activeTask.status !== "failed" && (
              <button
                className="cc-wide"
                disabled={visionBusy}
                onClick={pollVisionTask}
                type="button"
              >
                {visionBusy ? "正在查询…" : "查询生图状态"}
              </button>
            )}
          <p className="cc-demo-note">
            生图由 AgentArts 主控通过云端视觉 MCP 执行。商品来自模拟目录，生成结果属于演示素材。
          </p>
          {visibleTask && (
            <output className="cc-task">
              <strong>{activeTaskDisplay.title}</strong>
              <p>
                商品：{activeTask?.input.product_name ?? selected?.label}
                <br />
                场景要求：{activeTask?.input.brief ?? brief}
                <br />
                {activeTaskDisplay.detail}
              </p>
              <a
                href={`data:application/json;charset=utf-8,${encodeURIComponent(visibleTask)}`}
                download="commerce-marketing-task.json"
              >
                导出任务 JSON
              </a>
            </output>
          )}
          <div className="cc-layer-heading">
            <Layers size={15} />
            <strong>画布对象</strong>
            <span>{blockOrder.length}</span>
          </div>
          {tasks.length > 0 && (
            <div className="cc-task-history">
              <div className="cc-layer-heading">
                <strong>任务历史</strong>
                <span>{tasks.length}</span>
              </div>
              {tasks.slice(0, 5).map((item) => (
                <button
                  className={item.task_id === activeTaskId ? "is-active" : ""}
                  key={item.task_id}
                  onClick={() => {
                    setActiveTaskId(item.task_id);
                    setTaskKey(item.task_id);
                    setTask(
                      JSON.stringify(
                        item.task_draft ? { ...item.task_draft, task_id: item.task_id } : {},
                        null,
                        2,
                      ),
                    );
                  }}
                  type="button"
                >
                  <span>{item.input.product_name}</span>
                  <small>
                    {item.status === "draft_awaiting_image_setup" ? "待提交" : item.status}
                  </small>
                </button>
              ))}
            </div>
          )}
          <div className="cc-layer-list">
            {blockOrder.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={selectedIds.includes(id)}
                onClick={() => useEditorStore.getState().setSelectedIds([id])}
              >
                <Type size={14} />
                {blocksById[id]?.label}
              </button>
            ))}
            {blockOrder.length === 0 && <p className="cc-muted">加入商品后，会显示在这里。</p>}
          </div>
          <button
            className="cc-export"
            onClick={() => useEditorStore.getState().exportToJson()}
            type="button"
          >
            <Download size={15} />
            导出画布 JSON
          </button>
        </aside>
      </div>
    </main>
  );
};
