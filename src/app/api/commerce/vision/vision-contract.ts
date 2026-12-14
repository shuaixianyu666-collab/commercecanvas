import { z } from "zod";

export const visionRequestSchema = z.object({
  aspect_ratio: z.enum(["1:1", "3:2", "2:3", "16:9", "9:16"]).default("1:1"),
  category: z.string().trim().max(100).default(""),
  product_id: z
    .string()
    .trim()
    .regex(/^SIM-[A-Z0-9-]+$/u),
  product_name: z.string().trim().min(1).max(300),
  scene_type: z
    .enum(["white_bg", "lifestyle", "social_poster", "detail_banner"])
    .default("lifestyle"),
  selling_points: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
  target_market: z.string().trim().max(100).default(""),
  user_prompt: z.string().trim().min(1).max(5000),
});

export const visionResultSchema = z.object({
  aspect_ratio: z.string(),
  asset_id: z.string(),
  created_at: z.string(),
  error_code: z.string().optional(),
  error_message: z.string().optional(),
  error_msg: z.string().optional(),
  image_url: z.string(),
  latency_ms: z.number().finite().nonnegative().optional(),
  model: z.string(),
  prompt_mode: z.string().optional(),
  provider: z.string(),
  reference_image_resolved_url: z.string().optional(),
  scene_type: z.string(),
  size: z.string(),
  source_product_id: z.string(),
  status: z.enum(["pending", "running", "succeeded", "failed"]),
  task_id: z.string(),
  updated_at: z.string(),
  used_reference_image: z.boolean(),
});

export type VisionResult = z.infer<typeof visionResultSchema>;

const isPublicAssetUrl = (value: string) => {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.pathname.startsWith("/assets/generated/") &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
};

export const validateVisionResult = (
  result: VisionResult,
  productId: string,
  existingTaskId?: string,
) => {
  if (
    result.source_product_id !== productId ||
    (existingTaskId !== undefined && result.task_id !== existingTaskId) ||
    ((result.status === "pending" || result.status === "running") && !result.task_id) ||
    (result.task_id !== "" && !/^task_[A-Za-z0-9_-]{1,200}$/u.test(result.task_id)) ||
    (result.status === "succeeded" && (!isPublicAssetUrl(result.image_url) || !result.asset_id)) ||
    (result.status !== "succeeded" && result.image_url !== "")
  ) {
    throw new Error("AgentArts 返回的图片任务或商品关联校验失败。");
  }
  return result;
};

export const parseVisionResult = (report: string, productId: string, existingTaskId?: string) => {
  const taggedResult = report.match(/<vision-result>(?<json>[\s\S]*?)<\/vision-result>/u);
  const fencedResult = report.match(/```(?:json)?\s*(?<json>[\s\S]*?)```/iu);
  const json = taggedResult?.groups?.json ?? fencedResult?.groups?.json ?? report.trim();
  if (!json) {
    throw new Error("AgentArts 回复中缺少 vision-result 结构化结果。");
  }
  return validateVisionResult(
    visionResultSchema.parse(JSON.parse(json)),
    productId,
    existingTaskId,
  );
};
