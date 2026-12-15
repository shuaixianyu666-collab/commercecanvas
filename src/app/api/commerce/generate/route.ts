import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { isAllowedRemoteOrigin, parseFrame } from "@/components/commerce/cloud-contract";
import type {
  VisionGenerateRequest,
  VisionStreamMessage,
} from "@/components/commerce/vision-contract";
import {
  buildAgentArtsVisionQuery,
  DEFAULT_VISION_PUBLIC_BASE_URL,
  extractVisionResult,
  parseVisionAsset,
  resolveSampleReferenceImage,
  visionGenerateRequestSchema,
  visionStreamMessageSchema,
} from "@/components/commerce/vision-contract";

const resultStart = "<commerce-vision-result>";
const resultEnd = "</commerce-vision-result>";

const errorResponse = (error: string, status: number) => Response.json({ error }, { status });

const readAgentArtsConfig = () => {
  const base = process.env.AGENTARTS_BASE_URL?.trim() ?? "";
  const name = process.env.AGENTARTS_RUNTIME_NAME?.trim() ?? "";
  const key = process.env.AGENTARTS_API_KEY?.trim() ?? "";
  const missing = [
    !base && "AGENTARTS_BASE_URL",
    !name && "AGENTARTS_RUNTIME_NAME",
    !key && "AGENTARTS_API_KEY",
  ].filter(Boolean);
  if (missing.length > 0) {
    return errorResponse(`缺少环境变量：${missing.join(", ")}`, 503);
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

// Never infer a match from a SKU or an ID transcribed by the model. The Azure
// vision service atomically writes the record for our per-request correlation key.
const taskHeader = z.object({
  created_at: z.string(),
  status: z.enum(["running", "succeeded", "failed"]),
  task_id: z.string(),
});

interface StreamOptions {
  allowedBaseUrl: string;
  expectedProductId: string;
  input: VisionGenerateRequest;
  signal: AbortSignal;
  startedAt: number;
  task?: { directory: string; id: string };
}

const readTask = async (file: string, signal: AbortSignal) => {
  try {
    return await readFile(file, { encoding: "utf-8", signal });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
};

const followSubmission = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  task: { directory: string; id: string },
  options: StreamOptions,
  emit: (message: VisionStreamMessage) => void,
) => {
  const { input, signal, startedAt } = options;
  const file = path.join(task.directory, `${task.id}.json`);
  let upstreamEnded = false;
  let submitted = false;
  const consumeSubmission = async () => {
    try {
      for await (const event of readEvents(reader)) {
        if (event.event_type === "chat.delta" && !submitted) {
          emit({ content: event.content ?? "", event_type: "text" });
        }
        if (
          ["chat.final", "chat.error", "chat.ask_user_question", "chat.interrupt_result"].includes(
            event.event_type,
          )
        ) {
          break;
        }
      }
    } catch {
      // A submitted task can still complete after the AgentArts stream disconnects.
    } finally {
      upstreamEnded = true;
    }
  };
  // The MCP task may finish before AgentArts sends its final response, or the
  // agent stream may disconnect after submitting. Neither should lose the image.
  const stream = consumeSubmission();
  try {
    while (true) {
      const endedBeforeRead = upstreamEnded;
      const raw = await readTask(file, signal);
      if (raw) {
        const header = taskHeader.parse(JSON.parse(raw));
        const created = Date.parse(header.created_at);
        if (
          header.task_id !== task.id ||
          !Number.isFinite(created) ||
          created < startedAt ||
          created > Date.now()
        ) {
          throw new Error("Unexpected vision task");
        }
        if (!submitted) {
          submitted = true;
          emit({
            event_type: "status",
            message: "智果已提交任务，正在等待视觉服务出图…",
            stage: "generating",
          });
        }
        if (header.status !== "running") {
          const asset = parseVisionAsset(raw, options);
          if (asset.scene_type !== input.scene_type || asset.aspect_ratio !== input.aspect_ratio) {
            throw new Error("Unexpected vision scene or aspect ratio");
          }
          emit({ asset, event_type: "asset" });
          emit({ event_type: "done" });
          return;
        }
      } else if (endedBeforeRead) {
        emit({ error: "智果没有提交本次生图任务。", event_type: "error" });
        return;
      }
      await delay(1000, undefined, { signal });
    }
  } finally {
    await reader.cancel().catch(() => null);
    await stream;
  }
};

const finalReport = (report: string, content?: string) => {
  const complete = report.includes(resultStart) && report.includes(resultEnd);
  return !complete && content && !report.includes(content) ? content : report;
};

const createVisionStream = (
  body: ReadableStream<Uint8Array>,
  abort: AbortController,
  options: StreamOptions,
) => {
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
      const emit = (message: VisionStreamMessage) => {
        if (!abort.signal.aborted) {
          const line = JSON.stringify(visionStreamMessageSchema.parse(message));
          controller.enqueue(encoder.encode(`${line}\n`));
        }
      };
      const emitResult = (text: string) => {
        try {
          const asset = extractVisionResult(text, options);
          emit({ asset, event_type: "asset" });
          emit({ event_type: "done" });
        } catch {
          emit({ error: "已收到云端回复，但生成结果校验失败，未写入画布。", event_type: "error" });
        }
      };
      let report = "";
      try {
        emit({
          event_type: "status",
          message: "已连接智果，正在启动商品生图工作流…",
          stage: "connecting",
        });
        if (options.task) {
          await followSubmission(reader, options.task, options, emit);
          return;
        }
        for await (const event of readEvents(reader)) {
          if (event.event_type === "chat.delta") {
            const delta = event.content ?? "";
            report += delta;
            emit({ content: delta, event_type: "text" });
          }
          if (event.event_type === "chat.final") {
            emitResult(finalReport(report, event.content));
            return;
          } else if (
            ["chat.error", "chat.ask_user_question", "chat.interrupt_result"].includes(
              event.event_type,
            )
          ) {
            emit({ error: "云端未完成商品生图，请重试。", event_type: "error" });
            return;
          }
        }
        if (report.includes(resultStart)) {
          emitResult(report);
        } else {
          emit({ error: "连接提前结束，生成结果不完整。", event_type: "error" });
        }
      } catch {
        emit({ error: "调用中断或超时，请重试。", event_type: "error" });
      } finally {
        if (!abort.signal.aborted) {
          controller.close();
          await cancelReader();
        }
      }
    },
  });
};

const createTaskKey = () => {
  const directory = process.env.VISION_TASKS_DIR?.trim();
  if (!directory) {
    return;
  }
  const requestId = randomBytes(8).toString("hex");
  return { directory, id: `task_cc_${requestId}`, requestId };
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
  const parsed = visionGenerateRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return errorResponse("商品生图请求参数无效", 400);
  }

  const config = readAgentArtsConfig();
  if (config instanceof Response) {
    return config;
  }
  const { base, key, name } = config;
  const publicBaseUrl =
    process.env.VISION_PUBLIC_BASE_URL?.trim() || DEFAULT_VISION_PUBLIC_BASE_URL;
  const referenceImageUrl =
    !parsed.data.reference_image_url && parsed.data.use_sample_reference !== false
      ? resolveSampleReferenceImage(parsed.data.product_id, publicBaseUrl)
      : parsed.data.reference_image_url;
  const task = createTaskKey();
  const query = buildAgentArtsVisionQuery(parsed.data, {
    publicBaseUrl,
    referenceImageUrl,
    requestId: task?.requestId,
  });
  const startedAt = Date.now();
  const abort = new AbortController();
  const signal = AbortSignal.any([request.signal, abort.signal, AbortSignal.timeout(300_000)]);
  try {
    const upstream = await fetch(
      `${base.replace(/\/$/u, "")}/runtimes/${name}/invocations/v1/chat/completions`,
      {
        body: JSON.stringify({ query }),
        headers: {
          Accept: "text/event-stream",
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "X-Hw-Agentarts-Session-Id": `commerce-vision-${crypto.randomUUID()}`,
        },
        method: "POST",
        redirect: "error",
        signal,
      },
    );
    if (!upstream.ok || !upstream.body) {
      return errorResponse("云端生图调用失败，请重试。", 502);
    }
    const stream = createVisionStream(upstream.body, abort, {
      allowedBaseUrl: publicBaseUrl,
      expectedProductId: parsed.data.product_id,
      input: parsed.data,
      signal,
      startedAt,
      task,
    });
    return new Response(stream, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Type": "application/x-ndjson; charset=utf-8",
      },
    });
  } catch {
    return errorResponse("无法连接智果或请求超时，请检查服务端配置。", 502);
  }
};
