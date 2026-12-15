"use client";

import { useEffect } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";

export const StudioModal = ({
  badge,
  children,
  footer,
  icon,
  maxWidth = 640,
  onClose,
  open,
  subtitle,
  title,
}: {
  badge?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  icon: ReactNode;
  maxWidth?: number;
  onClose: () => void;
  open: boolean;
  subtitle?: string;
  title: string;
}) => {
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

  return (
    <dialog open className="cc-scrim cc-lightbox-scrim" aria-label={title}>
      <button
        type="button"
        className="cc-scrim-backdrop"
        aria-label={`关闭${title}`}
        onClick={onClose}
      />
      <div className="cc-studio-modal" style={{ maxWidth }}>
        <div className="cc-projects-aura" aria-hidden="true" />
        <header className="cc-studio-modal-head">
          <div className="cc-projects-brand">
            <span className="cc-projects-icon">{icon}</span>
            <div>
              <div className="cc-projects-title-row">
                <strong>{title}</strong>
                {badge}
              </div>
              {subtitle && <p className="cc-muted">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            className="cc-island-close"
            onClick={onClose}
            aria-label={`关闭${title}`}
          >
            <X size={16} />
          </button>
        </header>
        <div className="cc-studio-modal-body">{children}</div>
        {footer && <footer className="cc-studio-modal-foot">{footer}</footer>}
      </div>
    </dialog>
  );
};
