"use client";

import { useEffect, useState } from "react";
import { Clock, FolderOpen, ImageIcon, Layers, Plus, Save, Sparkles, Trash2, X } from "lucide-react";
import type { ProjectSummary } from "./project-schema";

const formatTimestamp = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("zh-CN", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
  }).format(date);
};

export const ProjectsModal = ({
  activeProjectId,
  busy,
  onClose,
  onDelete,
  onNewBlank,
  onOpenProject,
  onProjectNameChange,
  onSaveAsNew,
  onSaveCurrent,
  open,
  owner,
  projectName,
  projects,
}: {
  activeProjectId: string | null;
  busy: boolean;
  onClose: () => void;
  onDelete: (id: string) => Promise<void>;
  onNewBlank: () => void;
  onOpenProject: (id: string) => Promise<void>;
  onProjectNameChange: (name: string) => void;
  onSaveAsNew: () => Promise<void>;
  onSaveCurrent: () => Promise<void>;
  open: boolean;
  owner: string;
  projectName: string;
  projects: ProjectSummary[];
}) => {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<"all" | "with_images">("all");

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const visibleProjects =
    filterMode === "with_images" ? projects.filter((item) => item.image_count > 0) : projects;

  return (
    <dialog open className="cc-scrim cc-lightbox-scrim" aria-label="我的云端作品库">
      <button
        type="button"
        className="cc-scrim-backdrop"
        aria-label="关闭作品库"
        onClick={onClose}
      />
      <div className="cc-projects-card">
        <div className="cc-projects-aura" aria-hidden="true" />

        <div className="cc-projects-head">
          <div className="cc-projects-brand">
            <span className="cc-projects-icon">
              <FolderOpen size={18} />
            </span>
            <div>
              <div className="cc-projects-title-row">
                <strong>我的作品储存库</strong>
                <span className="cc-projects-owner-pill">
                  <span className="cc-live-dot" />
                  {owner || "admin"}
                </span>
                <span className="cc-count-chip">{projects.length} 个作品</span>
              </div>
              <p className="cc-muted">
                云端按账号隔离持久保存，跨设备随时打开并继续编辑画布与生成素材。
              </p>
            </div>
          </div>
          <button
            type="button"
            className="cc-island-close"
            onClick={onClose}
            aria-label="关闭作品库"
          >
            <X size={16} />
          </button>
        </div>

        <div className="cc-projects-toolbar">
          <label className="cc-projects-name-field">
            <span>当前画布名称</span>
            <input
              type="text"
              maxLength={80}
              value={projectName}
              disabled={busy}
              placeholder="输入作品名称，例如：北美陶瓷花瓶主图方案"
              onChange={(event) => onProjectNameChange(event.target.value)}
            />
          </label>
          <div className="cc-projects-toolbar-btns">
            <button
              type="button"
              className="cc-primary cc-pill-btn"
              disabled={busy || !projectName.trim()}
              onClick={async () => {
                await onSaveCurrent();
              }}
            >
              <Save size={14} />
              {activeProjectId ? "保存更新" : "存入云端"}
            </button>
            {activeProjectId && (
              <button
                type="button"
                className="cc-ghost-btn cc-pill-btn"
                disabled={busy || !projectName.trim()}
                onClick={async () => {
                  await onSaveAsNew();
                }}
              >
                另存为新作品
              </button>
            )}
          </div>
        </div>

        <div className="cc-projects-filter-bar">
          <div
            className="cc-segmented cc-projects-segmented"
            role="tablist"
            aria-label="作品筛选"
            data-active-index={filterMode === "all" ? "0" : "1"}
          >
            <span className="cc-segmented-indicator" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={filterMode === "all"}
              onClick={() => setFilterMode("all")}
            >
              全部作品 ({projects.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filterMode === "with_images"}
              onClick={() => setFilterMode("with_images")}
            >
              含生成图 ({projects.filter((item) => item.image_count > 0).length})
            </button>
          </div>
          <button
            type="button"
            className="cc-ghost-btn cc-pill-btn"
            disabled={busy}
            onClick={() => {
              onNewBlank();
              onClose();
            }}
          >
            <Plus size={14} />
            新建空白画布
          </button>
        </div>

        <div className="cc-projects-grid">
          {visibleProjects.map((item) => {
            const isCurrent = item.id === activeProjectId;
            const confirming = confirmDeleteId === item.id;
            return (
              <article
                key={item.id}
                className={isCurrent ? "cc-work-card is-current" : "cc-work-card"}
              >
                <div className="cc-work-cover">
                  {item.cover_url ? (
                    // oxlint-disable-next-line nextjs/no-img-element -- Cover previews use configurable Vision asset URLs.
                    <img src={item.cover_url} alt={item.name} />
                  ) : (
                    <div className="cc-work-cover-empty">
                      <Layers size={22} strokeWidth={1.5} />
                      <span>纯卡片策划画布</span>
                    </div>
                  )}
                  <div className="cc-work-cover-badges">
                    {isCurrent && (
                      <span className="cc-work-current-badge">
                        <span className="cc-live-dot" />
                        当前打开
                      </span>
                    )}
                    <span className="cc-work-stat-glass">
                      <Layers size={11} />
                      {item.block_count}
                      {item.image_count > 0 && (
                        <>
                          {" · "}
                          <ImageIcon size={11} />
                          {item.image_count}
                        </>
                      )}
                    </span>
                  </div>
                </div>
                <div className="cc-work-body">
                  <div className="cc-work-title-row">
                    <h3 title={item.name}>{item.name}</h3>
                    <span className="cc-work-time">
                      <Clock size={11} />
                      {formatTimestamp(item.updated_at)}
                    </span>
                  </div>
                  <div className="cc-work-actions">
                    <button
                      type="button"
                      className="cc-primary cc-pill-btn"
                      disabled={busy}
                      onClick={async () => {
                        await onOpenProject(item.id);
                        onClose();
                      }}
                    >
                      {isCurrent ? "重新加载" : "打开作品"}
                    </button>
                    {confirming ? (
                      <button
                        type="button"
                        className="cc-danger-btn cc-pill-btn"
                        disabled={busy}
                        onClick={async () => {
                          await onDelete(item.id);
                          setConfirmDeleteId(null);
                        }}
                      >
                        确认删除
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="cc-ghost-btn cc-pill-btn"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(item.id)}
                        aria-label={`删除作品 ${item.name}`}
                      >
                        <Trash2 size={13} />
                        删除
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}

          <button
            type="button"
            className="cc-work-new-card"
            disabled={busy}
            onClick={() => {
              onNewBlank();
              onClose();
            }}
          >
            <span className="cc-work-new-icon">
              {visibleProjects.length === 0 ? <Sparkles size={20} /> : <Plus size={20} />}
            </span>
            <strong>{visibleProjects.length === 0 ? "开启你的第一份云端作品" : "新建空白作品"}</strong>
            <span>新建干净画布，随时保存至 {owner || "admin"} 的云端储存库</span>
          </button>
        </div>
      </div>
    </dialog>
  );
};
