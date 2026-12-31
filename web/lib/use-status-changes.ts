"use client";

import * as React from "react";

import { useToast } from "@/components/ui/toast";
import { shiftOf } from "./motion";
import {
  focusAfterMove,
  statusChanges,
  withStatus,
  type Outcome,
  type SavedChange,
  type UndoneChange,
} from "./status-changes";
import { normalizeStatus, statusLabel } from "./status";
import type { Application } from "./types";

const label = (status: string) => statusLabel(normalizeStatus(status));

/** Sends one change of a job. Throws words the person can use. */
async function patch<T>(body: object): Promise<T> {
  const res = await fetch("/api/applications", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    // The list already shows it: closing the page mustn't lose it.
    keepalive: true,
  }).catch(() => {
    throw new Error("Check your connection and try again.");
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error("You're signed out. Sign in and try again.");
  if (res.status === 404) throw new Error("This job isn't in your list any more.");
  if (!res.ok) throw new Error(data.error || "Please try again.");
  return data as T;
}

/** The jobs whose rows are in the page, in order. */
const drawnRows = (): string[] =>
  [...document.querySelectorAll('#jobs tr[id^="app-"]')].map((row) => row.id.slice("app-".length));

/** Whether a job's row can be seen whole, wherever a glide draws it at the moment. */
function onScreen(num: string): boolean {
  const row = document.getElementById(`app-${num}`);
  if (!row) return false;
  const top = row.getBoundingClientRect().top - shiftOf(row);
  // The header covers the first 64 px.
  return top >= 64 && top + row.offsetHeight <= window.innerHeight;
}

const statusButton = (num: string) =>
  // The row has two: one for phones and one for wider screens.
  [
    ...(document
      .getElementById(`app-${num}`)
      ?.querySelectorAll<HTMLElement>('button[aria-haspopup="listbox"]') ?? []),
  ].find((button) => button.getClientRects().length > 0);

interface List {
  /** The jobs on the list now. */
  rows: () => Application[];
  glide: (...leads: string[]) => void;
  changeRow: (num: string, change: Partial<Application>) => void;
  onSaved: () => void;
}

/**
 * The list on the page, or the last one there was. A notice stays when the person goes to another
 * page and comes back: its Undo is then for the list that is there now.
 */
let list: (List & { moves: (num: string) => void; keepsFocus: (num: string) => void }) | null = null;

const changes = statusChanges({
  save: (num, newStatus) => patch<SavedChange>({ num, newStatus }),
  undo: (num, undoChange) => patch<UndoneChange>({ num, undoChange }),
  show: (num, now) => {
    const row = list?.rows().find((app) => app.num === num);
    if (row && row.status !== now.status) {
      list?.glide(num, `${num}-detail`);
      list?.moves(num);
    }
    list?.changeRow(num, withStatus(now));
  },
});

async function act(
  toast: ReturnType<typeof useToast>,
  app: Application,
  ask: () => Promise<Outcome>,
  failure: string,
) {
  list?.keepsFocus(app.num);
  const outcome = await ask();
  if (outcome.state === "overtaken") return;
  if (outcome.state === "failed") {
    toast.dismiss(`status-${app.num}`);
    toast.error(failure, outcome.message);
  }
  if (outcome.state === "elsewhere") {
    toast.dismiss(`status-${app.num}`);
    toast.info(
      "This job was changed somewhere else",
      `${app.company} is now ${label(outcome.status)}.`,
    );
  }
  // After a failure too: the change before this one may have been saved.
  list?.onSaved();
}

/**
 * Changing the status of a job on the list: it shows at once, the job glides to its new place, and
 * a notice offers to take it back.
 */
export function useStatusChanges({ rows, glide, changeRow, onSaved }: List) {
  const toast = useToast();
  /** The job whose place just changed; the list takes it from here. */
  const [moved, setMoved] = React.useState<string | null>(null);
  const focusRef = React.useRef<{ num: string; before: string[] } | null>(null);

  React.useLayoutEffect(() => {
    list = {
      rows,
      glide,
      changeRow,
      onSaved,
      moves: setMoved,
      keepsFocus: (num) => (focusRef.current = { num, before: drawnRows() }),
    };
  });

  // The menu or the button that was used goes away or moves, and would take the focus along.
  React.useLayoutEffect(() => {
    const move = focusRef.current;
    if (!move) return;
    focusRef.current = null;
    const active = document.activeElement;
    const lost =
      !active ||
      active === document.body ||
      active.closest(`[inert], #app-${CSS.escape(move.num)}, [data-glide="${move.num}-detail"]`);
    if (!lost) return;
    const next = focusAfterMove({ ...move, after: drawnRows(), onScreen });
    if (next) statusButton(next)?.focus({ preventScroll: true });
  });

  const changeStatus = React.useCallback(
    (app: Application, to: string) => {
      toast.toast({
        key: `status-${app.num}`,
        variant: "success",
        title: `Moved to ${label(to)}`,
        description: `${app.company} · ${app.role}`,
        action: {
          label: "Undo",
          run: () => void act(toast, app, () => changes.undo(app.num), "Couldn't undo that"),
        },
      });
      void act(toast, app, () => changes.change(app, to), "Couldn't change the status");
    },
    [toast],
  );

  return {
    changeStatus,
    overlay: changes.overlay,
    moved,
    /** To be called once the list has dealt with `moved`. */
    settleMoved: React.useCallback(() => setMoved(null), []),
  };
}
