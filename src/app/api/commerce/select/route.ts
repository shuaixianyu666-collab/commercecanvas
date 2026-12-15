import {
  buildCatalogSelectionQuery,
  extractCatalogResult,
} from "@/components/commerce/catalog-result";
import type { CatalogProduct } from "@/components/commerce/catalog-result";
import {
  isAllowedRemoteOrigin,
  selectionRequest,
  parseFrame,
} from "@/components/commerce/cloud-contract";

const resolveCatalogReport = (
  content: string | undefined,
  report: string,
  minPrice: number,
  maxPrice: number,
) => {
  for (const text of new Set([content, report])) {
    if (!text) {
      continue;
    }
    try {
      const { products } = extractCatalogResult(text, minPrice, maxPrice);
      return { products, text };
    } catch {
      // A final frame may contain only a summary of the streamed report.
    }
  }
  return null;
};

export const POST = async (request: Request) => {
  const url = new URL(request.url);
  if (!isAllowedRemoteOrigin(request)) {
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
  const abort = new AbortController();
  try {
    const upstream = await fetch(
      `${base.replace(/\/$/u, "")}/runtimes/${name}/invocations/v1/chat/completions`,
      {
        body: JSON.stringify({
          query: buildCatalogSelectionQuery(input.data),
        }),
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "X-Hw-Agentarts-Session-Id": `commerce-${crypto.randomUUID()}`,
        },
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([request.signal, abort.signal, AbortSignal.timeout(180_000)]),
      },
    );
    if (!upstream.ok || !upstream.body) {
      return new Response(`云端调用失败（HTTP ${upstream.status}）`, { status: 502 });
    }
    const reader = upstream.body.getReader();
    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream({
      cancel() {
        cancelled = true;
        abort.abort();
        return reader.cancel();
      },
      async start(controller) {
        const emit = (value: {
          type: string;
          text?: string;
          catalogProducts?: CatalogProduct[];
        }) => {
          if (!cancelled) {
            controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
          }
        };
        const decoder = new TextDecoder();
        let buffer = "";
        let ended = false;
        let report = "";
        try {
          emit({ text: "已连接智果，正在加载技能并执行筛选…", type: "status" });
          while (!ended) {
            const chunk = await reader.read();
            if (chunk.done) {
              break;
            }
            buffer += decoder.decode(chunk.value, { stream: true }).replaceAll("\r", "");
            let boundary = buffer.indexOf("\n\n");
            while (boundary >= 0 && !ended) {
              const event = parseFrame(buffer.slice(0, boundary));
              buffer = buffer.slice(boundary + 2);
              if (event?.event_type === "chat.delta") {
                report += event.content ?? "";
                emit({ text: event.content ?? "", type: "text" });
              }
              if (event?.event_type === "chat.final") {
                const result = resolveCatalogReport(
                  event.content,
                  report,
                  input.data.min_price,
                  input.data.max_price,
                );
                if (result) {
                  if (
                    result.text !== report &&
                    (!report.trim() ||
                      result.text
                        .replaceAll(
                          /<commerce-catalog-result>[\s\S]*?<\/commerce-catalog-result>/gu,
                          "",
                        )
                        .trim().length > 0)
                  ) {
                    emit({ text: result.text, type: "report" });
                  }
                  emit({ catalogProducts: result.products, type: "catalog_products" });
                  emit({ type: "done" });
                } else {
                  emit({
                    text: "报告已收到，但结构化选品结果校验失败；未创建商品卡片。",
                    type: "error",
                  });
                }
                ended = true;
              }
              if (
                event &&
                ["chat.error", "chat.ask_user_question", "chat.interrupt_result"].includes(
                  event.event_type,
                )
              ) {
                emit({ text: "云端未完成筛选，请到 Playground 检查调用。", type: "error" });
                ended = true;
              }
              boundary = buffer.indexOf("\n\n");
            }
          }
          if (!ended) {
            emit({ text: "连接提前结束，报告不完整。", type: "error" });
          }
        } catch {
          emit({ text: "调用中断或超时，请重试。", type: "error" });
        } finally {
          await reader.cancel().catch(() => null);
          if (!cancelled) {
            controller.close();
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
  } catch {
    return new Response("无法连接智果或请求超时，请检查服务端配置。", { status: 502 });
  }
};
