import { z } from "zod";

const evidence = z.array(z.object({ field: z.string(), text: z.string() }));
export const productSchema = z.object({
  currency: z.literal("USD"),
  data_mode: z.literal("historical_dataset"),
  image_usage: z.literal("not_verified"),
  material_evidence: evidence,
  minimalist_evidence: evidence,
  name: z.string(),
  price: z.number().finite().nonnegative(),
  price_type: z.literal("historical_listing_price"),
  product_id: z.string(),
  quality_flags: z.array(z.string()),
  sale_unit: z.enum(["single", "set", "not_verified"]),
  set_count_from_title: z.number().int().positive().nullable(),
  source: z.object({
    dataset: z.literal("Amazon Reviews 2023"),
    file: z.string(),
    line: z.number().int().positive(),
  }),
  tabletop_evidence: evidence,
});
export type ResearchProduct = z.infer<typeof productSchema>;
export const cloudResultSchema = z
  .object({
    max_price: z.number(),
    min_price: z.number(),
    product_ids: z.array(z.string()).max(3),
    snapshot_id: z.literal("home-kitchen-ceramic-vases-30-20261203-v1"),
    status: z.enum(["ok", "no_match"]),
  })
  .strict();

export const extractResult = (report: string, minimum: number, maximum: number) => {
  const parts = report.split("<commerce-result>");
  if (parts.length !== 2) {
    throw new Error("缺少唯一的结构化结果，未创建商品卡片");
  }
  const result = cloudResultSchema.parse(JSON.parse(parts[1].split("</commerce-result>")[0]));
  if (
    !parts[1].includes("</commerce-result>") ||
    result.min_price !== minimum ||
    result.max_price !== maximum ||
    new Set(result.product_ids).size !== result.product_ids.length ||
    (result.status === "no_match") !== (result.product_ids.length === 0)
  ) {
    throw new Error("云端结果与请求不一致，未创建商品卡片");
  }
  return result;
};

export const saleDescription = (product: ResearchProduct) => {
  if (product.sale_unit === "set") {
    return `套装：${product.set_count_from_title ?? "数量未确认"} 件，标价为整套价`;
  }
  return product.sale_unit === "single" ? "销售单位：单件" : "销售件数未确认";
};
export const productText = (product: ResearchProduct) =>
  [
    product.name,
    product.product_id,
    `USD ${product.price.toFixed(2)} · 历史标价（非实时）`,
    saleDescription(product),
    `材质证据：${product.material_evidence.map((item) => `${item.field}: ${item.text}`).join("；")}`,
    `桌面证据：${product.tabletop_evidence.map((item) => `${item.field}: ${item.text}`).join("；")}`,
    product.minimalist_evidence.length
      ? `简约证据：${product.minimalist_evidence.map((item) => `${item.field}: ${item.text}`).join("；")}`
      : "简约风格未确认",
    `数据警告：${product.quality_flags.join("；") || "无额外字段警告"}`,
    `${product.source.dataset} / ${product.source.file} 第 ${product.source.line} 行`,
    "30条历史样本，不代表实时售价、销量、利润或配送资格。图片使用权限未确认。",
  ].join("\n\n");
