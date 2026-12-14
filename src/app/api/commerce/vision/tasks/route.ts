import { invokeVisionAgent, promptForSubmit } from "../agentarts";
import { parseVisionResult, visionRequestSchema } from "../vision-contract";

const localRequestAllowed = (request: Request) => {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  return (
    process.env.NODE_ENV === "development" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    host !== null &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u.test(host) &&
    (!request.headers.get("origin") || request.headers.get("origin") === `${url.protocol}//${host}`)
  );
};

export const POST = async (request: Request) => {
  if (!localRequestAllowed(request)) {
    return Response.json({ message: "仅开放本地开发模式。" }, { status: 403 });
  }
  const body: unknown = await request.json().catch(() => null);
  const parsed = visionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ message: "生图请求字段无效。" }, { status: 400 });
  }
  try {
    const result = await invokeVisionAgent(
      promptForSubmit(parsed.data),
      AbortSignal.timeout(90_000),
    );
    if ("error" in result) {
      return Response.json({ message: result.error }, { status: result.status });
    }
    return Response.json(parseVisionResult(result.report, parsed.data.product_id), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { message: "提交状态待核对。请先查询 AgentArts 主控运行记录，再决定是否重试。" },
      { status: 502 },
    );
  }
};
