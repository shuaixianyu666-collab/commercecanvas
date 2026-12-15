import { z } from "zod";
import { catalogProductSchema } from "./catalog-result";
import { productSchema } from "./product-result";
import { generatedAssetMetaSchema } from "./vision-contract";
import { templateSchema, textBlockSchema } from "@/lib/schema";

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

export const draftSchema = z.object({
  assetSourceBlocks: z.record(z.string(), z.string()).default({}),
  brief: z.string(),
  budget: z.string(),
  catalogProducts: z.record(z.string(), catalogProductSchema).default({}),
  category: z.string(),
  generatedAssets: z.record(z.string(), generatedAssetMetaSchema).default({}),
  market: z.string(),
  researchProducts: z.record(z.string(), productSchema).default({}),
  template: templateSchema,
  version: z.literal(1),
});
export const storageKey = "commercecanvas.local-draft.v1";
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

export const makeProductBlock = (
  product: (typeof demoProducts)[number],
  market: string,
  index: number,
) =>
  textBlockSchema.parse({
    background: product.color,
    color: "#233c35",
    font: { family: "Arial", weight: "400" },
    fontSize: 19,
    height: 320,
    id: `product-${product.id}`,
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
