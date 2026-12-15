"use client";
import { useRef, useState } from "react";
import { Activity, Plus } from "lucide-react";
import { z } from "zod";
import { catalogProductSchema, catalogProductText } from "./catalog-result";
import type { CatalogProduct } from "./catalog-result";
import { productSchema, productText, saleDescription } from "./product-result";
import type { ResearchProduct } from "./product-result";
import { StudioModal } from "./studio-modal";
import { textBlockSchema } from "@/lib/schema";
import { useEditorStore } from "@/components/canvas/use-editor";

const messageSchema = z.discriminatedUnion("type", [
  z.object({ text: z.string().optional(), type: z.enum(["status", "text", "error"]) }),
  z.object({ text: z.string(), type: z.literal("report") }),
  z.object({ products: z.array(productSchema).optional(), type: z.literal("products") }),
  z.object({
    catalogProducts: z.array(catalogProductSchema).optional(),
    type: z.literal("catalog_products"),
  }),
  z.object({ type: z.literal("done") }),
]);

const resultBlocks = /<(?<tag>commerce-(?:catalog-)?result)>[\s\S]*?(?:<\/\k<tag>>|$)/gu;
const resultStarts = ["<commerce-catalog-result>", "<commerce-result>"];
const cleanReport = (raw: string) => {
  const text = raw.replaceAll(resultBlocks, "");
  // The opening tag itself can be split across multiple text events.
  const tail = text.lastIndexOf("<");
  if (tail !== -1 && resultStarts.some((tag) => tag.startsWith(text.slice(tail)))) {
    return text.slice(0, tail).trim();
  }
  return text.trim();
};

const readMessages = async function* readMessages(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");
      buffer = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        if (line.trim()) {
          yield messageSchema.parse(JSON.parse(line));
        }
      }
      if (done) {
        return;
      }
    }
  } catch (error) {
    throw new Error("选品响应中断或格式异常，请重试。", { cause: error });
  } finally {
    await reader.cancel().catch(() => null);
    reader.releaseLock();
  }
};

interface SelectionActions {
  abort: React.RefObject<AbortController | null>;
  maximum: string;
  minimum: string;
  query: string;
  setBusy: (value: boolean) => void;
  setCatalogProducts: (value: CatalogProduct[]) => void;
  setComplete: (value: boolean) => void;
  setProducts: (value: ResearchProduct[]) => void;
  setReport: (value: string) => void;
  setStatus: (value: string) => void;
}
const runSelection = async ({
  abort,
  maximum,
  minimum,
  query,
  setBusy,
  setCatalogProducts,
  setComplete,
  setProducts,
  setReport,
  setStatus,
}: SelectionActions) => {
  if (!query.trim()) {
    setStatus("请输入关键词或品类。");
    return;
  }
  setCatalogProducts([]);
  setProducts([]);
  setBusy(true);
  setComplete(false);
  setReport("");
  setStatus("正在连接智果…");
  const controller = new AbortController();
  abort.current = controller;
  try {
    const response = await fetch("/api/commerce/select", {
      body: JSON.stringify({
        max_price: Number(maximum),
        min_price: Number(minimum),
        query: query.trim(),
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    if (!response.body) {
      throw new Error("没有收到响应流");
    }
    let rawReport = "";
    for await (const message of readMessages(response.body)) {
      if (message.type === "text") {
        rawReport += message.text ?? "";
        setReport(cleanReport(rawReport));
      }
      if (message.type === "report") {
        rawReport = message.text;
        setReport(cleanReport(rawReport));
      }
      if (message.type === "status") {
        setStatus(message.text ?? "");
      }
      if (message.type === "error") {
        throw new Error(message.text ?? "云端执行失败");
      }
      if (message.type === "catalog_products") {
        setCatalogProducts(message.catalogProducts ?? []);
      }
      if (message.type === "products") {
        setProducts(message.products ?? []);
      }
      if (message.type === "done") {
        setComplete(true);
        setStatus("云端选品已完成。");
        return;
      }
    }
    throw new Error("响应未完成，请重试");
  } catch (error) {
    setComplete(false);
    setCatalogProducts([]);
    setProducts([]);
    const message = error instanceof Error ? error.message : "请求失败";
    setStatus(controller.signal.aborted ? "已停止，本次报告不完整" : message);
  } finally {
    setBusy(false);
    abort.current = null;
  }
};

export const CloudSelection = ({
  onCatalogProductAdded,
  onProductAdded,
}: {
  onCatalogProductAdded: (product: CatalogProduct) => void;
  onProductAdded: (product: ResearchProduct) => void;
}) => {
  const [catalogProducts, setCatalogProducts] = useState<CatalogProduct[]>([]);
  const [products, setProducts] = useState<ResearchProduct[]>([]);
  const [query, setQuery] = useState("花瓶");
  const [minimum, setMinimum] = useState("15");
  const [maximum, setMaximum] = useState("40");
  const [report, setReport] = useState("");
  const [status, setStatus] = useState("支持中英文关键词，每次最多返回 3 款商品。");
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const run = () =>
    runSelection({
      abort,
      maximum,
      minimum,
      query,
      setBusy,
      setCatalogProducts,
      setComplete,
      setProducts,
      setReport,
      setStatus,
    });
  const addReport = () => {
    const editor = useEditorStore.getState();
    const id = `research-${crypto.randomUUID()}`;
    editor.addBlock(
      textBlockSchema.parse({
        background: "#e9dfcf",
        color: "#233c35",
        font: { family: "Arial", weight: "400" },
        fontSize: 18,
        height: Math.max(600, Math.ceil(report.length / 40) * 30),
        id,
        label: "智果选品报告",
        letterSpacing: 0,
        lineHeight: 30,
        opacity: 100,
        radius: { tl: 16 },
        text: report,
        textAlign: "left",
        type: "text",
        visible: true,
        width: 900,
        x: 60,
        y: 60,
      }),
    );
    editor.setSelectedIds([id]);
    setStatus("报告已加入画布，可用页面顶部按钮保存草稿。");
  };
  const addProduct = (product: CatalogProduct | ResearchProduct) => {
    const isCatalog = "selling_points" in product;
    const editor = useEditorStore.getState();
    const id = isCatalog
      ? `catalog-product-${product.product_id}`
      : `research-product-${product.product_id}`;
    if (isCatalog && editor.blocksById[id]) {
      editor.setSelectedIds([id]);
      setStatus("该商品卡片已在画布中，已为你选中。");
      return;
    }
    if (!editor.blocksById[id]) {
      const cardText = isCatalog ? catalogProductText(product) : productText(product);
      editor.addBlock(
        textBlockSchema.parse({
          background: "#e9dfcf",
          color: "#233c35",
          font: { family: "Arial", weight: "400" },
          fontSize: 18,
          height: Math.max(600, Math.ceil(cardText.length / 20) * 30),
          id,
          label: product.name,
          letterSpacing: 0,
          lineHeight: 30,
          opacity: 100,
          radius: { tl: 16 },
          text: cardText,
          textAlign: "left",
          type: "text",
          visible: true,
          width: 420,
          x: 60 + (editor.blockOrder.length % 2) * 460,
          y: 60 + Math.floor(editor.blockOrder.length / 2) * 800,
        }),
      );
    }
    if (isCatalog) {
      onCatalogProductAdded(product);
    } else {
      onProductAdded(product);
    }
    editor.setSelectedIds([id]);
    setStatus("商品卡片已加入画布，可用页面顶部按钮保存草稿。");
  };
  return (
    <section aria-label="AgentArts 云端选品" className="cc-cloud-selection">
      <p className="cc-demo-note">
        输入中英文关键词与美元预算，由智果 AgentArts 检索模拟商品目录（每次最多 3 款）。
      </p>
      <form
        className="cc-form-stack"
        onSubmit={async (event) => {
          event.preventDefault();
          await run();
        }}
      >
        <label className="cc-field">
          关键词 / 品类
          <input
            type="text"
            required
            maxLength={160}
            placeholder="例如：花瓶、commuter backpack"
            value={query}
            disabled={busy}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <div className="cc-inline">
          <label className="cc-field">
            最低预算（USD）
            <input
              type="number"
              min="0"
              step="0.01"
              required
              value={minimum}
              disabled={busy}
              onChange={(event) => setMinimum(event.target.value)}
            />
          </label>
          <label className="cc-field">
            最高预算（USD）
            <input
              type="number"
              min={minimum}
              step="0.01"
              required
              value={maximum}
              disabled={busy}
              onChange={(event) => setMaximum(event.target.value)}
            />
          </label>
        </div>
        <button className="cc-primary cc-wide" type="submit" disabled={busy}>
          {busy ? "智果云端筛选中…" : "调用智果选品"}
        </button>
        {busy && (
          <button
            className="cc-ghost-btn cc-wide"
            type="button"
            onClick={() => abort.current?.abort()}
          >
            停止等待
          </button>
        )}
      </form>
      <output className={busy ? "cc-busy-surface is-streaming" : "cc-busy-surface"}>
        {cleanReport(status)}
      </output>
      {complete && catalogProducts.length === 0 && products.length === 0 && (
        <p className="cc-empty-result">当前目录没有匹配商品，请尝试调整关键词或预算范围。</p>
      )}
      {complete && catalogProducts.length > 0 && (
        <div className="cc-products">
          {catalogProducts.map((product) => (
            <article key={product.product_id} className="cc-product-card">
              <div className="cc-product-card-top">
                <h3>{product.name}</h3>
                <span className="cc-price-pill">
                  {product.currency} {product.price.toFixed(2)}
                </span>
              </div>
              <div className="cc-product-meta">
                <span className="cc-meta-chip">{product.product_id}</span>
                <span className="cc-meta-chip">{product.category}</span>
                <span className="cc-meta-chip">{product.availability}</span>
              </div>
              <p>{product.summary}</p>
              {product.selling_points.length > 0 && (
                <div className="cc-product-points">
                  {product.selling_points.map((point) => (
                    <span key={point} className="cc-point-tag">
                      {point}
                    </span>
                  ))}
                </div>
              )}
              <details>
                <summary>来源与标注</summary>
                <pre>
                  {product.display_label}
                  {"\n"}
                  {product.source_ref}
                </pre>
              </details>
              <button
                type="button"
                className="cc-primary cc-wide"
                onClick={() => addProduct(product)}
              >
                加入商品卡片
              </button>
            </article>
          ))}
        </div>
      )}
      {complete && products.length > 0 && (
        <div className="cc-products">
          {products.map((product) => (
            <article key={product.product_id} className="cc-product-card">
              <div className="cc-product-card-top">
                <h3>{product.name}</h3>
                <span className="cc-price-pill">USD {product.price.toFixed(2)}</span>
              </div>
              <div className="cc-product-meta">
                <span className="cc-meta-chip">{product.product_id}</span>
                <span className="cc-meta-chip">{saleDescription(product)}</span>
              </div>
              <p>{product.minimalist_evidence.length ? "有明确简约证据" : "简约风格未确认"}</p>
              <details>
                <summary>来源、证据与警告</summary>
                <pre>{productText(product)}</pre>
              </details>
              <button
                type="button"
                className="cc-primary cc-wide"
                onClick={() => addProduct(product)}
              >
                加入商品卡片
              </button>
            </article>
          ))}
        </div>
      )}
      {(report || busy) && (
        <button
          type="button"
          className="cc-ghost-btn cc-pill-btn cc-wide is-lit"
          onClick={() => setReportModalOpen(true)}
        >
          {busy ? <span className="cc-pulse-dot" /> : <Activity size={13} />}
          <span>{busy ? "查看智果实时思考过程" : "查看智果选品报告窗口"}</span>
        </button>
      )}

      <StudioModal
        open={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        title="AgentArts 选品思考与执行报告"
        subtitle="展示云端主控智能体执行目录筛选脚本后的完整中文分析报告。"
        icon={<Activity size={18} />}
        badge={
          <span className="cc-projects-owner-pill">
            <span className={busy ? "cc-pulse-dot" : "cc-live-dot"} />
            {busy ? "云端筛选中" : "报告已就绪"}
          </span>
        }
        footer={
          <>
            <button
              type="button"
              className="cc-ghost-btn cc-pill-btn"
              onClick={() => setReportModalOpen(false)}
            >
              关闭
            </button>
            {complete && report && (
              <button
                type="button"
                className="cc-primary cc-pill-btn"
                onClick={() => {
                  addReport();
                  setReportModalOpen(false);
                }}
              >
                <Plus size={14} />
                将报告加入画布
              </button>
            )}
          </>
        }
      >
        {report ? (
          <pre className="cc-trace-pre">{report}</pre>
        ) : (
          <p className="cc-empty-result">正在等待智果返回思考与筛选内容…</p>
        )}
      </StudioModal>
    </section>
  );
};
