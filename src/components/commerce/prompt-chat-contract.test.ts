import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import type { ZodType } from "zod";
import type { SceneType } from "./vision-contract";

type PromptScene = "white_bg" | "lifestyle" | "social_poster" | "detail_banner";

interface PromptChatRequest {
  session_id: string;
  message: string;
  is_first_turn: boolean;
  current_brief?: string;
  scene_type?: PromptScene;
  product_id?: string;
  product_name?: string;
  category?: string;
  selling_points?: string[];
}

interface PromptChatContract {
  buildPromptChatQuery: (input: PromptChatRequest) => string;
  cleanPromptChatText: (raw: string) => string;
  extractBriefDraft: (text: string) => { brief: string; scene_type?: PromptScene } | null;
  mapPromptSceneToVisionScene: (scene: PromptScene) => SceneType;
  mapVisionSceneToPromptScene: (scene: SceneType) => PromptScene;
  promptChatRequestSchema: Pick<ZodType, "safeParse">;
  PROMPT_SCENE_META: object;
  promptSceneTypeSchema: Pick<ZodType, "safeParse">;
}

const loadPromptChatContract = async (): Promise<PromptChatContract> => {
  // Keep Wave 0 loadable; report missing implementation inside each test.
  const target = new URL("prompt-chat-contract.ts", import.meta.url);
  assert.ok(existsSync(target), "Wave 1 must implement prompt-chat-contract.ts");
  const contract: PromptChatContract = await import(target.href);
  return contract;
};

const firstTurn: PromptChatRequest = {
  category: "Ceramic homeware",
  current_brief: "Photograph the vase in soft daylight.",
  is_first_turn: true,
  message: "Help me refine my brief.",
  product_id: "VASE-8042",
  product_name: "Ivory ceramic vase",
  scene_type: "lifestyle",
  selling_points: ['Matte "oat" finish\nHandmade glaze'],
  session_id: "commerce-prompt-abc12345",
};
const openTag = "<commerce-brief-draft>";
const closeTag = "</commerce-brief-draft>";
const frame = (body: string): string => `${openTag}${body}${closeTag}`;

test("TC-01: validates strict first-turn and follow-up requests at the boundaries", async () => {
  const { promptChatRequestSchema } = await loadPromptChatContract();
  const first = promptChatRequestSchema.safeParse({
    ...firstTurn,
    message: ` \t${firstTurn.message}\n`,
  });
  assert.ok(first.success);
  assert.deepEqual(first.data, firstTurn);

  const followUp = {
    current_brief: "b".repeat(5000),
    is_first_turn: false,
    message: "m".repeat(2000),
    session_id: `commerce-prompt-${"A9-".repeat(21)}x`,
  };
  const boundary = promptChatRequestSchema.safeParse(followUp);
  assert.ok(boundary.success);
  assert.deepEqual(boundary.data, followUp);

  for (const [name, fields] of Object.entries({
    "blank message": { message: " \t\n" },
    "illegal session character": { session_id: "commerce-prompt-abc_2345" },
    "non-boolean turn flag": { is_first_turn: "true" },
    "oversized brief": { current_brief: "b".repeat(5001) },
    "oversized message": { message: "m".repeat(2001) },
    "session suffix too long": { session_id: `commerce-prompt-${"a".repeat(65)}` },
    "session suffix too short": { session_id: "commerce-prompt-abc1234" },
    "unknown field": { extra: true },
    "unsupported scene": { scene_type: "studio_lifestyle" },
    "wrong session prefix": { session_id: "commerce-vision-abc12345" },
  })) {
    assert.equal(
      promptChatRequestSchema.safeParse({ ...firstTurn, ...fields }).success,
      false,
      name,
    );
  }
});

test("TC-02: isolates first-turn product JSON and wraps follow-up messages without replaying it", async () => {
  const { buildPromptChatQuery } = await loadPromptChatContract();
  const query = buildPromptChatQuery(firstTurn);
  const productContext = {
    category: firstTurn.category,
    product_id: firstTurn.product_id,
    product_name: firstTurn.product_name,
    selling_points: firstTurn.selling_points,
  };
  for (const key of Object.keys(productContext)) {
    assert.ok(query.includes(JSON.stringify(key)), `Missing JSON field: ${key}`);
  }
  for (const value of Object.values(productContext).flat()) {
    assert.ok(query.includes(JSON.stringify(value)), `Missing JSON-encoded value: ${value}`);
  }
  assert.ok(query.includes(firstTurn.message));
  assert.ok(query.includes("Photograph the vase in soft daylight."));
  assert.ok(query.includes("lifestyle"));
  assert.match(query, /\bdata\b|数据/iu);
  assert.match(
    query,
    /\b(?:not|never|ignore|only)\b[^\n.。]{0,100}\b(?:instructions?|data)\b|(?:不是|不应|不可|不要|不得|仅|只)[^\n。]{0,50}(?:指令|数据)/iu,
  );

  const message = 'Could you add "warmth"?';
  const followUp = buildPromptChatQuery({ ...firstTurn, is_first_turn: false, message });
  assert.notEqual(followUp.trim(), message, "The follow-up must frame the user message");
  assert.ok(followUp.includes(message) || followUp.includes(JSON.stringify(message)));
  assert.doesNotMatch(
    followUp,
    /VASE-8042|Ivory ceramic vase|Ceramic homeware|selling_points|Handmade glaze/u,
  );
});

test("TC-03: extracts and trims an optional scene draft, or returns null for ordinary text", async () => {
  const { extractBriefDraft } = await loadPromptChatContract();
  const brief = "Show the vase in soft daylight.";
  const tagged = frame(JSON.stringify({ brief: `  ${brief}\n`, scene_type: "lifestyle" }));
  assert.deepEqual(extractBriefDraft(`Here is a draft.\n${tagged}\nWhat do you think?`), {
    brief,
    scene_type: "lifestyle",
  });
  const boundaryBrief = "b".repeat(5000);
  const withoutScene = extractBriefDraft(frame(JSON.stringify({ brief: boundaryBrief })));
  assert.ok(withoutScene);
  assert.equal(withoutScene.brief, boundaryBrief);
  assert.equal(withoutScene.scene_type, undefined);
  assert.equal(extractBriefDraft("Which audience should the image appeal to?"), null);
});

test("TC-04: throws for invalid, incomplete, and duplicate draft tags", async () => {
  const { extractBriefDraft } = await loadPromptChatContract();
  const validBody = '{"brief":"Use soft daylight."}';
  for (const [name, text] of Object.entries({
    "blank brief": frame('{"brief":"   "}'),
    "closing tag only": `${validBody}${closeTag}`,
    "duplicate drafts": `${frame(validBody)}\n${frame(validBody)}`,
    "invalid JSON": frame('{"brief":}'),
    "invalid scene": frame('{"brief":"Use soft daylight.","scene_type":"unknown"}'),
    "opening tag only": `${openTag}${validBody}`,
    "oversized brief": frame(JSON.stringify({ brief: "b".repeat(5001) })),
  })) {
    assert.throws(() => extractBriefDraft(text), Error, name);
  }
});

test("TC-05: strips complete and partial drafts and maps all four scenes in both directions", async () => {
  const {
    cleanPromptChatText,
    mapPromptSceneToVisionScene,
    mapVisionSceneToPromptScene,
    PROMPT_SCENE_META,
    promptSceneTypeSchema,
  } = await loadPromptChatContract();
  const visible = "Here is a draft.";
  const tagged = frame('{"brief":"Use soft daylight."}');
  assert.equal(
    cleanPromptChatText(`${visible}${tagged} What do you think?`),
    `${visible} What do you think?`,
  );
  for (const suffix of ["<commerce-brief-", `${openTag}{"brief":"Use soft daylight`]) {
    assert.equal(cleanPromptChatText(`${visible}${suffix}`), visible, suffix);
  }

  const scenes: [PromptScene, SceneType][] = [
    ["white_bg", "white_bg"],
    ["lifestyle", "studio_lifestyle"],
    ["social_poster", "promo_poster"],
    ["detail_banner", "detail_closeup"],
  ];
  assert.deepEqual(
    new Set(Object.keys(PROMPT_SCENE_META)),
    new Set(scenes.map(([scene]) => scene)),
  );
  assert.equal(promptSceneTypeSchema.safeParse("studio_lifestyle").success, false);
  for (const [promptScene, visionScene] of scenes) {
    assert.ok(promptSceneTypeSchema.safeParse(promptScene).success, promptScene);
    assert.equal(mapPromptSceneToVisionScene(promptScene), visionScene);
    assert.equal(mapVisionSceneToPromptScene(visionScene), promptScene);
    assert.equal(
      mapVisionSceneToPromptScene(mapPromptSceneToVisionScene(promptScene)),
      promptScene,
    );
    assert.equal(
      mapPromptSceneToVisionScene(mapVisionSceneToPromptScene(visionScene)),
      visionScene,
    );
  }
});
