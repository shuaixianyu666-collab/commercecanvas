import assert from "node:assert/strict";
import { test } from "node:test";
import { extractCatalogResult, extractResult } from "./product-result";

const result = (ids: string[], status = "ok") =>
  `<commerce-result>${JSON.stringify({ max_price: 40, min_price: 15, product_ids: ids, snapshot_id: "home-kitchen-ceramic-vases-30-20261203-v1", status })}</commerce-result>`;
test("structured selection rejects inconsistent, duplicate and missing results", () => {
  assert.equal(extractResult(result(["B0982NMFNY"]), 15, 40).status, "ok");
  assert.equal(extractResult(result([], "no_match"), 15, 40).product_ids.length, 0);
  for (const report of [
    "普通报告",
    result(["A", "A"]),
    result([], "ok"),
    result(["A"], "no_match"),
    result(["A"]) + result(["A"]),
    result(["A"]).replace("</commerce-result>", ""),
  ]) {
    assert.throws(() => extractResult(report, 15, 40));
  }
  assert.throws(() => extractResult(result(["A"]), 15, 20));
});

test("catalog result preserves synthetic mode and validates returned selection conditions", () => {
  const catalogResult = {
    data: {
      has_more: true,
      limit: 3,
      offset: 0,
      products: [
        {
          attributes: [{ key: "material", unit: null, value: "stoneware" }],
          availability: "in_stock",
          category_id: "home-vase",
          category_path: ["家居", "花瓶"],
          currency: "USD",
          data_mode: "synthetic",
          name_en: "Mist White Stoneware Vase",
          name_zh: "雾白粗陶花瓶",
          price_minor: 1800,
          product_id: "SIM-HVA-001",
          sales_unit: "single",
          source_ref: "synthetic-catalog://commercecanvas/2026.12.0/SIM-HVA-001",
        },
      ],
      result_count: 1,
      total_matches: 22,
    },
    data_mode: "synthetic",
    display_label: "模拟商品 · 演示价格与库存",
    error: null,
    provenance: {
      catalog_sha256: "catalog-sha256",
      catalog_version: "2026.12.0",
      category_count: 20,
      product_count: 600,
    },
    schema_version: "1.0",
    skill_version: "1.0.0",
    status: "ok",
    tool: "catalog_research",
  };
  const parsed = extractCatalogResult(
    `结果如下。<catalog-result>${JSON.stringify(catalogResult)}</catalog-result>`,
    15,
    40,
  );
  assert.equal(parsed.data_mode, "synthetic");
  assert.equal(parsed.data.products[0]?.product_id, "SIM-HVA-001");
  assert.throws(() =>
    extractCatalogResult(
      `结果。<catalog-result>${JSON.stringify({
        ...catalogResult,
        data: {
          ...catalogResult.data,
          products: [{ ...catalogResult.data.products[0], data_mode: "historical_dataset" }],
        },
      })}</catalog-result>`,
      15,
      40,
    ),
  );
});
