import { invokeVisionAgent, promptForPoll } from "../../agentarts";
import { parseVisionResult } from "../../vision-contract";

export const GET = async (request: Request, context: { params: Promise<{ taskId: string }> }) => {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  const { taskId } = await context.params;
  if (
    process.env.NODE_ENV !== "development" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !host ||
    !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u.test(host) ||
    (request.headers.get("origin") && request.headers.get("origin") !== `${url.protocol}//${host}`)
  ) {
    return Response.json({ message: "仅开放本地开发模式。" }, { status: 403 });
  }
  const productId = url.searchParams.get("product_id") ?? "";
  if (!/^task_[A-Za-z0-9_-]{1,200}$/u.test(taskId) || !/^SIM-[A-Z0-9-]+$/u.test(productId)) {
    return Response.json({ message: "任务或商品 ID 无效。" }, { status: 400 });
  }
  try {
    const result = await invokeVisionAgent(
      promptForPoll(taskId, productId),
      AbortSignal.timeout(90_000),
    );
    if ("error" in result) {
      return Response.json({ message: result.error }, { status: result.status });
    }
    return Response.json(parseVisionResult(result.report, productId, taskId), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { message: "查询失败，请稍后查询原任务，不要重新提交生图。" },
      { status: 502 },
    );
  }
};
