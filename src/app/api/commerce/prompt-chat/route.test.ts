import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { z } from "zod";

const localOrigin = "http://localhost:3000";
const pathname = "/api/commerce/prompt-chat";
const validInput = {
  is_first_turn: true,
  message: "Help me refine the brief.",
  session_id: "commerce-prompt-abc12345",
};
const agentArtsEnv = {
  AGENTARTS_BASE_URL: "https://shared-test.huaweicloud-agentarts.com",
  AGENTARTS_PROMPT_API_KEY: "test-only-key",
  AGENTARTS_PROMPT_BASE_URL: "https://prompt-test.huaweicloud-agentarts.com",
  AGENTARTS_PROMPT_RUNTIME_NAME: "managed-prompt-test",
  COMMERCE_ALLOWED_ORIGINS: undefined,
  NODE_ENV: "development",
};

type RouteHandler = (request: Request) => Promise<Response>;
type EnvOverrides = Partial<Record<keyof typeof agentArtsEnv, string | undefined>>;

const loadPost = async (): Promise<RouteHandler> => {
  // Keep Wave 0 loadable; report missing implementation inside each test.
  const target = new URL("route.ts", import.meta.url);
  assert.ok(existsSync(target), "Wave 2 must implement the commerce prompt-chat route");
  const route: { POST: RouteHandler } = await import(target.href);
  return route.POST;
};

const setEnv = (key: string, value: string | undefined): void => {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, key);
  } else {
    process.env[key] = value;
  }
};

const withRouteEnv = async (overrides: EnvOverrides, check: () => Promise<void>): Promise<void> => {
  const previous = Object.keys(agentArtsEnv).map((key) => ({ key, value: process.env[key] }));
  try {
    for (const [key, value] of Object.entries({ ...agentArtsEnv, ...overrides })) {
      setEnv(key, value);
    }
    await check();
  } finally {
    for (const { key, value } of previous) {
      setEnv(key, value);
    }
  }
};

const postRequest = (
  body = JSON.stringify(validInput),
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

const sse = (...events: { event_type: string; content?: string }[]): Response =>
  new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });

const streamEventSchema = z.object({
  content: z.string().optional(),
  draft: z.object({ brief: z.string(), scene_type: z.string().optional() }).optional(),
  event_type: z.enum(["status", "text", "draft", "done", "error"]),
});

const readNdjson = async (response: Response) => {
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^application\/x-ndjson\b/iu);
  const body = await response.text();
  return body
    .trim()
    .split("\n")
    .map((line) => streamEventSchema.parse(JSON.parse(line)));
};

test("TC-06: denies production, non-loopback Host or URL, and cross-site Origin before fetch", async (context) => {
  const post = await loadPost();
  const fetchMock = context.mock.method(globalThis, "fetch", () => {
    assert.fail("Origin and environment guards must not call AgentArts");
  });
  const cases = [
    { name: "production", nodeEnv: "production", options: {} },
    {
      name: "non-loopback Host",
      nodeEnv: "development",
      options: { host: "remote.example:3000", origin: null },
    },
    {
      name: "non-loopback URL",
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
    await withRouteEnv({ NODE_ENV: nodeEnv }, async () => {
      const response = await post(postRequest(undefined, options));
      assert.equal(response.status, 403, name);
    });
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("TC-07: rejects invalid bodies and configuration, then prefers the prompt base URL", async (context) => {
  const post = await loadPost();
  const fetchMock = context.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin, agentArtsEnv.AGENTARTS_PROMPT_BASE_URL);
    return Promise.resolve(sse({ content: "What mood should we use?", event_type: "chat.final" }));
  });
  await withRouteEnv({}, async () => {
    for (const [name, body] of Object.entries({
      "invalid parameters": JSON.stringify({ ...validInput, message: " \t " }),
      "malformed JSON": "{broken:",
    })) {
      const response = await post(postRequest(body));
      assert.equal(response.status, 400, name);
    }
  });
  const configCases = {
    "invalid base URL domain": { AGENTARTS_PROMPT_BASE_URL: "https://remote.example" },
    "invalid base URL format": { AGENTARTS_PROMPT_BASE_URL: "not-a-url" },
    "invalid runtime name": { AGENTARTS_PROMPT_RUNTIME_NAME: "unmanaged/runtime" },
    "missing both base URLs": {
      AGENTARTS_BASE_URL: undefined,
      AGENTARTS_PROMPT_BASE_URL: undefined,
    },
    "missing prompt key": { AGENTARTS_PROMPT_API_KEY: undefined },
    "missing prompt runtime": { AGENTARTS_PROMPT_RUNTIME_NAME: undefined },
  } satisfies Record<string, EnvOverrides>;
  for (const [name, overrides] of Object.entries(configCases)) {
    await withRouteEnv(overrides, async () => {
      const response = await post(postRequest());
      assert.equal(response.status, 503, name);
    });
  }
  assert.equal(fetchMock.mock.callCount(), 0);

  await withRouteEnv({}, async () => {
    await readNdjson(await post(postRequest()));
  });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test("TC-08: reuses the session and relays valid, absent, and invalid drafts as ordered NDJSON", async (context) => {
  const post = await loadPost();
  const validDraft = { brief: "Use soft daylight.", scene_type: "lifestyle" };
  const cases = [
    {
      draft: validDraft,
      name: "valid draft",
      tag: `<commerce-brief-draft>${JSON.stringify(validDraft)}</commerce-brief-draft>`,
      text: "Here is a draft.",
    },
    { name: "no draft", tag: "", text: "What mood should we use?" },
    {
      name: "invalid draft",
      tag: '<commerce-brief-draft>{"brief":"Use soft daylight.","scene_type":"unknown"}</commerce-brief-draft>',
      text: "Here is another suggestion.",
    },
  ];
  for (const { draft, name, tag, text } of cases) {
    await context.test(name, async (scenario) => {
      const fetchMock = scenario.mock.method(
        globalThis,
        "fetch",
        (_input: RequestInfo | URL, init?: RequestInit) => {
          assert.equal(
            new Headers(init?.headers).get("x-hw-agentarts-session-id"),
            validInput.session_id,
          );
          return Promise.resolve(
            sse(
              { content: `${text}${tag}`, event_type: "chat.delta" },
              { content: `${text}${tag}`, event_type: "chat.final" },
            ),
          );
        },
      );
      await withRouteEnv({}, async () => {
        const body = JSON.stringify({ ...validInput, is_first_turn: draft !== undefined });
        const events = await readNdjson(await post(postRequest(body)));
        assert.deepEqual(
          events.map((event) => event.event_type),
          draft ? ["status", "text", "draft", "done"] : ["status", "text", "done"],
        );
        assert.equal(events.find((event) => event.event_type === "text")?.content, text);
        if (draft) {
          assert.deepEqual(events.find((event) => event.event_type === "draft")?.draft, draft);
        }
      });
      assert.equal(fetchMock.mock.callCount(), 1);
    });
  }
});

test("TC-09: reports upstream HTTP failures, SSE errors, and empty early EOF", async (context) => {
  const post = await loadPost();
  await context.test("upstream HTTP 500", async (scenario) => {
    const fetchMock = scenario.mock.method(globalThis, "fetch", () =>
      Promise.resolve(new Response("upstream failed", { status: 500 })),
    );
    await withRouteEnv({}, async () => {
      const response = await post(postRequest());
      assert.equal(response.status, 502);
      assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/iu);
      assert.ok(
        z.object({ error: z.string().trim().min(1) }).safeParse(await response.json()).success,
      );
    });
    assert.equal(fetchMock.mock.callCount(), 1);
  });
  for (const { name, upstream } of [
    {
      name: "SSE chat.error",
      upstream: () => sse({ content: "Upstream failed.", event_type: "chat.error" }),
    },
    { name: "early EOF without content", upstream: () => sse() },
  ]) {
    await context.test(name, async (scenario) => {
      const fetchMock = scenario.mock.method(globalThis, "fetch", () =>
        Promise.resolve(upstream()),
      );
      await withRouteEnv({}, async () => {
        const events = await readNdjson(await post(postRequest()));
        const types = events.map((event) => event.event_type);
        assert.equal(types.at(-1), "error");
        assert.ok(!types.includes("draft") && !types.includes("done"));
      });
      assert.equal(fetchMock.mock.callCount(), 1);
    });
  }
});
