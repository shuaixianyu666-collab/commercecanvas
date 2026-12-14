import { z } from "zod";

const agentEventSchema = z.object({
  body: z
    .object({
      delta: z.string().optional(),
      delta_kind: z.string().optional(),
      error_message: z.string().optional(),
      message: z.string().optional(),
      result: z.object({ content: z.string().optional() }).optional(),
    })
    .optional(),
  is_final: z.boolean().optional(),
  response_kind: z.string(),
  status: z.string(),
});

const connectionEventSchema = z.object({
  event: z.string(),
  type: z.literal("event"),
});

export type DecodedAgentEvent =
  | { kind: "invalid_json" }
  | { kind: "invalid_event" }
  | { delta: string; kind: "chunk" }
  | { content: string; kind: "complete" }
  | { kind: "error"; message: string }
  | { kind: "ignore" };

export const decodeAgentEvent = (data: string): DecodedAgentEvent => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return { kind: "invalid_json" };
  }
  if (connectionEventSchema.safeParse(parsed).success) {
    return { kind: "ignore" };
  }
  const result = agentEventSchema.safeParse(parsed);
  if (!result.success) {
    return { kind: "invalid_event" };
  }
  const event = result.data;
  if (event.response_kind === "e2a.chunk" && event.body?.delta_kind === "text") {
    return { delta: event.body.delta ?? "", kind: "chunk" };
  }
  if (event.response_kind === "e2a.complete" && event.is_final === true) {
    return { content: event.body?.result?.content ?? "", kind: "complete" };
  }
  if (event.status === "failed" || event.response_kind.endsWith("error")) {
    return {
      kind: "error",
      message:
        event.body?.error_message ??
        event.body?.message ??
        "智果主控 Agent 执行失败。未创建商品卡片。",
    };
  }
  return { kind: "ignore" };
};
