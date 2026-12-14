import { z } from "zod";
import { extractCatalogResult } from "@/components/commerce/product-result";
import type { CatalogProduct } from "@/components/commerce/product-result";
import { selectionRequest } from "@/components/commerce/cloud-contract";

const agentFrameSchema = z.object({
  content: z.string().optional(),
  error: z.unknown().optional(),
  event_type: z.string(),
});

const agentQuery = (criteria: { max_price: number; min_price: number }) => {
  const request = {
    availability_filter: ["in_stock"],
    budget: {
      currency: "USD",
      max_minor: Math.round(criteria.max_price * 100),
      min_minor: Math.round(criteria.min_price * 100),
    },
    category_id: "home-vase",
    intent: "select",
    options: { limit: 3, sort: "unspecified" },
  };
  return `请使用 commerce-catalog-research Skill，实际执行 select 请求。请求必须完全为 ${JSON.stringify(request)}，不得修改预算、类目或库存条件，也不得编造结果。该目录是 synthetic 模拟商品数据，必须保留 status、data_mode、display_label、skill_version、tool、data.products、result_count、total_matches、provenance 和 error。每个商品保留 SIM 商品 ID、中文/英文名称、类别、整数美分价格、USD、演示库存、销售单位、属性和 source_ref。最终回复中必须包含且只包含一个 <catalog-result>…</catalog-result> 标记，标记内为 Skill 实际返回的单个原始 JSON 对象，不添加 Markdown 围栏。明确这是模拟商品 · 演示价格与库存，不代表真实商品、历史样本或实时市场数据。不要调用历史商品 Skill 或生图 Skill。`;
};

export const POST = async (request: Request) => {
  const url = new URL(request.url);
  if (
    process.env.NODE_ENV !== "development" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    return new Response("仅开放本地开发模式", { status: 403 });
  }
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const localHost = host && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u.test(host);
  if (!localHost || (origin && origin !== `${url.protocol}//${host}`)) {
    return new Response("来源不允许", { status: 403 });
  }
  const input = selectionRequest.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return new Response("预算无效：最高预算不得低于最低预算", { status: 400 });
  }
  const base = process.env.AGENTARTS_BASE_URL;
  const name = process.env.AGENTARTS_RUNTIME_NAME;
  const key = process.env.AGENTARTS_API_KEY;
  if (!base || !name || !key) {
    return new Response("请配置 AgentArts 环境变量并重启", { status: 503 });
  }
  if (
    !/^https:\/\/[a-z0-9.-]+\.huaweicloud-agentarts\.com\/?$/u.test(base) ||
    !/^managed-[a-z0-9-]+$/u.test(name)
  ) {
    return new Response("云端地址配置错误", { status: 503 });
  }

  const criteria = input.data;
  const endpoint = `${base.replace(/\/$/u, "")}/runtimes/${name}/invocations/v1/chat/completions`;
  const encoder = new TextEncoder();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 180_000);
  const stream = new ReadableStream({
    cancel() {
      abort.abort();
    },
    // oxlint-disable-next-line complexity -- this stream coordinates one SSE request and its terminal outcomes.
    async start(controller) {
      let closed = false;
      let finished = false;
      let report = "";
      const emit = (value: { type: string; text?: string; products?: CatalogProduct[] }) => {
        if (!closed) {
          controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
        }
      };
      const finish = () => {
        if (!finished) {
          finished = true;
          clearTimeout(timeout);
          if (!closed) {
            closed = true;
            controller.close();
          }
        }
      };
      const fail = (message: string) => {
        emit({ text: message, type: "error" });
        finish();
      };

      emit({ text: "正在调用智果主控 Agent 执行历史样本选品…", type: "status" });
      request.signal.addEventListener(
        "abort",
        () => {
          abort.abort();
          finish();
        },
        { once: true },
      );
      try {
        const upstream = await fetch(endpoint, {
          body: JSON.stringify({ query: agentQuery(criteria) }),
          headers: {
            Accept: "text/event-stream",
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
            "X-Hw-Agentarts-Session-Id": `commerce-${crypto.randomUUID()}`,
          },
          method: "POST",
          redirect: "error",
          signal: abort.signal,
        });
        if (!upstream.ok || !upstream.body) {
          fail(`云端调用失败（HTTP ${upstream.status}）`);
          return;
        }
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let done = false;
        while (!done) {
          const chunk = await reader.read();
          if (chunk.done) {
            break;
          }
          buffer += decoder.decode(chunk.value, { stream: true }).replaceAll("\r", "");
          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0 && !done) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const eventData = frame
              .split("\n")
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trimStart())
              .join("\n");
            if (eventData && eventData !== "[DONE]") {
              let parsed: unknown;
              try {
                parsed = JSON.parse(eventData);
              } catch {
                fail("智果返回了无法解析的 SSE 消息。未创建商品卡片。");
                return;
              }
              const parsedEvent = agentFrameSchema.safeParse(parsed);
              if (!parsedEvent.success) {
                fail("智果返回格式不符合 SSE 协议。未创建商品卡片。");
                return;
              }
              const event = parsedEvent.data;
              if (event.event_type === "chat.delta") {
                const delta = event.content ?? "";
                report += delta;
                emit({ text: delta, type: "text" });
              } else if (event.event_type === "chat.final") {
                const finalReport = `${report}${event.content}`;
                if (!report && finalReport) {
                  emit({ text: finalReport, type: "text" });
                }
                try {
                  const catalogResult = extractCatalogResult(
                    finalReport,
                    criteria.min_price,
                    criteria.max_price,
                  );
                  emit({ products: catalogResult.data.products, type: "products" });
                  emit({ type: "done" });
                  done = true;
                  finish();
                } catch {
                  fail("报告已收到，但模拟目录结构或选品条件校验失败；未创建商品卡片。");
                  return;
                }
              } else if (
                ["chat.error", "chat.ask_user_question", "chat.interrupt_result"].includes(
                  event.event_type,
                )
              ) {
                fail("智果未完成选品，请检查主控运行记录和模型配置。");
                return;
              }
            }
            boundary = buffer.indexOf("\n\n");
          }
        }
        await reader.cancel().catch(() => null);
        if (!finished) {
          if (abort.signal.aborted) {
            fail("调用超时或已取消。请先核对主控运行状态再重试。");
          } else if (!done) {
            fail("连接提前结束，未收到 chat.final。任务状态待核对。");
          }
        }
      } catch {
        if (!finished) {
          fail(
            abort.signal.aborted
              ? "调用超时或已取消。请先核对主控运行状态再重试。"
              : "无法连接智果主控 Agent，请检查服务端地址和运行时配置。",
          );
        }
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/x-ndjson; charset=utf-8",
    },
  });
};
