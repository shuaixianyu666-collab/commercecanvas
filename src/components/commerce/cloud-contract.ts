import { z } from "zod";

export const selectionRequest = z
  .object({
    max_price: z.number().finite().nonnegative(),
    min_price: z.number().finite().nonnegative(),
    query: z.string().trim().min(1).max(160).default("花瓶"),
  })
  .strict()
  .refine((value) => value.max_price >= value.min_price, "最高预算不得低于最低预算");

export const streamEvent = z.object({
  content: z.string().optional(),
  event_type: z.string(),
});

export const parseFrame = (frame: string) => {
  const data = frame
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
  if (!data || data === "[DONE]") {
    return null;
  }
  try {
    const parsed = streamEvent.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

export const isAllowedRemoteOrigin = (request: Request): boolean => {
  const configured = process.env.COMMERCE_ALLOWED_ORIGINS?.trim();
  if (!configured) {
    return false;
  }
  const origin = request.headers.get("origin")?.trim();
  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host"))
    ?.split(",")[0]
    ?.trim();
  if (!origin || !host) {
    return false;
  }
  for (const entry of configured.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.origin === origin && parsed.host === host) {
        return true;
      }
    } catch {
      continue;
    }
  }
  return false;
};
