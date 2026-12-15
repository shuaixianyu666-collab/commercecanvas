import { z } from "zod";
import { draftSchema } from "./model";

export const safeOwnerPattern = /^[a-zA-Z0-9_-]{1,64}$/u;
export const safeProjectIdPattern = /^proj-[a-z0-9-]{8,64}$/u;

export const saveProjectInputSchema = z.object({
  draft: draftSchema,
  name: z.string().trim().min(1).max(80).default("未命名作品"),
});
export type SaveProjectInput = z.infer<typeof saveProjectInputSchema>;

export const projectSummarySchema = z.object({
  block_count: z.number().int().nonnegative(),
  cover_url: z.string(),
  created_at: z.string(),
  id: z.string().regex(safeProjectIdPattern),
  image_count: z.number().int().nonnegative(),
  name: z.string().min(1).max(80),
  owner: z.string().regex(safeOwnerPattern),
  updated_at: z.string(),
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;

export const storedProjectSchema = projectSummarySchema.extend({
  draft: draftSchema,
});
export type StoredProject = z.infer<typeof storedProjectSchema>;
