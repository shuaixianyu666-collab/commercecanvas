"use client";
import { useRef, useState } from "react";
import { z } from "zod";
import { catalogProductPrice, catalogProductSchema, catalogProductText } from "./product-result";
import type { CatalogProduct } from "./product-result";
import { textBlockSchema } from "@/lib/schema";
import { generateId } from "@/lib/id-generator";
import { useEditorStore } from "@/components/canvas/use-editor";

const messageSchema = z.object({
  products: z.array(catalogProductSchema).optional(),
  text: z.string().optional(),
  type: z.string(),
});
interface SelectionActions {
  minimum: string;
  maximum: string;
  setProducts: (value: CatalogProduct[]) => void;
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
  onProductAdded: (product: CatalogProduct) => void;
}) => {
  const [products, setProducts] = useState<CatalogProduct[]>([]);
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
  const addProduct = (product: CatalogProduct) => {
    const cardText = catalogProductText(product);
    const editor = useEditorStore.getState();
    const id = generateId();
    editor.addBlock(
      textBlockSchema.parse({
        background: "#e9dfcf",
        color: "#233c35",
        commerce: {
          data_mode: "synthetic",
          kind: "product",
          product_id: product.product_id,
        },
        font: { family: "Arial", weight: "400" },
        fontSize: 18,
        height: Math.max(600, Math.ceil(cardText.length / 20) * 30),
        id,
        label: product.name_zh,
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
    onProductAdded(product);
    editor.setSelectedIds([id]);
    setStatus("商品卡片已加入画布，可用页面顶部按钮保存草稿。");
  };
  return (
    <section aria-label="AgentArts 云端选品">
      <h2>智果模拟目录选品</h2>
      <p className="cc-demo-note">
        模拟商品 · 演示价格与库存。目录版本 2026.12.0，不代表真实商品或实时市场数据。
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
      {complete && products.length === 0 && <p>模拟目录中没有符合条件的商品。</p>}
      {complete &&
        products.map((product) => (
          <article key={product.product_id} className="cc-product-card">
            <h3>{product.name_zh}</h3>
            <p>{product.product_id}</p>
            <strong>{catalogProductPrice(product)}</strong>
            <p>
              {product.sales_unit === "single"
                ? "销售单位：单件（演示数据）"
                : `销售单位：${product.sales_unit}（演示数据）`}
            </p>
            <p>
              库存：
              {product.availability === "in_stock" ? "有货（演示数据）" : product.availability}
            </p>
            <details>
              <summary>演示目录属性与来源</summary>
              <p style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>
                {catalogProductText(product)}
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
            {report.split("<catalog-result>")[0]}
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
