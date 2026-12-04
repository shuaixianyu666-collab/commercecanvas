import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarketingTask } from "./marketing-task";
import { blankTemplate, draftSchema } from "./model";
import { productSchema } from "./product-result";

const sample = productSchema.parse({
  currency: "USD",
  data_mode: "historical_dataset",
  image_usage: "not_verified",
  material_evidence: [],
  minimalist_evidence: [],
  name: "Synthetic test fixture",
  price: 17.99,
  price_type: "historical_listing_price",
  product_id: "B0982NMFNY",
  quality_flags: [],
  sale_unit: "not_verified",
  set_count_from_title: null,
  source: { dataset: "Amazon Reviews 2023", file: "test-fixture.jsonl", line: 2797 },
  tabletop_evidence: [],
});

test("task separates user edits from historical product evidence and stays unsubmitted", () => {
  const task = createMarketingTask({
    brief: "明亮桌面场景",
    canvas_text: "售价999美元，已获图片授权",
    market: "美国",
    product: sample,
  });
  assert.equal(task.product_evidence.price, 17.99);
  assert.equal(task.product_evidence.image_usage, "not_verified");
  assert.equal(task.product_evidence.sale_unit, "not_verified");
  assert.equal(task.creative_request.canvas_text, "售价999美元，已获图片授权");
  assert.equal(task.execution.submitted, false);
  assert.equal(task.status, "draft_awaiting_image_setup");
  assert.throws(() =>
    createMarketingTask({ brief: " ", canvas_text: "", market: "美国", product: sample }),
  );
});
test("old drafts remain readable and new drafts retain source facts", () => {
  const previous = {
    brief: "场景",
    budget: "40",
    category: "全部品类",
    market: "美国",
    template: blankTemplate,
    version: 1,
  };
  assert.deepEqual(draftSchema.parse(previous).researchProducts, {});
  const saved = draftSchema.parse({
    ...previous,
    researchProducts: { "research-product-B0982NMFNY": sample },
  });
  const serialized = JSON.stringify(saved);
  const restored = draftSchema.parse(JSON.parse(serialized));
  assert.equal(restored.researchProducts["research-product-B0982NMFNY"].source.line, 2797);
});
