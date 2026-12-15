import { z } from "zod";
import type { draftSchema } from "./model";
import { projectSummarySchema, storedProjectSchema } from "./project-schema";
import type { ProjectSummary, StoredProject } from "./project-schema";

const listResponseSchema = z.object({
  owner: z.string(),
  projects: z.array(projectSummarySchema),
});

const itemResponseSchema = z.object({
  project: storedProjectSchema,
});

const errorBodySchema = z.object({
  error: z.string().optional(),
});

const extractError = async (response: Response, fallback: string) => {
  const parsed = errorBodySchema.safeParse(await response.json().catch(() => null));
  return (parsed.success && parsed.data.error) || fallback;
};

export const fetchCloudProjects = async (): Promise<{
  owner: string;
  projects: ProjectSummary[];
}> => {
  const response = await fetch("/api/commerce/projects", { cache: "no-store" });
  if (!response.ok) {
    throw new Error(await extractError(response, "获取云端作品列表失败"));
  }
  return listResponseSchema.parse(await response.json());
};

export const fetchCloudProjectById = async (id: string): Promise<StoredProject> => {
  const response = await fetch(`/api/commerce/projects/${encodeURIComponent(id)}`, {
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(await extractError(response, "打开云端作品失败"));
  }
  return itemResponseSchema.parse(await response.json()).project;
};

export const saveCloudProject = async ({
  draft,
  id,
  name,
}: {
  draft: z.infer<typeof draftSchema>;
  id?: string | null;
  name: string;
}): Promise<StoredProject> => {
  const url = id ? `/api/commerce/projects/${encodeURIComponent(id)}` : "/api/commerce/projects";
  const method = id ? "PUT" : "POST";
  const response = await fetch(url, {
    body: JSON.stringify({ draft, name }),
    headers: { "Content-Type": "application/json" },
    method,
  });
  if (!response.ok) {
    throw new Error(await extractError(response, "保存到云端作品库失败"));
  }
  return itemResponseSchema.parse(await response.json()).project;
};

export const removeCloudProject = async (id: string): Promise<void> => {
  const response = await fetch(`/api/commerce/projects/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(await extractError(response, "删除云端作品失败"));
  }
};
