import { resolveProducts } from "./resolve-products";
import type { ResearchProduct } from "@/components/commerce/product-result";
import { selectionRequest, parseFrame } from "@/components/commerce/cloud-contract";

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
  const criteria = {
    ...input.data,
    allow_sets: true,
    category: "vase",
    currency: "USD",
    limit: 3,
    material_family: "ceramic",
    prefer_minimalist: true,
    usage: "tabletop",
  };
  const abort = new AbortController();
  try {
    const upstream = await fetch(
      `${base.replace(/\/$/u, "")}/runtimes/${name}/invocations/v1/chat/completions`,
      {
        body: JSON.stringify({
          query: `请使用 commerce-product-research 技能，创建新请求文件并实际执行 recommend_products.py，参数严格为 ${JSON.stringify(criteria)}。不得修改预算、替换技能或编造结果。中文报告真实退出码、status、商品ID、名称、历史标价、套装数量、证据、警告与来源。无匹配如实报告。这是30条Amazon Reviews 2023历史样本，不代表实时售价或市场趋势。最后必须输出唯一的 <commerce-result>{"status":"ok或no_match","product_ids":["仅填写实际脚本返回的推荐商品ID，保持顺序"],"min_price":${criteria.min_price},"max_price":${criteria.max_price},"snapshot_id":"home-kitchen-ceramic-vases-30-20261203-v1"}</commerce-result>。无匹配用空数组，执行错误不要输出该标记。`,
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
        const emit = (value: { type: string; text?: string; products?: ResearchProduct[] }) => {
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
                try {
                  const products = await resolveProducts(
                    report,
                    criteria.min_price,
                    criteria.max_price,
                  );
                  emit({ products, type: "products" });
                  emit({ type: "done" });
                } catch {
                  emit({
                    text: "报告已收到，但结构化结果或本地样本核对失败；未创建商品卡片。",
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
