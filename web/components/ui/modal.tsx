"use client";

import * as React from "react";
import { X } from "lucide-react";

import { useOnScreen } from "@/lib/on-screen";
import { useLast, useLeaving } from "@/lib/use-leaving";
import { useSheetDrag } from "@/lib/use-sheet-drag";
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

/** How long a dialog takes to leave: the transitions of `.window` in globals.css. */
const LEAVE_MS = 200;

/**
 * Lightweight accessible modal dialog (no external dependency).
 *
 * It dims the page behind it and arrives as one piece, coming into focus as it grows. On a phone
 * it is a sheet that rises from the bottom, and a finger can pull it down again. When it closes it
 * goes back the way it came: it stays in the page for that moment, showing what it last showed
 * (the caller has often cleared that by then), and takes no clicks or keys.
 *
 * It takes the keyboard's focus when nothing inside it does, and gives it back to what opened it.
 */
export function Modal(props: ModalProps) {
  const { open, onClose } = props;
  const titleId = React.useId();
  const panelRef = React.useRef<HTMLDivElement>(null);
  const scrimRef = React.useRef<HTMLDivElement>(null);

  // Read while rendering: a field with `autoFocus` has the focus before any effect runs.
  const openerRef = React.useRef<Element | null>(null);
  const wasOpen = React.useRef(false);
  if (open && !wasOpen.current && typeof document !== "undefined") {
    openerRef.current = document.activeElement;
  }
  const giveBack = React.useCallback(() => {
    const opener = openerRef.current;
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  }, []);
  // Not when the effect is cleaned up: React would give the focus to the closing window again.
  React.useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open && wasOpen.current) giveBack();
    if (open && panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open, giveBack]);
  // Taken off the page while it is open.
  React.useLayoutEffect(() => () => void (wasOpen.current && giveBack()), [giveBack]);

  // A window belongs to its page. Once another page is the one on screen (`kept-pages.tsx`), it
  // closes: left open, it would hold that page's scrolling and its keys.
  const onScreen = useOnScreen();
  React.useEffect(() => {
    if (open && !onScreen) onClose();
  }, [open, onScreen, onClose]);

  const thrown = useSheetDrag({ panel: panelRef, scrim: scrimRef, open, onClose });
  const phase = useLeaving(open, thrown.current ?? LEAVE_MS);
  const leaving = phase === "leaving";
  const { title, subtitle, children, className } = useLast(props, open);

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
      // The panel itself has the focus at first: it counts as neither end.
      const inside = active !== panel && panel.contains(active);
      const next = wrapFocus(items, active, inside, e.shiftKey);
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

  if (phase === "gone") return null;

  return (
    <div
      // !m-0: a dialog rendered inside a `space-y-*` parent would take that rule's top margin
      // and sit below the top of the window, leaving a strip of the page uncovered.
      className={cn(
        "fixed inset-0 z-50 !m-0 flex items-end justify-center sm:items-center sm:p-4",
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
        ref={scrimRef}
        data-leaving={leaving ? "" : undefined}
        className="window-scrim absolute inset-0 bg-black/30 dark:bg-black/50"
        onClick={leaving ? undefined : onClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        data-leaving={leaving ? "" : undefined}
        className={cn(
          "window relative z-10 flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border-t border-border/60 bg-card outline-none max-sm:!max-w-none sm:max-h-[88dvh] sm:rounded-2xl sm:border sm:shadow-pop",
          className,
        )}
      >
        {/* On a phone this is what a finger takes the window by, wherever its content is. */}
        <div
          data-sheet-head=""
          className="relative flex items-start justify-between gap-4 border-b border-border/70 px-5 pb-4 pt-5 max-sm:touch-none sm:pt-4"
        >
          <span
            aria-hidden="true"
            className="absolute left-1/2 top-2 h-[5px] w-9 -translate-x-1/2 rounded-full bg-foreground/20 sm:hidden"
          />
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
        <div className="overflow-y-auto overscroll-contain px-5 py-4 max-sm:pb-8">{children}</div>
      </div>
    </div>
  );
}
