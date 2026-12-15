import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  makeGeneratedImageBlock,
  visionStreamMessageSchema,
} from "@/components/commerce/vision-contract";

const localOrigin = "http://localhost:3000";
const pathname = "/api/commerce/generate";
const validInput = {
  brief: "Show the vase in soft daylight.",
  product_id: "B09Z2CNHCS",
  product_name: "Ivory ceramic vase",
};
const agentArtsEnv = {
  AGENTARTS_API_KEY: "test-only-key",
  AGENTARTS_BASE_URL: "https://test.huaweicloud-agentarts.com",
  AGENTARTS_RUNTIME_NAME: "managed-test",
};

type RouteHandler = (request: Request) => Promise<Response>;

const loadPost = async (): Promise<RouteHandler> => {
  // Keep Wave 0 loadable; the missing implementation fails inside each test.
  const target = new URL("route.ts", import.meta.url);
  assert.ok(existsSync(target), "Wave 2 must implement the commerce generate route");
  const route: { POST: RouteHandler } = await import(target.href);
  return route.POST;
};

const withRouteEnv = async (
  nodeEnv: string,
  missing: string | undefined,
  check: () => Promise<void>,
): Promise<void> => {
  const previous = new Map(
    ["NODE_ENV", ...Object.keys(agentArtsEnv)].map((key) => [key, process.env[key]]),
  );
  try {
    // SAFETY: Only bypass the readonly NODE_ENV type; finally restores its exact prior state.
    (process.env as Record<string, string | undefined>).NODE_ENV = nodeEnv;
    for (const [key, value] of Object.entries(agentArtsEnv)) {
      if (key === missing) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
    await check();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  }
};

const postRequest = (
  body: string,
  {
    host = "localhost:3000",
    origin = localOrigin,
    urlOrigin = localOrigin,
  }: { host?: string; origin?: string | null; urlOrigin?: string } = {},
): Request => {
  const headers = new Headers({ "Content-Type": "application/json", Host: host });
  if (origin !== null) {
    headers.set("Origin", origin);
  }
  return new Request(`${urlOrigin}${pathname}`, { body, headers, method: "POST" });
};

test("TC-09: denies production, nonlocal Host or URL, and cross-site Origin", async (context) => {
  const post = await loadPost();
  const fetchMock = context.mock.method(globalThis, "fetch", () => {
    assert.fail("The safety guards must not call AgentArts");
  });
  const cases = [
    { name: "production environment", nodeEnv: "production", options: {} },
    {
      name: "nonlocal Host",
      nodeEnv: "development",
      options: { host: "remote.example:3000", origin: "http://remote.example:3000" },
    },
    {
      name: "nonlocal URL",
      nodeEnv: "development",
      options: { origin: null, urlOrigin: "http://remote.example:3000" },
    },
    {
      name: "cross-site Origin",
      nodeEnv: "development",
      options: { origin: "http://remote.example:3000" },
    },
  ];
  for (const { name, nodeEnv, options } of cases) {
    await withRouteEnv(nodeEnv, undefined, async () => {
      const response = await post(postRequest(JSON.stringify(validInput), options));
      assert.equal(response.status, 403, name);
    });
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("TC-10: rejects invalid local input and reports each missing AgentArts setting", async (context) => {
  const post = await loadPost();
  const fetchMock = context.mock.method(globalThis, "fetch", () => {
    assert.fail("The input and configuration guards must not call AgentArts");
  });
  await withRouteEnv("development", undefined, async () => {
    for (const [name, body] of Object.entries({
      "blank product name": JSON.stringify({ ...validInput, product_name: " \t " }),
      "malformed JSON": "{broken:",
    })) {
      const response = await post(postRequest(body));
      assert.equal(response.status, 400, name);
    }
  });
  for (const missing of Object.keys(agentArtsEnv)) {
    await withRouteEnv("development", missing, async () => {
      const response = await post(postRequest(JSON.stringify(validInput)));
      assert.equal(response.status, 503, missing);
    });
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});

const bag = {
  aspect_ratio: "3:2",
  brief: "展示帆布纹理与走线工艺",
  product_id: "DEMO-002",
  product_name: "帆布通勤手提袋",
  scene_type: "detail_closeup",
};
const submission = (init: RequestInit, dir: string) => {
  const { query } = z.object({ query: z.string() }).parse(JSON.parse(z.string().parse(init.body)));
  const id = /"product_id":"cc:(?<id>[a-f0-9]{16}):DEMO-002"/u.exec(query)?.groups?.id;
  assert.ok(id);
  const taskId = `task_cc_${id}`;
  return { file: path.join(dir, `${taskId}.json`), query, taskId };
};
const record = {
  aspect_ratio: bag.aspect_ratio,
  asset_id: "asset_bag",
  final_prompt: bag.brief,
  image_url: "https://40-83-89-208.sslip.io/assets/generated/20261215/asset_bag.png",
  scene_type: "detail_banner",
  source_product_id: bag.product_id,
  status: "succeeded",

  used_reference_image: false,
};
const taskEvents = ["<commerce-vision-task>task_", `${"a".repeat(32)}</commerce-vision-task>`]
  .map((content) => `data: ${JSON.stringify({ content, event_type: "chat.delta" })}\n\n`)
  .join("");
const readMessages = async (response: Response) => {
  const text = await response.text();
  return text
    .trim()
    .split("\n")
    .map((line) => visionStreamMessageSchema.parse(JSON.parse(line)));
};

const withTaskStorage = async (check: (file: string) => Promise<void>) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "commerce-vision-"));
  const old = process.env.VISION_TASKS_DIR;
  try {
    process.env.VISION_TASKS_DIR = dir;
    await withRouteEnv("development", undefined, () => check(dir));
  } finally {
    if (old === undefined) {
      Reflect.deleteProperty(process.env, "VISION_TASKS_DIR");
    } else {
      process.env.VISION_TASKS_DIR = old;
    }
    await rm(dir, { force: true, recursive: true });
  }
};

test("co-hosted generation: submit once, follow the exact task, return a 3:2 detail block without chat.final", async (context) => {
  const post = await loadPost();
  await withTaskStorage(async (dir) => {
    let query = "";
    let file = "";
    let taskId = "";
    const fetchMock = context.mock.method(
      globalThis,
      "fetch",
      async (_url: string, init: RequestInit) => {
        ({ file, query, taskId } = submission(init, dir));
        const saved = { ...record, created_at: new Date().toISOString(), task_id: taskId };
        await writeFile(file, JSON.stringify({ ...saved, status: "running" }));
        return new Response(taskEvents);
      },
    );
    const response = await post(postRequest(JSON.stringify(bag)));
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.ok(query.includes("submit_image_generation_task"));
    assert.ok(!query.includes("get_image_generation_task"));
    assert.ok(query.includes('"scene_type":"detail_banner"'));
    const output = readMessages(response);
    await delay(50);
    await writeFile(
      `${file}.tmp`,
      JSON.stringify({ ...record, created_at: new Date().toISOString(), task_id: taskId }),
    );
    await rename(`${file}.tmp`, file);
    const events = await output;
    assert.deepEqual(
      events.slice(-2).map((event) => event.event_type),
      ["asset", "done"],
    );
    const result = events.at(-2)?.asset;
    assert.ok(result);
    assert.equal(result.scene_type, bag.scene_type);
    assert.equal(result.image_url, record.image_url);
    const block = makeGeneratedImageBlock(result, {
      height: 180,
      id: "product-DEMO-002",
      width: 240,
      x: 0,
      y: 0,
    });
    assert.deepEqual([block.width, block.height], [420, 280]);
  });
});

test("co-hosted generation: reject old, unrelated or unsafe task records", async (context) => {
  const post = await loadPost();
  await withTaskStorage(async (dir) => {
    let patch: Partial<typeof record & { created_at: string; task_id: string }> = {};
    context.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
      const { file, taskId } = submission(init, dir);
      await writeFile(
        file,
        JSON.stringify({
          ...record,
          created_at: new Date().toISOString(),
          task_id: taskId,
          ...patch,
        }),
      );
      return new Response(taskEvents);
    });
    for (const [key, value] of Object.entries({
      aspect_ratio: "1:1",
      created_at: "2020-01-01T00:00:00Z",
      image_url: "https://invalid.example/assets/generated/test.png",
      scene_type: "white_bg",
      source_product_id: "DEMO-001",
      task_id: "task_other",
    })) {
      patch = { [key]: value };
      const events = await readMessages(await post(postRequest(JSON.stringify(bag))));
      assert.equal(events.at(-1)?.event_type, "error", key);
      assert.ok(!events.some((event) => event.asset), key);
    }
  });
});
