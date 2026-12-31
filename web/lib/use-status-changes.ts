"use client";

import * as React from "react";

import { useToast } from "@/components/ui/toast";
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
  const table = row?.closest("table");
  if (!row || !table) return false;
  const top = table.getBoundingClientRect().top + row.offsetTop;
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

/**
 * Changing the status of a job on the list: it shows at once, the job glides to its new place, and
 * a notice offers to take it back.
 */
export function useStatusChanges({
  rows,
  glide,
  changeRow,
  onSaved,
}: {
  /** The jobs on the list now. */
  rows: () => Application[];
  glide: (...leads: string[]) => void;
  changeRow: (num: string, change: Partial<Application>) => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  /** The job whose place just changed; the list takes it from here. */
  const [moved, setMoved] = React.useState<string | null>(null);
  const focusRef = React.useRef<{ num: string; before: string[] } | null>(null);

  const latest = React.useRef({ rows, glide, changeRow, onSaved });
  React.useLayoutEffect(() => {
    latest.current = { rows, glide, changeRow, onSaved };
  });

  const [changes] = React.useState(() =>
    statusChanges({
      save: (num, newStatus) => patch<SavedChange>({ num, newStatus }),
      undo: (num, undoChange) => patch<UndoneChange>({ num, undoChange }),
      show: (num, now) => {
        const row = latest.current.rows().find((app) => app.num === num);
        if (row && row.status !== now.status) {
          latest.current.glide(num, `${num}-detail`);
          setMoved(num);
        }
        latest.current.changeRow(num, withStatus(now));
      },
    }),
  );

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

  const act = React.useCallback(
    async (app: Application, ask: () => Promise<Outcome>, failure: string) => {
      focusRef.current = { num: app.num, before: drawnRows() };
      const outcome = await ask();
      switch (outcome.state) {
        case "overtaken":
          return;
        case "failed":
          toast.dismiss(`status-${app.num}`);
          toast.error(failure, outcome.message);
          return;
        case "elsewhere":
          toast.dismiss(`status-${app.num}`);
          toast.info(
            "This job was changed somewhere else",
            `${app.company} is now ${label(outcome.status)}.`,
          );
      }
      latest.current.onSaved();
    },
    [toast],
  );

  const changeStatus = React.useCallback(
    (app: Application, to: string) => {
      toast.toast({
        key: `status-${app.num}`,
        variant: "success",
        title: `Moved to ${label(to)}`,
        description: `${app.company} · ${app.role}`,
        action: {
          label: "Undo",
          run: () => void act(app, () => changes.undo(app.num), "Couldn't undo that"),
        },
      });
      void act(app, () => changes.change(app, to), "Couldn't change the status");
    },
    [act, changes, toast],
  );

  return {
    changeStatus,
    overlay: changes.overlay,
    moved,
    /** To be called once the list has dealt with `moved`. */
    settleMoved: React.useCallback(() => setMoved(null), []),
  };
}
