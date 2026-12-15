import { isAllowedRemoteOrigin, parseFrame } from "@/components/commerce/cloud-contract";
import type { PromptChatStreamMessage } from "@/components/commerce/prompt-chat-contract";
import {
  buildPromptChatQuery,
  cleanPromptChatText,
  extractBriefDraft,
  promptChatRequestSchema,
  promptChatStreamMessageSchema,
} from "@/components/commerce/prompt-chat-contract";

const errorResponse = (error: string, status: number) => Response.json({ error }, { status });

const readAgentArtsConfig = () => {
  const base =
    process.env.AGENTARTS_PROMPT_BASE_URL?.trim() || process.env.AGENTARTS_BASE_URL?.trim() || "";
  const name = process.env.AGENTARTS_PROMPT_RUNTIME_NAME?.trim() ?? "";
  const key = process.env.AGENTARTS_PROMPT_API_KEY?.trim() ?? "";
  if (!base || !name || !key) {
    return errorResponse("提示词助手服务端配置不完整", 503);
  }
  if (
    !/^https:\/\/[a-z0-9.-]+\.huaweicloud-agentarts\.com\/?$/u.test(base) ||
    !/^managed-[a-z0-9-]+$/u.test(name)
  ) {
    return errorResponse("AgentArts 地址或运行时名称配置错误", 503);
  }
  return { base, key, name };
};

const readEvents = async function* readEvents(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done }).replaceAll("\r", "");
    const frames = buffer.split("\n\n");
    // Retain the incomplete frame between chunks, but flush it at EOF.
    buffer = done ? "" : (frames.pop() ?? "");
    for (const frame of frames) {
      const event = parseFrame(frame);
      if (event) {
        yield event;
      }
    }
    if (done) {
      return;
    }
  }
};

const resolveFinalText = (raw: string, content = "") => (content.trim().length > 0 ? content : raw);

const tryExtractBriefDraft = (text: string) => {
  try {
    return extractBriefDraft(text);
  } catch {
    return null;
  }
};

const createPromptChatStream = (body: ReadableStream<Uint8Array>, abort: AbortController) => {
  const reader = body.getReader();
  const encoder = new TextEncoder();
  const cancelReader = async () => {
    await reader.cancel().catch(() => null);
  };
  return new ReadableStream<Uint8Array>({
    cancel() {
      abort.abort();
      return cancelReader();
    },
    async start(controller) {
      const emit = (message: PromptChatStreamMessage) => {
        if (!abort.signal.aborted) {
          const line = JSON.stringify(promptChatStreamMessageSchema.parse(message));
          controller.enqueue(encoder.encode(`${line}\n`));
        }
      };
      let raw = "";
      let emittedText = "";
      const emitNewText = (text: string) => {
        // Clean the full reply so a draft tag split across deltas stays hidden.
        const cleaned = cleanPromptChatText(text);
        if (cleaned.startsWith(emittedText) && cleaned.length > emittedText.length) {
          emit({ content: cleaned.slice(emittedText.length), event_type: "text" });
          emittedText = cleaned;
        }
      };
      const finish = (finalText: string) => {
        emitNewText(finalText);
        if (finalText.trim().length === 0) {
          emit({ content: "未收到提示词助手的回复，请重试。", event_type: "error" });
          return;
        }
        const draft = tryExtractBriefDraft(finalText);
        if (draft) {
          emit({ draft, event_type: "draft" });
        }
        emit({ event_type: "done" });
      };
      try {
        emit({ content: "已连接提示词助手，正在分析你的拍摄需求…", event_type: "status" });
        for await (const event of readEvents(reader)) {
          if (event.event_type === "chat.delta") {
            raw += event.content ?? "";
            emitNewText(raw);
          } else if (event.event_type === "chat.final") {
            finish(resolveFinalText(raw, event.content));
            return;
          } else if (
            ["chat.error", "chat.ask_user_question", "chat.interrupt_result"].includes(
              event.event_type,
            )
          ) {
            emit({ content: "提示词助手未完成回复，请重试。", event_type: "error" });
            return;
          }
        }
        finish(raw);
      } catch {
        emit({ content: "调用中断或超时，请重试。", event_type: "error" });
      } finally {
        if (!abort.signal.aborted) {
          controller.close();
          await cancelReader();
        }
      }
    },
  });
};

export const POST = async (request: Request): Promise<Response> => {
  const url = new URL(request.url);
  if (!isAllowedRemoteOrigin(request)) {
    if (
      process.env.NODE_ENV !== "development" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) {
      return errorResponse("仅开放本地开发模式", 403);
    }
    const host = request.headers.get("host");
    const origin = request.headers.get("origin");
    if (
      !host ||
      !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u.test(host) ||
      host !== url.host ||
      !origin ||
      origin !== url.origin
    ) {
      return errorResponse("来源不允许", 403);
    }
  }
  const parsed = promptChatRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return errorResponse("提示词助手请求参数无效", 400);
  }

  const config = readAgentArtsConfig();
  if (config instanceof Response) {
    return config;
  }
  const { base, key, name } = config;
  const query = buildPromptChatQuery(parsed.data);
  const abort = new AbortController();
  try {
    const upstream = await fetch(
      `${base.replace(/\/$/u, "")}/runtimes/${name}/invocations/v1/chat/completions`,
      {
        body: JSON.stringify({ query }),
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "X-Hw-Agentarts-Session-Id": parsed.data.session_id,
        },
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([request.signal, abort.signal, AbortSignal.timeout(120_000)]),
      },
    );
    if (!upstream.ok || !upstream.body) {
      abort.abort();
      return errorResponse("提示词助手调用失败，请重试。", 502);
    }
    return new Response(createPromptChatStream(upstream.body, abort), {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/x-ndjson; charset=utf-8",
      },
    });
  } catch {
    return errorResponse("无法连接提示词助手或请求超时，请重试。", 502);
  }
};
