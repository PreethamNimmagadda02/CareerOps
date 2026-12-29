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

/** How long a dialog takes to leave: the length of `animate-sheet-out`. */
const LEAVE_MS = 180;

/** Where a dialog is: open, on its way out, or out of the page. */
export type ModalPhase = "open" | "leaving" | "gone";

/**
 * The phase that follows `phase` once the caller says the dialog is `open` or not. Closing an
 * open dialog starts it leaving, and opening it again at any point brings it straight back;
 * only the leave timer takes it from "leaving" to "gone".
 */
export function nextPhase(phase: ModalPhase, open: boolean): ModalPhase {
  if (open) return "open";
  return phase === "open" ? "leaving" : phase;
}

/**
 * Lightweight accessible modal dialog (no external dependency).
 *
 * It dims the page behind it and arrives as one piece, coming into focus as it grows. When it
 * closes it goes back the way it came: it stays in the page for that moment, showing what it
 * last showed (the caller has often cleared that by then), and takes no clicks or keys.
 */
export function Modal(props: ModalProps) {
  const { open, onClose } = props;
  const titleId = React.useId();
  const panelRef = React.useRef<HTMLDivElement>(null);

  // Open, leaving, or gone. Worked out while rendering, so no frame is drawn without the dialog
  // between its closing and its leaving.
  const [phase, setPhase] = React.useState<ModalPhase>(open ? "open" : "gone");
  const now = nextPhase(phase, open);
  if (now !== phase) setPhase(now);
  const leaving = now === "leaving";

  // What the dialog showed when it was last open, for the moment it takes to leave.
  const last = React.useRef(props);
  React.useLayoutEffect(() => {
    if (open) last.current = props;
  });
  const { title, subtitle, children, className } = open ? props : last.current;

  React.useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setPhase("gone"), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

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
    // Dims the strip the page keeps for its scrollbar (see `html[data-dimmed]` in globals.css).
    document.documentElement.dataset.dimmed = "";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      delete document.documentElement.dataset.dimmed;
    };
  }, [open, onClose]);

  if (now === "gone") return null;

  return (
    <div
      // !m-0: a dialog rendered inside a `space-y-*` parent would take that rule's top margin
      // and sit below the top of the window, leaving a strip of the page uncovered.
      className={cn(
        "fixed inset-0 z-50 !m-0 flex items-center justify-center p-4",
        leaving && "pointer-events-none",
      )}
      // While it leaves it is no longer a dialog: nothing can be done in it.
      role={leaving ? undefined : "dialog"}
      aria-modal={leaving ? undefined : "true"}
      aria-hidden={leaving ? "true" : undefined}
      aria-labelledby={!leaving && title ? titleId : undefined}
    >
      {/* The page steps back: dimmed, not blurred, so the dialog is the one thing in focus. */}
      <div
        className={cn(
          "absolute inset-0 bg-black/30 dark:bg-black/50",
          leaving ? "animate-fade-out" : "animate-fade-in",
        )}
        onClick={leaving ? undefined : onClose}
      />
      <div
        ref={panelRef}
        className={cn(
          "relative z-10 flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border/60 bg-card shadow-pop",
          leaving ? "animate-sheet-out" : "animate-sheet-in",
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border/70 px-5 py-4">
          <div className="min-w-0">
            {title && (
              <div
                id={titleId}
                dir="auto"
                className="truncate text-[1.0625rem] font-semibold leading-6 tracking-[-0.012em]"
              >
                {title}
              </div>
            )}
            {subtitle && (
              <div className="mt-0.5 truncate text-sm text-muted-foreground">{subtitle}</div>
            )}
          </div>
          <button
            onClick={onClose}
            tabIndex={leaving ? -1 : undefined}
            className="-mr-1.5 -mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-[transform,background-color,color] duration-150 ease-out hover:bg-accent hover:text-foreground active:scale-[0.94]"
            aria-label="Close"
          >
            <X className="h-4 w-4" strokeWidth={2.5} />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
