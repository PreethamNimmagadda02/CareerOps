"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

import { placeNotice, remainingAfter } from "@/lib/notices";
import { useGlide } from "@/lib/use-glide";
import { cn } from "@/lib/utils";

type ToastVariant = "success" | "error" | "info";

interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastItem {
  id: number;
  key?: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  duration: number;
  action?: ToastAction;
  leaving?: boolean;
}

interface ToastInput {
  title: string;
  description?: string;
  variant?: ToastVariant;
  /** Auto-dismiss after N ms (0 keeps it until closed). Default 4000, or 8000 with an action. */
  duration?: number;
  /** What the notice is about: a newer one with the same key takes its place. */
  key?: string;
  /** Takes back what the notice tells. Ctrl+Z (⌘Z) does the same while it is there. */
  action?: ToastAction;
}

interface ToastContextValue {
  toast: (input: ToastInput) => void;
  /** Takes the notice with this key away. */
  dismiss: (key: string) => void;
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = React.useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within a ToastProvider");
  return ctx;
}

const VARIANT_META: Record<ToastVariant, { icon: React.ComponentType<{ className?: string }>; color: string; ring: string }> = {
  success: { icon: CheckCircle2, color: "text-primary", ring: "" },
  error: { icon: AlertCircle, color: "text-ctp-red", ring: "border-ctp-red/40" },
  info: { icon: Info, color: "text-muted-foreground", ring: "" },
};

/** The length of `animate-toast-out`. */
const LEAVE_MS = 180;

/** Where the browser's own undo belongs to what is being typed. */
const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches("input, textarea, select"));

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);
  const idRef = React.useRef(0);
  const stackRef = React.useRef<HTMLDivElement>(null);
  const glide = useGlide(stackRef);

  const leave = React.useCallback(
    (which: (t: ToastItem) => boolean) => {
      setToasts((list) => list.map((t) => (which(t) ? { ...t, leaving: true } : t)));
      window.setTimeout(() => {
        // The others take the free place.
        glide();
        setToasts((list) => list.filter((t) => !(t.leaving && which(t))));
      }, LEAVE_MS);
    },
    [glide],
  );
  const remove = React.useCallback((id: number) => leave((t) => t.id === id), [leave]);
  const dismiss = React.useCallback((key: string) => leave((t) => t.key === key), [leave]);

  const toast = React.useCallback(
    ({ variant = "info", duration, ...input }: ToastInput) => {
      const id = ++idRef.current;
      glide();
      setToasts((list) =>
        placeNotice(list, {
          ...input,
          id,
          variant,
          duration: duration ?? (input.action ? 8000 : 4000),
        }),
      );
    },
    [glide],
  );

  // Ctrl+Z (⌘Z) runs the newest action that is still offered.
  const offered = toasts.findLast((t) => t.action && !t.leaving);
  React.useEffect(() => {
    if (!offered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      // Held down, it would take back one change after another.
      if (e.repeat) return;
      remove(offered.id);
      offered.action?.run();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [offered, remove]);

  const value = React.useMemo<ToastContextValue>(
    () => ({
      toast,
      dismiss,
      success: (title, description) => toast({ title, description, variant: "success" }),
      error: (title, description) => toast({ title, description, variant: "error", duration: 6000 }),
      info: (title, description) => toast({ title, description, variant: "info" }),
    }),
    [toast, dismiss],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div ref={stackRef} className="pointer-events-none fixed inset-x-4 bottom-4 z-[60] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-5 sm:items-end">
        {toasts.map((t) => (
          <ToastCard key={t.id} toast={t} onClose={() => remove(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ toast, onClose }: { toast: ToastItem; onClose: () => void }) {
  const meta = VARIANT_META[toast.variant];
  const Icon = meta.icon;
  const { action, leaving = false } = toast;

  // It stays while the pointer or the keyboard is on it, and then for what is left of its time.
  const [pointed, setPointed] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const held = pointed || focused;
  const leftRef = React.useRef(toast.duration);
  const closeRef = React.useRef(onClose);
  React.useEffect(() => {
    closeRef.current = onClose;
  });
  React.useEffect(() => {
    if (held || leaving || leftRef.current <= 0) return;
    const began = Date.now();
    const timer = window.setTimeout(() => closeRef.current(), leftRef.current);
    return () => {
      window.clearTimeout(timer);
      leftRef.current = remainingAfter(leftRef.current, Date.now() - began);
    };
  }, [held, leaving]);

  return (
    <div data-glide={toast.id} className="w-full max-w-sm">
    <div
      role="status"
      inert={leaving}
      onPointerEnter={(e) => setPointed(e.pointerType === "mouse")}
      onPointerLeave={() => setPointed(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className={cn(
        "popover flex w-full origin-bottom items-start gap-3 rounded-2xl p-3.5",
        leaving ? "animate-toast-out" : "pointer-events-auto animate-toast-in",
        meta.ring,
      )}
    >
      <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", meta.color)} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-snug">{toast.title}</p>
        {toast.description && (
          <p dir="auto" className="mt-0.5 break-words text-xs text-muted-foreground">
            {toast.description}
          </p>
        )}
      </div>
      {action && (
        <>
          <button
            onClick={() => {
              onClose();
              action.run();
            }}
            aria-keyshortcuts="Control+Z Meta+Z"
            className="-my-2.5 flex h-11 shrink-0 items-center rounded-full px-3 text-sm font-semibold text-primary transition-[background-color,transform] duration-150 ease-out hover:bg-foreground/[0.06] active:scale-[0.97]"
          >
            {action.label}
          </button>
          <span className="sr-only">Control Z does it too.</span>
        </>
      )}
      <button
        onClick={onClose}
        className="-mr-1 -mt-1 rounded-full p-1 text-muted-foreground transition-[background-color,color,transform] duration-150 ease-out hover:bg-foreground/[0.08] hover:text-foreground active:scale-[0.92]"
        aria-label="Dismiss"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
    </div>
  );
}
