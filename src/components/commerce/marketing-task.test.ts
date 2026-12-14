import assert from "node:assert/strict";
import { test } from "node:test";
import { createMarketingTask } from "./marketing-task";
import { blankTemplate, createLocalMarketingTask, draftSchema, taskSchema } from "./model";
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

test("local task history keeps its own draft snapshot and supports older task records", () => {
  const task = createLocalMarketingTask({
    brief: "明亮桌面场景",
    canvas_object_id: "canvas-object-01",
    data_mode: "synthetic",
    draft: {
      data_mode: "synthetic",
      product_name: "演示陶瓷花瓶",
      status: "draft_awaiting_image_setup",
    },
    market: "美国",
    product_id: "SIM-HVA-001",
    product_name: "演示陶瓷花瓶",
    project_id: "project-01",
  });
  const restored = taskSchema.parse(structuredClone(task));
  assert.equal(restored.status, "draft_awaiting_image_setup");
  assert.equal(restored.input.product_id, "SIM-HVA-001");
  assert.equal(restored.input.canvas_object_id, "canvas-object-01");
  assert.equal(restored.task_draft?.product_name, "演示陶瓷花瓶");

  const olderTask = taskSchema.parse({
    ...task,
    input: {
      brief: task.input.brief,
      market: task.input.market,
      product_id: task.input.product_id,
      product_name: task.input.product_name,
    },
    task_draft: undefined,
  });
  assert.equal(olderTask.input.canvas_object_id, "");
  assert.equal(olderTask.input.data_mode, "demo");
  assert.equal(olderTask.task_draft, null);
});
