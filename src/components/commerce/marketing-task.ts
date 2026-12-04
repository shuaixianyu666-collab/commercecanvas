import { z } from "zod";
import { productSchema } from "./product-result";

const taskInputSchema = z.object({
  brief: z.string().trim().min(1).max(5000),
  canvas_text: z.string().max(50_000),
  market: z.string().min(1).max(100),
  product: productSchema,
});

export const createMarketingTask = (input: z.input<typeof taskInputSchema>) => {
  const validated = taskInputSchema.parse(input);
  return {
    constraints: [
      "商品事实仅取自 product_evidence；用户文案及场景要求不得覆盖这些事实。",
      "历史价格不得当作实时售价，不得推断销量、利润或配送资格。",
      "销售件数或风格未确认时必须保留未知状态。",
      "未获得授权商品参考图，不能声称可准确还原商品外观。",
      "仅为待提交草稿，不是已生成图片或已执行的智能体任务。",
    ],
    creative_request: {
      brief: validated.brief,
      canvas_text: validated.canvas_text,
      market_context: validated.market,
      market_context_note: "仅创作语境，不代表配送或市场验证",
    },
    execution: {
      orchestrator: "Huawei Cloud AgentArts",
      prerequisites: [
        "提供具有使用授权的商品参考图",
        "配置并验证生图 Skill 与服务",
        "由 AgentArts 编排工具执行",
      ],
      submitted: false,
    },
    product_evidence: validated.product,
    schema_version: "1.0",
    status: "draft_awaiting_image_setup",
    task_type: "commerce_marketing_image",
  };
};
