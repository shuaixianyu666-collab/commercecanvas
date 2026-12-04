"use client";

import { useLayoutEffect, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CircleHelp,
  Download,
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
  demoProducts,
  draftSchema,
  filterDemoProducts,
  makeProductBlock,
  storageKey,
} from "./model";
import "./workspace.css";
import { CloudSelection } from "./cloud-selection";
import type { ResearchProduct } from "./product-result";
import { createMarketingTask } from "./marketing-task";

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

const taskContext = (
  selected: IEditorBlock | undefined,
  products: Record<string, ResearchProduct>,
  brief: string,
  market: string,
  task: string,
  taskKey: string,
) => {
  const researchProduct = selected ? products[selected.id] : undefined;
  const currentTaskKey = JSON.stringify([
    selected?.id,
    selected?.type === "text" ? selected.text : "",
    brief,
    market,
    researchProduct,
  ]);
  return {
    currentTaskKey,
    researchProduct,
    visibleTask: task && taskKey === currentTaskKey ? task : "",
  };
};

export const CommerceWorkspace = () => {
  const [market, setMarket] = useState("美国");
  const [category, setCategory] = useState("全部品类");
  const [budget, setBudget] = useState("50");
  const [brief, setBrief] = useState("北欧自然风格，柔和日光，保留商品外观，用于电商营销展示。");
  const [searched, setSearched] = useState(false);
  const [results, setResults] = useState(demoProducts);
  const [notice, setNotice] = useState("准备就绪。先筛选演示商品，再将商品加入画布。");
  const [task, setTask] = useState("");
  const [taskKey, setTaskKey] = useState("");
  const [researchProducts, setResearchProducts] = useState<Record<string, ResearchProduct>>({});
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const blocksById = useEditorStore((state) => state.blocksById);
  const blockOrder = useEditorStore((state) => state.blockOrder);
  const mode = useEditorStore((state) => state.canvas.mode);
  const selected = selectedIds.length === 1 ? blocksById[selectedIds[0]] : undefined;
  const selectedProduct = demoProducts.find((product) => selected?.id === `product-${product.id}`);

  const { researchProduct, currentTaskKey, visibleTask } = taskContext(
    selected,
    researchProducts,
    brief,
    market,
    task,
    taskKey,
  );

  useLayoutEffect(() => {
    initializeEditorStore(blankTemplate);
  }, []);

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
    fitCanvas();
    setNotice(`已选择「${product.name}」。可在右侧编辑卡片或准备营销图任务。`);
  };
  const save = () => {
    try {
      const editor = useEditorStore.getState();
      const draft = draftSchema.parse({
        brief,
        budget,
        category,
        market,
        researchProducts,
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
      setResearchProducts(draft.researchProducts);
      setMarket(draft.market);
      setCategory(draft.category);
      setBudget(draft.budget);
      setBrief(draft.brief);
      setTask("");
      setSearched(false);
      setNotice("已恢复上次手动保存的画布和创作要求。");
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
          <span className="cc-project">
            我的创作空间 <small>本地原型</small>
          </span>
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
          <button className="cc-primary" onClick={save} type="button">
            <Save size={15} />
            保存到本机
          </button>
        </div>
      </header>
      <div className="cc-body">
        <aside className="cc-sidebar">
          <CloudSelection
            onProductAdded={(product) =>
              setResearchProducts((previous) => ({
                ...previous,
                [`research-product-${product.product_id}`]: product,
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
            <p>
              {researchProduct ? "历史样本 · 已关联原始商品证据" : "选择左侧商品卡片以关联上下文"}
            </p>
            {selected?.id.startsWith("research-product-") && !researchProduct && (
              <p>旧卡片缺少商品元数据，请重新选品并点击加入商品卡片。</p>
            )}
          </div>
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
              (!selectedProduct && !researchProduct) || !brief.trim() || brief.length > 5000
            }
            onClick={prepareTask}
            type="button"
          >
            <Sparkles size={16} />
            准备营销图任务
          </button>
          <p className="cc-demo-note">
            仅整理任务草稿。下一阶段需要授权商品参考图与生图 Skill，由智果编排执行。
          </p>
          {visibleTask && (
            <output className="cc-task">
              <strong>任务草稿 · 尚未提交</strong>
              <p>
                商品：{selected?.label}
                <br />
                场景要求：{brief}
                <br />
                尚需授权商品参考图和生图服务。当前未提交、未生成图片。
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
