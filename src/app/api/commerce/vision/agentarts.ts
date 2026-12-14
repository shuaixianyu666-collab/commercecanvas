import { z } from "zod";
import { decodeAgentEvent } from "../select/agentarts-events";
import type { visionRequestSchema } from "./vision-contract";

type AgentartsResult = { error: string; status: 502 | 503 } | { report: string; status: 200 };

const agentartsFrameSchema = z.object({
  content: z.string().optional(),
  event_type: z.string(),
});

type VisionFrame = { content: string; kind: "complete" | "delta" } | { kind: "error" | "ignore" };

const decodeVisionFrame = (data: string): VisionFrame => {
  const decoded = decodeAgentEvent(data);
  if (decoded.kind === "chunk") {
    return { content: decoded.delta, kind: "delta" };
  }
  if (decoded.kind === "complete") {
    return { content: decoded.content, kind: "complete" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return { kind: "ignore" };
  }
  const event = agentartsFrameSchema.safeParse(parsed);
  if (!event.success) {
    return { kind: "ignore" };
  }
  if (event.data.event_type === "chat.delta") {
    return { content: event.data.content ?? "", kind: "delta" };
  }
  if (event.data.event_type === "chat.final") {
    return { content: event.data.content ?? "", kind: "complete" };
  }
  if (
    ["chat.error", "chat.ask_user_question", "chat.interrupt_result"].includes(
      event.data.event_type,
    )
  ) {
    return { kind: "error" };
  }
  return { kind: "ignore" };
};

const getAgentartsConfig = () => {
  const base = process.env.AGENTARTS_BASE_URL;
  const runtime = process.env.AGENTARTS_RUNTIME_NAME;
  const key = process.env.AGENTARTS_API_KEY;
  if (
    !base ||
    !runtime ||
    !key ||
    !/^https:\/\/[a-z0-9.-]+\.huaweicloud-agentarts\.com\/?$/u.test(base) ||
    !/^managed-[a-z0-9-]+$/u.test(runtime)
  ) {
    return null;
  }
  return { base: base.replace(/\/$/u, ""), key, runtime };
};

const promptForSubmit = (input: z.infer<typeof visionRequestSchema>) =>
  `请使用云端当前实际挂载的 image-generation 能力，为一个 CommerceCanvas 模拟目录商品提交一次营销图任务。优先调用已挂载的异步工具 submit_image_generation_task；如果云端没有挂载该工具，则调用云端实际可用的 generate_commerce_image。严禁直接调用视觉服务 HTTP API，不要调用其他 Skill。参数为 ${JSON.stringify({ ...input, fallback_to_txt2img: true, prompt_mode: "structured" })}。提交后不要在本轮重复提交。若工具返回 running，原样返回任务编号，不要在本轮轮询。最终只返回一个 <vision-result>JSON</vision-result> 标记，标记内为 MCP 工具的原始单个结果对象，必须保留 status、task_id、asset_id、image_url、source_product_id、provider、model、scene_type、aspect_ratio、size、prompt_mode、used_reference_image、reference_image_resolved_url、error_code、error_message、error_msg、latency_ms、created_at、updated_at。不得声称已生成，除非工具结果 status=succeeded 且 image_url 非空。`;

const promptForPoll = (taskId: string, productId: string) =>
  `请只查询已有的视觉 MCP 生图任务，不要重新提交或生成。只能调用已挂载的 get_image_generation_task，参数为 ${JSON.stringify({ task_id: taskId })}。最终只返回一个 <vision-result>JSON</vision-result> 标记，标记内为该工具返回的原始单个结果对象，保留 status、task_id、asset_id、image_url、source_product_id、provider、model、scene_type、aspect_ratio、size、prompt_mode、used_reference_image、reference_image_resolved_url、error_code、error_message、error_msg、latency_ms、created_at、updated_at。商品 ID 必须仍为 ${productId}，任务 ID 必须仍为 ${taskId}。`;

export const invokeVisionAgent = async (
  prompt: string,
  signal: AbortSignal,
): Promise<AgentartsResult> => {
  const config = getAgentartsConfig();
  if (!config) {
    return { error: "请配置 AgentArts 服务端环境变量并重启。", status: 503 };
  }
  const upstream = await fetch(
    `${config.base}/runtimes/${config.runtime}/invocations/v1/chat/completions`,
    {
      body: JSON.stringify({ query: prompt }),
      headers: {
        Accept: "text/event-stream",
        Authorization: `Bearer ${config.key}`,
        "Content-Type": "application/json",
        "X-Hw-Agentarts-Session-Id": `commerce-vision-${crypto.randomUUID()}`,
      },
      method: "POST",
      redirect: "error",
      signal,
    },
  );
  if (!upstream.ok || !upstream.body) {
    return { error: `AgentArts 主控调用失败（HTTP ${upstream.status}）。`, status: 502 };
  }
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let deltas = "";
  let finalContent = "";
  let completed = false;
  while (!completed) {
    const chunk = await reader.read();
    if (chunk.done) {
      break;
    }
    buffer += decoder.decode(chunk.value, { stream: true }).replaceAll("\r", "");
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0 && !completed) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const data = frame
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (data && data !== "[DONE]") {
        const decoded = decodeVisionFrame(data);
        if (decoded.kind === "delta") {
          deltas += decoded.content;
        } else if (decoded.kind === "complete") {
          finalContent = decoded.content;
          completed = true;
        } else if (decoded.kind === "error") {
          await reader.cancel().catch(() => null);
          return { error: "AgentArts 未完成图片任务，请检查主控运行记录。", status: 502 };
        }
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
  await reader.cancel().catch(() => null);
  if (!completed) {
    return { error: "AgentArts 连接提前结束，图片任务结果待核对。", status: 502 };
  }
  return {
    report: finalContent.startsWith(deltas) ? finalContent : `${deltas}${finalContent}`,
    status: 200,
  };
};

export { promptForPoll, promptForSubmit };
