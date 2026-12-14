import { z } from "zod";
import { catalogProductSchema, productSchema } from "./product-result";
import { templateSchema, textBlockSchema } from "@/lib/schema";
import { generateId } from "@/lib/id-generator";

export const demoProducts = [
  {
    category: "家居装饰",
    color: "#e9dfcf",
    id: "DEMO-001",
    name: "极简陶瓷花瓶",
    price: 29,
    reason: "用于验证家居品类与场景图创作流程。",
    symbol: "◒",
  },
  {
    category: "配饰箱包",
    color: "#dce4d5",
    id: "DEMO-002",
    name: "帆布通勤手提袋",
    price: 19,
    reason: "用于验证材质描述与生活方式文案流程。",
    symbol: "▱",
  },
  {
    category: "家居装饰",
    color: "#ead6c7",
    id: "DEMO-003",
    name: "木质桌面收纳盒",
    price: 35,
    reason: "用于验证桌面场景与商品组合展示流程。",
    symbol: "▤",
  },
];

const taskErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  retryable: z.boolean(),
});
export const taskDraftSchema = z.object({
  brief: z.string().optional(),
  canvas_text: z.string().optional(),
  constraints: z.array(z.string()).optional(),
  creative_request: z
    .object({
      brief: z.string(),
      canvas_text: z.string().optional(),
      market_context: z.string().optional(),
      market_context_note: z.string().optional(),
    })
    .optional(),
  data_mode: z.enum(["demo", "synthetic"]).optional(),
  execution: z
    .object({
      orchestrator: z.string().optional(),
      prerequisites: z.array(z.string()).optional(),
      submitted: z.boolean(),
    })
    .optional(),
  market: z.string().optional(),
  note: z.string().optional(),
  product: catalogProductSchema.optional(),
  product_evidence: productSchema.optional(),
  product_name: z.string().optional(),
  schema_version: z.string().optional(),
  status: z.string(),
  task_id: z.string().optional(),
  task_type: z.string().optional(),
});
export const taskSchema = z.object({
  created_at: z.string().datetime(),
  error: taskErrorSchema.nullable(),
  input: z.object({
    brief: z.string(),
    canvas_object_id: z.string().default(""),
    data_mode: z.enum(["demo", "historical_dataset", "synthetic"]).default("demo"),
    market: z.string(),
    product_id: z.string(),
    product_name: z.string(),
  }),
  project_id: z.string().min(1),
  request_id: z.string().min(1),
  result: z
    .object({
      draft_schema_version: z.string(),
      image_asset_ids: z.array(z.string()),
      vision_task_ids: z.array(z.string()).default([]),
    })
    .nullable(),
  status: z.enum([
    "draft_awaiting_image_setup",
    "queued",
    "running",
    "needs_input",
    "succeeded",
    "failed",
    "unknown",
  ]),
  task_draft: taskDraftSchema.nullable().default(null),
  task_id: z.string().min(1),
  task_type: z.literal("commerce_marketing_image"),
  updated_at: z.string().datetime(),
  vision_task_id: z.string().nullable().default(null),
});
export const imageAssetSchema = z.object({
  aspect_ratio: z.string().default("1:1"),
  asset_id: z.string().min(1),
  canvas_object_id: z.string().default(""),
  created_at: z.string().datetime(),
  image_url: z.string().url().nullable(),
  model: z.string().nullable(),
  product_id: z.string().min(1),
  provider: z.string().nullable().default(null),
  scene_type: z.string().default("lifestyle"),
  size: z.string().default(""),
  source_product_id: z.string().default(""),
  status: z.enum(["pending", "available", "failed"]),
  storage_key: z.string().nullable(),
  task_id: z.string().min(1),
});
export type LocalTask = z.infer<typeof taskSchema>;
export type LocalImageAsset = z.infer<typeof imageAssetSchema>;
export const draftSchema = z.object({
  brief: z.string(),
  budget: z.string(),
  catalogProducts: z.record(z.string(), catalogProductSchema).default({}),
  category: z.string(),
  image_assets: z.array(imageAssetSchema).default([]),
  market: z.string(),
  project_id: z
    .string()
    .min(1)
    .default(() => generateId()),
  project_name: z.string().trim().min(1).max(100).default("我的创作空间"),
  researchProducts: z.record(z.string(), productSchema).default({}),
  tasks: z.array(taskSchema).default([]),
  template: templateSchema,
  version: z.literal(1),
});
export const projectFileSchema = z.object({
  draft: draftSchema,
  exported_at: z.string().datetime(),
  format: z.literal("commercecanvas-project"),
  format_version: z.literal(1),
});
export const maxProjectFileSize = 5 * 1024 * 1024;
export const storageKey = "commercecanvas.local-draft.v1";
export const currentIsoTimestamp = () => new Date().toISOString();
export const blankTemplate = {
  background: "#faf9f6",
  blocks: [],
  size: { height: 760, width: 1100 },
};

export const filterDemoProducts = (category: string, budget: number) =>
  demoProducts.filter(
    (product) =>
      (category === "全部品类" || product.category === category) && product.price <= budget,
  );

export const createLocalMarketingTask = (input: {
  brief: string;
  canvas_object_id: string;
  data_mode: "demo" | "historical_dataset" | "synthetic";
  draft: z.infer<typeof taskDraftSchema>;
  market: string;
  product_id: string;
  product_name: string;
  project_id: string;
  status?: z.infer<typeof taskSchema>["status"];
}) => {
  const now = new Date().toISOString();
  return taskSchema.parse({
    created_at: now,
    error: null,
    input: {
      brief: input.brief,
      canvas_object_id: input.canvas_object_id,
      data_mode: input.data_mode,
      market: input.market,
      product_id: input.product_id,
      product_name: input.product_name,
    },
    project_id: input.project_id,
    request_id: generateId(),
    result: null,
    status: input.status ?? "draft_awaiting_image_setup",
    task_draft: input.draft,
    task_id: generateId(),
    task_type: "commerce_marketing_image",
    updated_at: now,
    vision_task_id: null,
  });
};

export const makeProductBlock = (
  product: (typeof demoProducts)[number],
  market: string,
  index: number,
) =>
  textBlockSchema.parse({
    background: product.color,
    color: "#233c35",
    commerce: {
      data_mode: "demo",
      kind: "product",
      product_id: product.id,
    },
    font: { family: "Arial", weight: "400" },
    fontSize: 19,
    height: 320,
    id: generateId(),
    label: product.name,
    letterSpacing: 0,
    lineHeight: 30,
    opacity: 100,
    radius: { tl: 16 },
    text: `\n  ${product.name}\n\n  USD ${product.price} · 示例价格\n  目标市场：${market}\n\n  本地演示商品 · 非真实在售\n  无销量或市场趋势数据\n\n  选择此卡片，编写创作要求`,
    textAlign: "left",
    type: "text",
    visible: true,
    width: 290,
    x: 60 + (index % 3) * 330,
    y: 100 + Math.floor(index / 3) * 360,
  });
