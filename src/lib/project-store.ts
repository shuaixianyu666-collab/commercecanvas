import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import type { draftSchema } from "@/components/commerce/model";
import {
  safeOwnerPattern,
  safeProjectIdPattern,
  saveProjectInputSchema,
  storedProjectSchema,
} from "@/components/commerce/project-schema";
import type {
  ProjectSummary,
  SaveProjectInput,
  StoredProject,
} from "@/components/commerce/project-schema";

const resolveRootDir = (overrideRoot?: string) =>
  path.resolve(
    overrideRoot ||
      process.env.COMMERCE_PROJECTS_DIR?.trim() ||
      path.join(process.cwd(), ".data", "projects"),
  );

const resolveOwnerDir = (owner: string, overrideRoot?: string) => {
  if (!safeOwnerPattern.test(owner)) {
    throw new Error("无效的账号标识");
  }
  const root = resolveRootDir(overrideRoot);
  const dir = path.resolve(root, owner);
  if (!dir.startsWith(`${root}${path.sep}`)) {
    throw new Error("非法的作品目录路径");
  }
  return dir;
};

const resolveProjectPath = (owner: string, projectId: string, overrideRoot?: string) => {
  if (!safeProjectIdPattern.test(projectId)) {
    throw new Error("无效的作品 ID");
  }
  const dir = resolveOwnerDir(owner, overrideRoot);
  const filePath = path.resolve(dir, `${projectId}.json`);
  if (!filePath.startsWith(`${dir}${path.sep}`)) {
    throw new Error("非法的作品文件路径");
  }
  return { dir, filePath };
};

const deriveMetadata = (draft: z.infer<typeof draftSchema>) => {
  const { blocks } = draft.template;
  const imageBlocks = blocks.filter((block) => block.type === "image");
  const coverUrl = imageBlocks[0]?.url ?? "";
  return {
    block_count: blocks.length,
    cover_url: coverUrl,
    image_count: imageBlocks.length,
  };
};

const toSummary = (project: StoredProject): ProjectSummary => ({
  block_count: project.block_count,
  cover_url: project.cover_url,
  created_at: project.created_at,
  id: project.id,
  image_count: project.image_count,
  name: project.name,
  owner: project.owner,
  updated_at: project.updated_at,
});

const writeProjectAtomic = async (filePath: string, project: StoredProject) => {
  const tempPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  await writeFile(tempPath, JSON.stringify(project, null, 2), "utf-8");
  await rename(tempPath, filePath);
};

export const listProjects = async (
  owner: string,
  overrideRoot?: string,
): Promise<ProjectSummary[]> => {
  const dir = resolveOwnerDir(owner, overrideRoot);
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }
  const summaries: ProjectSummary[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) {
      continue;
    }
    const id = entry.slice(0, -".json".length);
    if (!safeProjectIdPattern.test(id)) {
      continue;
    }
    try {
      const raw = await readFile(path.join(dir, entry), "utf-8");
      const parsed = storedProjectSchema.safeParse(JSON.parse(raw));
      if (parsed.success && parsed.data.owner === owner) {
        summaries.push(toSummary(parsed.data));
      }
    } catch {
      continue;
    }
  }
  return summaries.toSorted((a, b) => b.updated_at.localeCompare(a.updated_at));
};

export const getProject = async (
  owner: string,
  projectId: string,
  overrideRoot?: string,
): Promise<StoredProject | null> => {
  if (!safeProjectIdPattern.test(projectId)) {
    return null;
  }
  const { filePath } = resolveProjectPath(owner, projectId, overrideRoot);
  try {
    const raw = await readFile(filePath, "utf-8");
    const parsed = storedProjectSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.owner !== owner) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
};

export const createProject = async (
  owner: string,
  input: SaveProjectInput,
  overrideRoot?: string,
): Promise<StoredProject> => {
  const validated = saveProjectInputSchema.parse(input);
  const id = `proj-${crypto.randomUUID()}`;
  const { dir, filePath } = resolveProjectPath(owner, id, overrideRoot);
  await mkdir(dir, { recursive: true });
  const now = new Date().toISOString();
  const project = storedProjectSchema.parse({
    ...deriveMetadata(validated.draft),
    created_at: now,
    draft: validated.draft,
    id,
    name: validated.name,
    owner,
    updated_at: now,
  });
  await writeProjectAtomic(filePath, project);
  return project;
};

export const updateProject = async (
  owner: string,
  projectId: string,
  input: SaveProjectInput,
  overrideRoot?: string,
): Promise<StoredProject | null> => {
  const existing = await getProject(owner, projectId, overrideRoot);
  if (!existing) {
    return null;
  }
  const validated = saveProjectInputSchema.parse(input);
  const { filePath } = resolveProjectPath(owner, projectId, overrideRoot);
  const updated = storedProjectSchema.parse({
    ...deriveMetadata(validated.draft),
    created_at: existing.created_at,
    draft: validated.draft,
    id: existing.id,
    name: validated.name,
    owner,
    updated_at: new Date().toISOString(),
  });
  await writeProjectAtomic(filePath, updated);
  return updated;
};

export const deleteProject = async (
  owner: string,
  projectId: string,
  overrideRoot?: string,
): Promise<boolean> => {
  if (!safeProjectIdPattern.test(projectId)) {
    return false;
  }
  const { filePath } = resolveProjectPath(owner, projectId, overrideRoot);
  try {
    await unlink(filePath);
    return true;
  } catch {
    return false;
  }
};
