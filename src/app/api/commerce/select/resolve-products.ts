import { readFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { extractResult, productSchema } from "@/components/commerce/product-result";

const catalogSchema = z.object({
  products: z.array(z.object({ product_id: z.string() }).passthrough()),
});
export const resolveProducts = async (report: string, minimum: number, maximum: number) => {
  const result = extractResult(report, minimum, maximum);
  const raw = await readFile(
    path.join(process.cwd(), "skills/commerce-product-research-v111/assets/products.json"),
    "utf-8",
  );
  if (
    createHash("sha256").update(raw).digest("hex") !==
    "b8b8ffdebedc99697be6206bc62f416ae0a7caf3917224f295f1afdfc5610afe"
  ) {
    throw new Error("本地样本版本不匹配");
  }
  const catalog = catalogSchema.parse(JSON.parse(raw));
  return result.product_ids.map((id) => {
    const product = productSchema.parse(catalog.products.find((item) => item.product_id === id));
    if (
      product.price < minimum ||
      product.price > maximum ||
      !product.material_evidence.length ||
      !product.tabletop_evidence.length
    ) {
      throw new Error("商品证据或预算核对失败");
    }
    return product;
  });
};
