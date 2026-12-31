"use client";

import * as React from "react";
import { Check, ChevronDown } from "lucide-react";

import { STATUS_DOT as DOT, StatusBadge } from "@/components/status-badge";
import { Spinner } from "@/components/ui/spinner";
import { normalizeStatus, statusLabel, STATUS_OPTIONS } from "@/lib/status";
import { useLeaving } from "@/lib/use-leaving";
import { cn } from "@/lib/utils";

const MENU_WIDTH = 176;
/** Kept clear between the menu and its trigger, and between the menu and the window's edge. */
const GAP = 4;
const EDGE = 8;
/** The length of `animate-scale-out`. */
const LEAVE_MS = 120;

/**
 * Click-to-open status picker. Replaces the cramped native <select>: the status
 * itself is the trigger, and the menu shows each option with its dot and the
 * current one checked.
 *
 * The menu is placed against the window, not the row: the table clips what
 * overflows it, so a menu positioned inside the last rows would be cut off. As a
 * popover it is drawn above the whole page, so a row that glides doesn't take it
 * along. It opens upward when there is no room below, and closes when the page
 * scrolls.
 */
export function StatusSelect({
  status,
  saving,
  onChange,
  align = "start",
}: {
  status: string;
  saving: boolean;
  onChange: (next: string) => void;
  /** The side the menu opens from: "end" where the picker sits at the right edge. */
  align?: "start" | "end";
}) {
  const [open, setOpen] = React.useState(false);
  const [place, setPlace] = React.useState<React.CSSProperties | null>(null);
  const ref = React.useRef<HTMLDivElement>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const phase = useLeaving(open, LEAVE_MS);
  const norm = normalizeStatus(status);

  // Measured once the menu is in the page, before it is painted, so it never jumps.
  React.useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    // Without popovers (Safari before 17) it is an element like any other, and shows as it is.
    if (menu?.showPopover && !menu.matches(":popover-open")) menu.showPopover();
    const trigger = triggerRef.current?.getBoundingClientRect();
    const height = menuRef.current?.offsetHeight ?? 0;
    if (!trigger) return;
    const below = window.innerHeight - trigger.bottom;
    const up = below < height + GAP + EDGE && trigger.top > below;
    const wanted = align === "end" ? trigger.right - MENU_WIDTH : trigger.left;
    const left = Math.max(EDGE, Math.min(wanted, window.innerWidth - MENU_WIDTH - EDGE));
    setPlace({
      left,
      ...(up ? { bottom: window.innerHeight - trigger.top + GAP } : { top: trigger.bottom + GAP }),
      transformOrigin: `${up ? "bottom" : "top"} ${align === "end" ? "right" : "left"}`,
    });
  }, [open, align]);

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    // Capture: the page scrolls, and so can a dialog or a list around the picker.
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={saving}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Change status"
        className="-ml-2 inline-flex h-8 items-center gap-1.5 rounded-full px-2 transition-[background-color,transform] duration-150 ease-out hover:bg-foreground/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] disabled:opacity-60 aria-expanded:bg-foreground/[0.08]"
      >
        <StatusBadge status={norm} />
        {saving ? (
          <Spinner className="h-3 w-3 text-muted-foreground" />
        ) : (
          <ChevronDown
            className={cn(
              "h-3 w-3 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
          />
        )}
      </button>

      {phase !== "gone" && (
        <div
          ref={menuRef}
          popover="manual"
          role="listbox"
          inert={!open}
          style={place ?? { visibility: "hidden" }}
          className={cn(
            "popover fixed inset-auto z-40 m-0 w-44 overflow-hidden p-1 text-foreground",
            open ? "animate-scale-in" : "animate-scale-out",
          )}
        >
          {STATUS_OPTIONS.map((s) => {
            const sn = normalizeStatus(s);
            const active = sn === norm;
            return (
              <button
                key={s}
                role="option"
                aria-selected={active}
                onClick={() => {
                  setOpen(false);
                  if (!active) onChange(s);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[0.8125rem] transition-colors duration-100 hover:bg-foreground/[0.08]",
                  active && "font-medium",
                )}
              >
                <span
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    DOT[sn] ?? "bg-muted-foreground/60",
                  )}
                />
                <span className="flex-1">{statusLabel(sn)}</span>
                {active && <Check className="h-3.5 w-3.5 text-primary" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
