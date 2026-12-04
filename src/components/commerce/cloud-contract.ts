import { z } from "zod";

export const selectionRequest = z
  .object({
    max_price: z.number().finite().nonnegative(),
    min_price: z.number().finite().nonnegative(),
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
