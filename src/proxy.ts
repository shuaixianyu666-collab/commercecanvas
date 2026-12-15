import { NextResponse } from "next/server";

import { negotiateMediaType, notAcceptableBody, withVaryAccept } from "@/lib/agent/accept";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/commerce-auth";

import type { NextRequest } from "next/server";

/**
 * Auth gate + Markdown content negotiation.
 */

const MARKDOWN_ROUTE_PREFIX = "/api/markdown";

const buildPublicUrl = (request: NextRequest, pathname: string, search = "") => {
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    request.nextUrl.protocol.replace(":", "");
  const host =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host") ||
    request.nextUrl.host;
  return new URL(`${pathname}${search}`, `${proto}://${host}`);
};

const markdownRewrite = (request: NextRequest, pathname: string) => {
  const url = request.nextUrl.clone();
  url.pathname = `${MARKDOWN_ROUTE_PREFIX}${pathname}`;
  const response = NextResponse.rewrite(url);
  // Keep Next's RSC vary tokens; a plain set would let a CDN serve a flight payload to a document request.
  response.headers.set("Vary", withVaryAccept(response.headers.get("Vary")));
  return response;
};

export const proxy = async (request: NextRequest) => {
  const { pathname, search } = request.nextUrl;

  if (pathname.startsWith("/api/auth/")) {
    return NextResponse.next();
  }

  const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);

  if (pathname === "/login") {
    if (session) {
      return NextResponse.redirect(buildPublicUrl(request, "/"));
    }
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/commerce/")) {
    if (!session) {
      return NextResponse.json({ error: "请先登录工作台" }, { status: 401 });
    }
    return NextResponse.next();
  }

  if (!session) {
    const nextTarget = `${pathname}${search}`;
    const query = nextTarget && nextTarget !== "/" ? `?next=${encodeURIComponent(nextTarget)}` : "";
    return NextResponse.redirect(buildPublicUrl(request, "/login", query));
  }

  // The `<link rel="alternate">` target; a crawler following it may send no Accept at all.
  if (pathname.endsWith(".md")) {
    const stripped = pathname.slice(0, -".md".length);
    return markdownRewrite(request, stripped === "/index" ? "" : stripped);
  }

  const accept = request.headers.get("accept");
  if (accept && /markdown/iu.test(accept)) {
    const chosen = negotiateMediaType(accept);

    if (chosen === "text/markdown") {
      return markdownRewrite(request, pathname === "/" ? "" : pathname);
    }

    if (chosen === null) {
      return new Response(notAcceptableBody(accept), {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
          Vary: "Accept",
        },
        status: 406,
      });
    }
  }

  return NextResponse.next();
};

export const config = {
  matcher: [
    "/((?!_next/|_vercel/|_eve_internal/|eve/|favicon/|robots\\.txt$|sitemap\\.xml$|llms\\.txt$|og\\.jpg$|api/markdown/|api/auth/).*)",
  ],
};
