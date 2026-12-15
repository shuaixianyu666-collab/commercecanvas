import { NextResponse } from "next/server";
import { z } from "zod";
import {
  createSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  verifyCredentials,
} from "@/lib/commerce-auth";

const loginBodySchema = z.object({
  password: z.string().min(1).max(200),
  username: z.string().trim().min(1).max(100),
});

export const POST = async (request: Request) => {
  const parsed = loginBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "请输入账号和密码" }, { status: 400 });
  }
  const { username, password } = parsed.data;
  if (!verifyCredentials(username, password)) {
    return NextResponse.json({ error: "账号或密码错误" }, { status: 401 });
  }

  const token = await createSessionToken(username);
  const response = NextResponse.json({ ok: true, username });
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    maxAge: SESSION_TTL_SECONDS,
    path: "/",
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return response;
};
