import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import type { ZodType } from "zod";
import { imageBlockSchema } from "../../lib/schema";
import type { IEditorBlockImage } from "../../lib/schema";

const baseUrl = "https://40-83-89-208.sslip.io";
const request = {
  brief: "Show the vase in soft daylight.",
  product_id: "B09Z2CNHCS",
  product_name: "Ivory ceramic vase",
};
const ratioDimensions = [
  { height: 1, ratio: "1:1", width: 1 },
  { height: 2, ratio: "3:2", width: 3 },
  { height: 9, ratio: "16:9", width: 16 },
  { height: 3, ratio: "2:3", width: 2 },
  { height: 16, ratio: "9:16", width: 9 },
];
const asset = {
  aspect_ratio: "1:1",
  asset_id: "asset_test",
  final_prompt: "Ivory ceramic vase in soft daylight",
  image_url: `${baseUrl}/assets/generated/20261214/asset_test.png`,
  scene_type: "white_bg",
  source_product_id: request.product_id,
  status: "succeeded",
  used_reference_image: true,
};
const sourceCard = {
  height: 180,
  id: "source-card",
  label: request.product_name,
  width: 240,
  x: 120,
  y: 80,
};
const extractionOptions = { allowedBaseUrl: baseUrl, expectedProductId: request.product_id };

type VisionResult = typeof asset & { error_code?: string };

interface VisionContract {
  buildAgentArtsVisionQuery: (
    input: typeof request & {
      aspect_ratio: string;
      scene_type: string;
      fallback_to_txt2img: boolean;
      use_sample_reference: boolean;
    },
  ) => string;
  extractVisionResult: (text: string, options: typeof extractionOptions) => VisionResult;
  makeGeneratedImageBlock: (
    input: typeof asset,
    card: typeof sourceCard,
    existingCount: number,
  ) => IEditorBlockImage;
  resolveSampleReferenceImage: (productId?: string, base?: string) => string | undefined;
  visionGenerateRequestSchema: Pick<ZodType, "safeParse">;
}

const loadVisionContract = async (): Promise<VisionContract> => {
  // Keep Wave 0 loadable; the missing implementation fails inside each test.
  const target = new URL("vision-contract.ts", import.meta.url);
  assert.ok(existsSync(target), "Wave 1 must implement vision-contract.ts");
  const contract: VisionContract = await import(target.href);
  return contract;
};

const frame = (body: string): string => `<commerce-vision-result>${body}</commerce-vision-result>`;
const withReport = (result: VisionResult): string =>
  `Vision report\n${frame(JSON.stringify(result))}\nEnd of report`;

test("TC-01: accepts valid requests and fills generation defaults", async () => {
  const { visionGenerateRequestSchema } = await loadVisionContract();
  const result = visionGenerateRequestSchema.safeParse(request);
  assert.ok(result.success);
  assert.partialDeepStrictEqual(result.data, {
    ...request,
    aspect_ratio: "1:1",
    fallback_to_txt2img: true,
    scene_type: "white_bg",
    use_sample_reference: true,
  });
  const explicit = {
    ...request,
    aspect_ratio: "3:2",
    brief: "a".repeat(5000),
    fallback_to_txt2img: false,
    reference_image_url: asset.image_url,
    scene_type: "white_bg",
    use_sample_reference: false,
  };
  const boundary = visionGenerateRequestSchema.safeParse(explicit);
  assert.ok(boundary.success);
  assert.partialDeepStrictEqual(boundary.data, explicit);
});

test("TC-02: rejects blank, oversized, and unsupported request fields", async () => {
  const { visionGenerateRequestSchema } = await loadVisionContract();
  for (const [name, fields] of Object.entries({
    "blank brief": { brief: " \t\n" },
    "blank product ID": { product_id: " \t\n" },
    "blank product name": { product_name: " \t\n" },
    "oversized brief": { brief: "a".repeat(5001) },
    "unsupported aspect ratio": { aspect_ratio: "4:3" },
    "unsupported scene": { scene_type: "unknown_scene" },
  })) {
    assert.equal(
      visionGenerateRequestSchema.safeParse({ ...request, ...fields }).success,
      false,
      name,
    );
  }
});

test("TC-03: resolves known sample SKUs and leaves unknown SKUs unset", async () => {
  const { resolveSampleReferenceImage } = await loadVisionContract();
  assert.equal(
    resolveSampleReferenceImage("B09Z2CNHCS"),
    `${baseUrl}/assets/generated/20261214/asset_df59817f9bb1467fa8099448c2079623.png`,
  );
  assert.equal(
    resolveSampleReferenceImage("B0982NMFNY"),
    `${baseUrl}/assets/generated/20261214/asset_62161846b88b4ee4a49308153f27069a.png`,
  );
  assert.equal(resolveSampleReferenceImage("DEMO-001"), undefined);
  assert.equal(resolveSampleReferenceImage(), undefined);
});

test("TC-04: extracts success with a reference image or a fallback warning", async () => {
  const { extractVisionResult } = await loadVisionContract();
  const fallback = { ...asset, error_code: "REF_IMAGE_FALLBACK", used_reference_image: false };
  for (const expected of [asset, fallback]) {
    assert.partialDeepStrictEqual(
      extractVisionResult(withReport(expected), extractionOptions),
      expected,
    );
  }
});

test("TC-05: extracts provider failure without an image URL", async () => {
  const { extractVisionResult } = await loadVisionContract();
  const failure = {
    ...asset,
    asset_id: "",
    error_code: "PROVIDER_TIMEOUT",
    image_url: "",
    status: "failed",
    used_reference_image: false,
  };
  assert.partialDeepStrictEqual(extractVisionResult(withReport(failure), extractionOptions), {
    error_code: failure.error_code,
    image_url: failure.image_url,
    status: failure.status,
  });
});

test("TC-06: rejects malformed frames, mismatched products, and unsafe image URLs", async () => {
  const { extractVisionResult } = await loadVisionContract();
  const validFrame = withReport(asset);
  const invalidFrames = {
    "duplicate tags": `${validFrame}\n${validFrame}`,
    "invalid JSON": frame("{broken:"),
    "mismatched product": withReport({ ...asset, source_product_id: "OTHER-SKU" }),
    "missing tag": JSON.stringify(asset),
    "unclosed tag": `<commerce-vision-result>${JSON.stringify(asset)}`,
  };
  for (const [name, text] of Object.entries(invalidFrames)) {
    assert.throws(() => extractVisionResult(text, extractionOptions), name);
  }
  const unsafeUrls = [
    "http://40-83-89-208.sslip.io/assets/generated/20261214/a.png",
    "https://evil.example/a.png",
    "https://evil.example/assets/generated/20261214/a.png",
    `${baseUrl}/assets/other/a.png`,
    `${baseUrl}/assets/generated/20261214/../a.png`,
    `${baseUrl}/assets/generated/20261214/%2e%2e/a.png`,
  ];
  for (const imageUrl of unsafeUrls) {
    assert.throws(
      () => extractVisionResult(withReport({ ...asset, image_url: imageUrl }), extractionOptions),
      `Accepted unsafe URL: ${imageUrl}`,
    );
  }
});

test("TC-07: builds schema-valid, staggered canvas images in all five ratios", async () => {
  const { makeGeneratedImageBlock } = await loadVisionContract();
  for (const { height, ratio, width } of ratioDimensions) {
    const input = { ...asset, aspect_ratio: ratio };
    const first = imageBlockSchema.parse(makeGeneratedImageBlock(input, sourceCard, 0));
    const repeated = imageBlockSchema.parse(makeGeneratedImageBlock(input, sourceCard, 0));
    const next = imageBlockSchema.parse(makeGeneratedImageBlock(input, sourceCard, 1));
    for (const block of [first, next]) {
      assert.equal(block.type, "image", ratio);
      assert.equal(block.url, input.image_url, ratio);
      assert.equal(block.prompt, input.final_prompt, ratio);
      assert.ok(block.x >= sourceCard.x + sourceCard.width, ratio);
      assert.ok(block.width > 0 && block.height > 0, ratio);
      assert.ok(Math.abs(block.width - (block.height * width) / height) <= 1, ratio);
    }
    assert.deepEqual(
      [first.x, first.y, first.width, first.height],
      [repeated.x, repeated.y, repeated.width, repeated.height],
      ratio,
    );
    assert.notDeepEqual([first.x, first.y], [next.x, next.y], ratio);
  }
});

test("TC-08: includes the vision workflow, result tag, and request parameters in the query", async () => {
  const { buildAgentArtsVisionQuery } = await loadVisionContract();
  const input = { ...request, aspect_ratio: "3:2", scene_type: "white_bg" };
  const query = buildAgentArtsVisionQuery({
    ...input,
    fallback_to_txt2img: true,
    use_sample_reference: true,
  });
  for (const required of [
    "image-generation",
    "commercecanvas-vision",
    "submit_image_generation_task",
    "get_image_generation_task",
    "generate_commerce_image",
    "<commerce-vision-result>",
    ...Object.keys(input),
    ...Object.values(input),
  ]) {
    assert.ok(query.includes(required), `Missing query fragment: ${required}`);
  }
});

test("TC-09: maps frontend scene types to MCP gateway enum and normalizes returned MCP scenes", async () => {
  const { buildAgentArtsVisionQuery, extractVisionResult } = await loadVisionContract();
  const pairs: [string, string][] = [
    ["white_bg", "white_bg"],
    ["studio_lifestyle", "lifestyle"],
    ["detail_closeup", "detail_banner"],
    ["promo_poster", "social_poster"],
  ];
  for (const [frontendScene, mcpScene] of pairs) {
    const query = buildAgentArtsVisionQuery({
      ...request,
      aspect_ratio: "3:2",
      fallback_to_txt2img: true,
      scene_type: frontendScene,
      use_sample_reference: false,
    });
    assert.ok(
      query.includes(`"scene_type":"${mcpScene}"`),
      `Expected MCP scene_type ${mcpScene} for ${frontendScene}`,
    );
    const extracted = extractVisionResult(
      withReport({ ...asset, scene_type: mcpScene }),
      extractionOptions,
    );
    assert.equal(extracted.scene_type, frontendScene);
  }
});
