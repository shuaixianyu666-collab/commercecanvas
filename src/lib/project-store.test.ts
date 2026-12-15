import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { blankTemplate, draftSchema } from "@/components/commerce/model";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  updateProject,
} from "./project-store";

const makeDraft = (imageUrl?: string) =>
  draftSchema.parse({
    brief: "北欧极简白底图",
    budget: "50",
    category: "全部品类",
    market: "美国",
    template: {
      ...blankTemplate,
      blocks: imageUrl
        ? [
            {
              height: 360,
              id: "vision-asset-1",
              label: "测试成图",
              opacity: 100,
              type: "image",
              url: imageUrl,
              visible: true,
              width: 360,
              x: 40,
              y: 40,
            },
          ]
        : [],
    },
    version: 1,
  });

test("project-store supports full CRUD, cover extraction, and per-account isolation", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "cc-projects-test-"));
  try {
    const first = await createProject("admin", { draft: makeDraft(), name: "初稿画布" }, root);
    const second = await createProject(
      "admin",
      {
        draft: makeDraft("https://40-83-89-208.sslip.io/assets/generated/20261214/demo.png"),
        name: "陶瓷花瓶主图",
      },
      root,
    );

    assert.equal(second.cover_url, "https://40-83-89-208.sslip.io/assets/generated/20261214/demo.png");
    assert.equal(second.image_count, 1);

    const adminList = await listProjects("admin", root);
    assert.equal(adminList.length, 2);

    // Account isolation: another user cannot see, read, update, or delete admin's projects.
    assert.deepEqual(await listProjects("other-user", root), []);
    assert.equal(await getProject("other-user", first.id, root), null);
    assert.equal(
      await updateProject("other-user", first.id, { draft: makeDraft(), name: "篡改" }, root),
      null,
    );
    assert.equal(await deleteProject("other-user", first.id, root), false);

    // Update preserves created_at and updates name.
    const updated = await updateProject(
      "admin",
      first.id,
      { draft: makeDraft(), name: "花瓶方案 V2" },
      root,
    );
    assert.ok(updated);
    assert.equal(updated.name, "花瓶方案 V2");
    assert.equal(updated.created_at, first.created_at);

    // Path traversal / invalid IDs are safely rejected.
    assert.equal(await getProject("admin", "../etc/passwd", root), null);
    assert.equal(await deleteProject("admin", "../etc/passwd", root), false);

    // Delete works for owner.
    assert.equal(await deleteProject("admin", first.id, root), true);
    const remaining = await listProjects("admin", root);
    assert.equal(remaining.length, 1);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
