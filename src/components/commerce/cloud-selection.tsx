"use client";
import { useRef, useState } from "react";
import { z } from "zod";
import { productSchema, productText, saleDescription } from "./product-result";
import type { ResearchProduct } from "./product-result";
import { textBlockSchema } from "@/lib/schema";
import { useEditorStore } from "@/components/canvas/use-editor";

const messageSchema = z.object({
  products: z.array(productSchema).optional(),
  text: z.string().optional(),
  type: z.string(),
});
interface SelectionActions {
  minimum: string;
  maximum: string;
  setProducts: (value: ResearchProduct[]) => void;
  setBusy: (value: boolean) => void;
  setComplete: (value: boolean) => void;
  setReport: React.Dispatch<React.SetStateAction<string>>;
  setStatus: (value: string) => void;
  abort: React.RefObject<AbortController | null>;
}
const runSelection = async ({
  minimum,
  maximum,
  setProducts,
  setBusy,
  setComplete,
  setReport,
  setStatus,
  abort,
}: SelectionActions) => {
  setProducts([]);
  setBusy(true);
  setComplete(false);
  setReport("");
  setStatus("正在连接智果…");
  const controller = new AbortController();
  abort.current = controller;
  try {
    const response = await fetch("/api/commerce/select", {
      body: JSON.stringify({ max_price: Number(maximum), min_price: Number(minimum) }),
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
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let terminal = false;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line) {
          continue;
        }
        const message = messageSchema.parse(JSON.parse(line));
        if (message.type === "text") {
          setReport((value) => value + (message.text ?? ""));
        }
        if (message.type === "status") {
          setStatus(message.text ?? "");
        }
        if (message.type === "error") {
          throw new Error(message.text ?? "云端执行失败");
        }
        if (message.type === "products") {
          setProducts(message.products ?? []);
        }
        if (message.type === "done") {
          terminal = true;
          setComplete(true);
          setStatus("云端报告已完成，请核对报告中的工具执行状态。");
        }
      }
    }
    if (!terminal) {
      throw new Error("响应未完成，请重试");
    }
  } catch (error) {
    setComplete(false);
    setProducts([]);
    const message = error instanceof Error ? error.message : "请求失败";
    setStatus(controller.signal.aborted ? "已停止，本次报告不完整" : message);
  } finally {
    setBusy(false);
    abort.current = null;
  }
};

export const CloudSelection = ({
  onProductAdded,
}: {
  onProductAdded: (product: ResearchProduct) => void;
}) => {
  const [products, setProducts] = useState<ResearchProduct[]>([]);
  const [minimum, setMinimum] = useState("15");
  const [maximum, setMaximum] = useState("40");
  const [report, setReport] = useState("");
  const [status, setStatus] = useState("陶瓷桌面花瓶 · USD · 最多3款 · 允许套装 · 简约优先");
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const run = () =>
    runSelection({
      abort,
      maximum,
      minimum,
      setBusy,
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
        label: "智果选品报告（历史样本）",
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
  const addProduct = (product: ResearchProduct) => {
    const cardText = productText(product);
    const editor = useEditorStore.getState();
    const id = `research-product-${product.product_id}`;
    if (!editor.blocksById[id]) {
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
    onProductAdded(product);
    editor.setSelectedIds([id]);
    setStatus("商品卡片已加入画布，可用页面顶部按钮保存草稿。");
  };
  return (
    <section aria-label="AgentArts 云端选品">
      <h2>智果云端选品</h2>
      <p className="cc-demo-note">
        Amazon Reviews 2023 历史样本，非实时行情。图片尚未授权，不用于生图。
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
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
        <button className="cc-primary" type="submit" disabled={busy}>
          {busy ? "云端筛选中…" : "调用智果选品"}
        </button>
        {busy && (
          <button type="button" onClick={() => abort.current?.abort()}>
            停止等待
          </button>
        )}
      </form>
      <output className="cc-demo-note">{status}</output>
      {complete && products.length === 0 && <p>当前样本没有匹配商品。</p>}
      {complete &&
        products.map((product) => (
          <article key={product.product_id} className="cc-product-card">
            <h3>{product.name}</h3>
            <p>{product.product_id}</p>
            <strong>USD {product.price.toFixed(2)} · 历史标价</strong>
            <p>{saleDescription(product)}</p>
            <p>{product.minimalist_evidence.length ? "有明确简约证据" : "简约风格未确认"}</p>
            <details>
              <summary>来源、证据与警告</summary>
              <p style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
                {productText(product)}
              </p>
            </details>
            <button type="button" className="cc-primary" onClick={() => addProduct(product)}>
              加入商品卡片
            </button>
          </article>
        ))}
      {report && (
        <details open>
          <summary>云端报告</summary>
          <pre
            style={{
              fontSize: 12,
              maxHeight: 420,
              overflow: "auto",
              overflowWrap: "anywhere",
              whiteSpace: "pre-wrap",
            }}
          >
            {report.split("<commerce-result>")[0]}
          </pre>
        </details>
      )}
      {complete && report && (
        <button type="button" className="cc-primary" onClick={addReport}>
          将报告加入画布
        </button>
      )}
      <hr />
    </section>
  );
};
