import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { saveProjectInputSchema } from "@/components/commerce/project-schema";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/commerce-auth";
import { deleteProject, getProject, updateProject } from "@/lib/project-store";

const MAX_BODY_BYTES = 2 * 1024 * 1024;

interface RouteContext {
  params: Promise<{ id: string }>;
}

export const GET = async (request: NextRequest, context: RouteContext) => {
  const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!session) {
    return NextResponse.json({ error: "请先登录工作台" }, { status: 401 });
  }
  const { id } = await context.params;
  const project = await getProject(session.sub, id);
  if (!project) {
    return NextResponse.json({ error: "作品不存在" }, { status: 404 });
  }
  return NextResponse.json({ project });
};

export const PUT = async (request: NextRequest, context: RouteContext) => {
  const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!session) {
    return NextResponse.json({ error: "请先登录工作台" }, { status: 401 });
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "作品数据超过 2MB 上限" }, { status: 413 });
  }
  let parsed: ReturnType<typeof saveProjectInputSchema.safeParse>;
  try {
    parsed = saveProjectInputSchema.safeParse(JSON.parse(raw));
  } catch {
    return NextResponse.json({ error: "作品请求 JSON 格式无效" }, { status: 400 });
  }
  if (!parsed.success) {
    return NextResponse.json({ error: "作品名称或画布内容校验失败" }, { status: 400 });
  }
  const { id } = await context.params;
  const project = await updateProject(session.sub, id, parsed.data);
  if (!project) {
    return NextResponse.json({ error: "作品不存在" }, { status: 404 });
  }
  return NextResponse.json({ project });
};

export const DELETE = async (request: NextRequest, context: RouteContext) => {
  const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!session) {
    return NextResponse.json({ error: "请先登录工作台" }, { status: 401 });
  }
  const { id } = await context.params;
  const deleted = await deleteProject(session.sub, id);
  if (!deleted) {
    return NextResponse.json({ error: "作品不存在" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
};
