"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search, X } from "lucide-react";

export interface PaletteCommand {
  group: string;
  id: string;
  keywords: string;
  label: string;
  run: () => void;
  shortcut?: string;
}

export const CommandPalette = ({
  commands,
  onClose,
  open,
}: {
  commands: PaletteCommand[];
  onClose: () => void;
  open: boolean;
}) => {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return commands;
    }
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(normalized) ||
        cmd.group.toLowerCase().includes(normalized) ||
        cmd.keywords.toLowerCase().includes(normalized),
    );
  }, [commands, query]);

  const safeIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0;

  useEffect(() => {
    if (!open) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    const onGlobalKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onGlobalKey);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const execute = (command: PaletteCommand) => {
    onClose();
    setQuery("");
    setActiveIndex(0);
    command.run();
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && filtered.length > 0) {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
      return;
    }
    if (event.key === "ArrowUp" && filtered.length > 0) {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      return;
    }
    if (event.key === "Enter" && filtered[safeIndex]) {
      event.preventDefault();
      execute(filtered[safeIndex]);
    }
  };

  return (
    <dialog open className="cc-scrim" aria-label="快捷命令面板">
      <button
        type="button"
        className="cc-scrim-backdrop"
        aria-label="关闭命令面板"
        onClick={onClose}
      />
      <div className="cc-palette-card">
        <div className="cc-palette-search">
          <Search size={16} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            placeholder="输入命令或关键词（如：选品、图层、保存、导出）…"
            onKeyDown={handleInputKeyDown}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
          />
          <button
            type="button"
            className="cc-island-close"
            onClick={onClose}
            aria-label="关闭命令面板"
          >
            <X size={14} />
          </button>
        </div>

        <div className="cc-palette-list" aria-label="可用命令">
          {filtered.length === 0 ? (
            <p className="cc-palette-empty">未找到匹配命令，可尝试输入「选品」「保存」「画布」。</p>
          ) : (
            filtered.map((command, index) => (
              <button
                key={command.id}
                type="button"
                aria-current={index === safeIndex ? "true" : undefined}
                className={index === safeIndex ? "cc-palette-item is-active" : "cc-palette-item"}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => execute(command)}
              >
                <span className="cc-palette-group">{command.group}</span>
                <span className="cc-palette-label">{command.label}</span>
                {command.shortcut && <kbd className="cc-kbd">{command.shortcut}</kbd>}
              </button>
            ))
          )}
        </div>

        <div className="cc-palette-foot">
          <span>
            <kbd className="cc-kbd">↑</kbd> <kbd className="cc-kbd">↓</kbd> 选择
          </span>
          <span>
            <CornerDownLeft size={12} /> 确认后执行
          </span>
          <span>
            <kbd className="cc-kbd">Esc</kbd> 关闭
          </span>
        </div>
      </div>
    </dialog>
  );
};
