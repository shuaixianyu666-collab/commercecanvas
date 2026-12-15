import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { selectionRequest } from "./cloud-contract";
import { blankTemplate, draftSchema } from "./model";
import { buildAgentArtsVisionQuery, visionGenerateRequestSchema } from "./vision-contract";

const catalogVersion = "2026.12.0";
const minPrice = 15.5;
const maxPrice = 40;

const product = {
  availability: "in_stock",
  category: "Commuter bags",
  currency: "USD",
  display_label: "Everyday carry pick",
  name: "Harbor commuter backpack",
  price: 24.75,
  product_id: "SIM-001",
  selling_points: ["Padded laptop sleeve", "Water-resistant outer fabric"],
  source_ref: "catalog:SIM-001",
  summary: "A compact backpack for train and bike commutes.",
};
const lowerBoundary = { ...product, price: minPrice, product_id: "SIM-002" };
const upperBoundary = { ...product, price: maxPrice, product_id: "SIM-003" };
const selection = { max_price: maxPrice, min_price: minPrice, query: "commuter backpack" };

interface CatalogResult {
  catalog_version: string;
  products: (typeof product)[];
  status: string;
}

interface CatalogModule {
  buildCatalogSelectionQuery: (request: typeof selection) => string;
  catalogProductText: (item: typeof product) => string;
  extractCatalogResult: (text: string, minimum: number, maximum: number) => CatalogResult;
}

const loadCatalogModule = async (): Promise<CatalogModule> => {
  // Resolve at runtime so the Wave 0 test file loads even before the module exists.
  const target = new URL("catalog-result.ts", import.meta.url);
  assert.ok(existsSync(target), "Wave 1 must implement catalog-result.ts");
  const catalog: CatalogModule = await import(target.href);
  for (const [name, fn] of Object.entries({
    buildCatalogSelectionQuery: catalog.buildCatalogSelectionQuery,
    catalogProductText: catalog.catalogProductText,
    extractCatalogResult: catalog.extractCatalogResult,
  })) {
    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Check dynamic exports before testing behavior, so a missing extractor cannot satisfy assert.throws.
    assert.equal(typeof fn, "function", `Expected ${name} export`);
  }
  return catalog;
};

const okResult = (products: (typeof product)[]) => ({
  catalog_version: catalogVersion,
  products,
  status: "ok",
});
const tagResult = (body: string) => `<commerce-catalog-result>${body}</commerce-catalog-result>`;
const report = (result: CatalogResult) => tagResult(JSON.stringify(result));

const budget = { max_price: 50, min_price: 10 };

test("TC-C01: defaults an omitted selection query to 花瓶", () => {
  const parsed = selectionRequest.safeParse(budget);
  assert.ok(parsed.success);
  assert.partialDeepStrictEqual(parsed.data, { query: "花瓶" });
});

test("TC-C01: accepts Chinese and English selection queries and trims whitespace", () => {
  for (const query of ["陶瓷花瓶", "commuter backpack"]) {
    for (const input of [query, `  ${query}  `]) {
      const parsed = selectionRequest.safeParse({ ...budget, query: input });
      assert.ok(parsed.success, `Expected to accept ${JSON.stringify(input)}`);
      assert.partialDeepStrictEqual(parsed.data, { query });
    }
  }
});

test("TC-C01: rejects empty, blank, oversized and extra selection input", () => {
  for (const [description, fields] of Object.entries({
    blank: { query: "   " },
    empty: { query: "" },
    extra: { extra: 1, query: "花瓶" },
    oversized: { query: "a".repeat(161) },
  })) {
    assert.equal(selectionRequest.safeParse({ ...budget, ...fields }).success, false, description);
  }
});

test("TC-C02: extracts one to three products and preserves the complete catalog result", async () => {
  const { extractCatalogResult } = await loadCatalogModule();
  for (const products of [
    [product],
    [product, lowerBoundary],
    [product, lowerBoundary, upperBoundary],
  ]) {
    const result = okResult(products);
    const text = `Catalog research report\n${report(result)}\nEnd of report`;
    assert.deepEqual(extractCatalogResult(text, minPrice, maxPrice), result);
  }
});

test("TC-C02: extracts a no-match result with an empty product list", async () => {
  const { extractCatalogResult } = await loadCatalogModule();
  const result = { catalog_version: catalogVersion, products: [], status: "no_match" };
  assert.deepEqual(extractCatalogResult(report(result), minPrice, maxPrice), result);
});

test("TC-C03: rejects malformed or invalid catalog results", async () => {
  const { extractCatalogResult } = await loadCatalogModule();
  const validResult = okResult([product]);
  const validReport = report(validResult);
  const cases = {
    "duplicate product IDs": report(
      okResult([product, { ...lowerBoundary, product_id: product.product_id }]),
    ),
    "duplicate tags": `${validReport}\n${validReport}`,
    "invalid JSON": tagResult("{not valid JSON}"),
    "missing tag": JSON.stringify(validResult),
    "more than three products": report(
      okResult([product, lowerBoundary, upperBoundary, { ...product, product_id: "SIM-004" }]),
    ),
    "no-match result with products": report({ ...validResult, status: "no_match" }),
    "ok result without products": report(okResult([])),
    "price above maximum": report(okResult([{ ...product, price: 40.01 }])),
    "price below minimum": report(okResult([{ ...product, price: 15.49 }])),
    "unclosed tag": `<commerce-catalog-result>${JSON.stringify(validResult)}`,
    "wrong catalog version": report({ ...validResult, catalog_version: "2025.01.0" }),
  };
  for (const [description, text] of Object.entries(cases)) {
    assert.throws(() => extractCatalogResult(text, minPrice, maxPrice), description);
  }
});

test("TC-C04: renders every catalog product field in its text", async () => {
  const { catalogProductText } = await loadCatalogModule();
  const text = catalogProductText(product);
  for (const value of Object.values(product).flat()) {
    assert.ok(text.includes(String(value)), `Product text must contain ${value}`);
  }
});

test("TC-C04: builds a catalog selection query with cent budgets and a result tag", async () => {
  const { buildCatalogSelectionQuery } = await loadCatalogModule();
  const query = buildCatalogSelectionQuery(selection);
  for (const fragment of [
    selection.query,
    "commerce-catalog-research",
    "python3 -B scripts/catalog_research.py --request-file",
    "1550",
    "4000",
    '"currency":"USD"',
    '"limit":3',
    "<commerce-catalog-result>",
  ]) {
    assert.ok(query.includes(fragment), `Selection query must contain ${fragment}`);
  }
});

const visionRequest = {
  brief: "Show the backpack in soft daylight.",
  product_id: product.product_id,
  product_name: product.name,
};
const visionDetails = { category: product.category, selling_points: product.selling_points };

test("TC-C05: accepts vision requests without catalog metadata", () => {
  assert.equal(visionGenerateRequestSchema.safeParse(visionRequest).success, true);
});

test("TC-C05: preserves category and selling points in parsed vision requests", () => {
  const parsed = visionGenerateRequestSchema.safeParse({ ...visionRequest, ...visionDetails });
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data, { ...parsed.data, ...visionDetails });
});

test("TC-C05: builds a gateway vision query with catalog metadata", () => {
  const request = visionGenerateRequestSchema.parse({ ...visionRequest, ...visionDetails });
  const query = buildAgentArtsVisionQuery(request);
  for (const fragment of [
    "mcp-gateway-iam-v2",
    "python3 scripts/gateway.py call",
    "stdin",
    "image-generation",
    "commercecanvas-vision",
    "generate_commerce_image",
    "<commerce-vision-result>",
    visionDetails.category,
    ...visionDetails.selling_points,
  ]) {
    assert.ok(query.includes(fragment), `Vision query must contain ${fragment}`);
  }
});

const legacyDraft = {
  brief: "Plan a commuter backpack campaign.",
  budget: "40",
  category: "Bags",
  market: "US",
  template: blankTemplate,
  version: 1,
};

test("TC-C06: defaults missing catalog products to an empty record in legacy drafts", () => {
  const parsed = draftSchema.parse(legacyDraft);
  assert.deepEqual(parsed, { ...parsed, catalogProducts: {} });
});

test("TC-C06: preserves the complete catalog products record in new drafts", () => {
  const catalogProducts = { [product.product_id]: product };
  const parsed = draftSchema.parse({ ...legacyDraft, catalogProducts });
  assert.deepEqual(parsed, { ...parsed, catalogProducts });
});
