import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveProducts } from "./resolve-products";

const report = (id: string) =>
  `<commerce-result>${JSON.stringify({ max_price: 40, min_price: 15, product_ids: [id], snapshot_id: "home-kitchen-ceramic-vases-30-20261203-v1", status: "ok" })}</commerce-result>`;
test(
  "looks up selected product facts from pinned catalog and rejects unknown or out-of-budget IDs",
  {
    skip:
      !existsSync("skills/commerce-product-research-v111/assets/products.json") &&
      "team catalog not installed",
  },
  async () => {
    const products = await resolveProducts(report("B09Z2CNHCS"), 15, 40);
    assert.equal(products[0].price, 32.99);
    assert.equal(products[0].sale_unit, "set");
    assert.equal(products[0].set_count_from_title, 2);
    await assert.rejects(resolveProducts(report("FAKE-ID"), 15, 40));
    await assert.rejects(resolveProducts(report("B07WWH4TXH"), 15, 40));
  },
);
