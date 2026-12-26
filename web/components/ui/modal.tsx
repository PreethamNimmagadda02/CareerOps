"use client";

import * as React from "react";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/** What Tab can reach. Busy buttons are `aria-disabled`, not `disabled`, so they still count. */
const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/**
 * Where Tab (or Shift+Tab, `back`) must send focus to keep it inside the dialog, or null to let
 * the browser move it. `items` are the dialog's focusable elements in order, and `inside` says
 * whether focus is in the dialog now. Only the ends wrap: Tab on the last goes to the first,
 * Shift+Tab on the first to the last, and focus outside comes back in.
 */
export function wrapFocus<T>(
  items: readonly T[],
  active: T | null,
  inside: boolean,
  back: boolean,
): T | null {
  if (items.length === 0) return null;
  const first = items[0] as T;
  const last = items[items.length - 1] as T;
  if (!inside) return back ? last : first;
  if (back && active === first) return last;
  if (!back && active === last) return first;
  return null;
}

/** Lightweight accessible modal dialog (no external dependency). */
export function Modal({ open, onClose, title, subtitle, children, className }: ModalProps) {
  const titleId = React.useId();
  const panelRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      // A modal keeps Tab and Shift+Tab inside it: the page behind can't be seen or used.
      const panel = panelRef.current;
      if (e.key !== "Tab" || !panel) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.getClientRects().length > 0,
      );
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const next = wrapFocus(items, active, panel.contains(active), e.shiftKey);
      if (next) {
        e.preventDefault();
        next.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      // !m-0: a dialog rendered inside a `space-y-*` parent would take that rule's top margin
      // and sit below the top of the window, leaving a strip of the page uncovered.
      className="fixed inset-0 z-50 !m-0 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
    >
      <div
        className="absolute inset-0 animate-fade-in bg-foreground/25 backdrop-blur-[3px] dark:bg-background/70"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className={cn(
          "relative z-10 flex max-h-[88dvh] w-full max-w-3xl animate-scale-in flex-col overflow-hidden rounded-2xl border border-border/70 bg-card shadow-pop",
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border/70 px-5 py-4">
          <div className="min-w-0">
            {title && (
              <div id={titleId} dir="auto" className="truncate text-lg font-semibold">
                {title}
              </div>
            )}
            {subtitle && (
              <div className="mt-0.5 truncate text-sm text-muted-foreground">{subtitle}</div>
            )}
          </div>
          <button
            onClick={onClose}
            className="-mr-1.5 -mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-[transform,background-color,color] duration-150 ease-out hover:bg-accent hover:text-foreground active:scale-[0.94]"
            aria-label="Close"
          >
            <X className="h-[1.125rem] w-[1.125rem]" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
