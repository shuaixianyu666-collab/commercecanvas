import assert from "node:assert/strict";
import { test } from "node:test";
import { extractResult } from "./product-result";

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
