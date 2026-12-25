"use client";

import * as React from "react";
import { Check, Pencil, Undo2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { editMaxLength, isUnchangedText, lineBadges, type BadgeTone } from "@/lib/tailored-resume";
import { cn } from "@/lib/utils";
import { TAILOR_ERRORS, TAILOR_LINE_MAX_CHARS, type Line } from "../../src/lib/tailor";

// The theme's yellow and blue are too light to read as 12 px text on their own tint in the light
// theme (2.7:1 and 3.8:1), so the light theme uses darker shades here; dark keeps the theme's.
const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  blue: "bg-ctp-blue/15 text-blue-700 dark:text-ctp-blue",
  amber: "bg-ctp-yellow/15 text-amber-800 dark:text-ctp-yellow",
};

// Busy buttons are aria-disabled with a click guard, never `disabled`: a focused button that
// becomes disabled loses keyboard focus. Button's own disabled styles don't apply, so these do.
const BUSY = "aria-disabled:pointer-events-none aria-disabled:opacity-50";

/** An open edit box, as the review sees it. */
export interface OpenEdit {
  /** The line's text when the box opened, and the box's text now. */
  read: () => { original: string; text: string };
  /** Puts focus back in the box. */
  focus: () => void;
}

/**
 * One résumé line beside the CV line it came from, with its badges. "Revert" puts the CV line
 * back; "Edit" lets the user write their own. Saving is the review's job (`onSave`): it resolves
 * false when the save failed, and the review has already said why.
 */
export function TailoredLine({
  original,
  line,
  disabled,
  onSave,
  registerEdit,
}: {
  /** The CV line this one came from; empty when the CV no longer has it. */
  original: string;
  line: Line;
  /** No changes now: a job is working on the résumé, or another save is running. */
  disabled: boolean;
  onSave: (text: string) => Promise<boolean>;
  /** Called when the edit box opens. The function it returns is called when the box closes. */
  registerEdit?: (edit: OpenEdit) => () => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [text, setText] = React.useState(line.text);
  const [saving, setSaving] = React.useState(false);
  const [focusNext, setFocusNext] = React.useState<"box" | "edit" | null>(null);
  const editRef = React.useRef<HTMLButtonElement>(null);
  const boxRef = React.useRef<HTMLTextAreaElement>(null);
  /** The line's text when the edit box opened. */
  const startRef = React.useRef(line.text);
  const id = React.useId();
  const busy = disabled || saving;

  // The review sees the open box: it holds "Approve" until the box closes, and asks before
  // closing while the box holds a change.
  React.useEffect(() => {
    if (!editing || !registerEdit) return;
    return registerEdit({
      read: () => ({
        original: startRef.current,
        text: boxRef.current?.value ?? startRef.current,
      }),
      focus: () => boxRef.current?.focus(),
    });
  }, [editing, registerEdit]);

  // Focus follows the change: into the box when it opens, back to "Edit" when it closes or the
  // "Revert" button that was pressed goes away.
  React.useEffect(() => {
    if (focusNext === null) return;
    if (focusNext === "box" && boxRef.current) {
      const box = boxRef.current;
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
    if (focusNext === "edit") editRef.current?.focus();
    setFocusNext(null);
  }, [focusNext]);

  function startEditing() {
    if (busy) return;
    startRef.current = line.text;
    setText(line.text);
    setEditing(true);
    setFocusNext("box");
  }

  function cancel() {
    if (saving) return;
    setEditing(false);
    setFocusNext("edit");
  }

  async function save(next: string) {
    if (busy) return;
    setSaving(true);
    try {
      // Not saved: the review has shown and logged why. An edit stays open, so it can be saved
      // again.
      if (await onSave(next)) {
        setEditing(false);
        setFocusNext("edit");
      }
    } catch (err) {
      // `onSave` reports a refused save by resolving false, so a throw here is a bug. Its name
      // only: a message could quote the line.
      console.error(
        `[tailored-resume] saving a line failed (${err instanceof Error ? err.name : "unknown error"})`,
      );
    } finally {
      setSaving(false);
    }
  }

  const badges = lineBadges(line.flags);
  const trimmed = text.trim();
  // The server caps only the user's own words: not an unchanged line, nor the CV line.
  const ownWords =
    !isUnchangedText(line.text, text) && trimmed !== "" && trimmed !== original.trim();
  const tooLong = ownWords && trimmed.length > TAILOR_LINE_MAX_CHARS;

  return (
    <div className="grid gap-x-6 gap-y-3 rounded-lg border border-border/70 bg-background/40 p-3 md:grid-cols-2">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Your CV
        </p>
        <p dir="auto" className="mt-1 break-words text-sm text-muted-foreground">
          {original || <span className="italic">No matching line in your CV</span>}
        </p>
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Tailored
          </p>
          {badges.map((badge, i) => (
            <span
              key={i}
              className={cn(
                // break-all: a long unbroken word in "Put back: …" wraps inside the review.
                "break-all rounded-md px-1.5 py-0.5 text-xs font-medium",
                BADGE_TONES[badge.tone],
              )}
            >
              {badge.label}
            </span>
          ))}
        </div>

        {editing ? (
          <div className="mt-1.5">
            <label htmlFor={`${id}-box`} className="sr-only">
              Your words for this line
            </label>
            <textarea
              id={`${id}-box`}
              ref={boxRef}
              dir="auto"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                // Escape closes this box, not the review: Modal listens for it on the document.
                e.preventDefault();
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
                cancel();
              }}
              maxLength={editMaxLength(line.text)}
              readOnly={saving}
              rows={3}
              aria-describedby={`${id}-count`}
              className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                aria-disabled={busy}
                onClick={() => void save(text)}
                className={BUSY}
              >
                {saving ? (
                  <Spinner decorative className="h-3.5 w-3.5" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Save
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-disabled={saving}
                onClick={cancel}
                className={BUSY}
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </Button>
              <p
                id={`${id}-count`}
                className={cn(
                  "text-xs tabular-nums",
                  tooLong ? "text-ctp-red" : "text-muted-foreground",
                )}
              >
                {text.length}/{TAILOR_LINE_MAX_CHARS} characters.
                {tooLong && ` ${TAILOR_ERRORS.lineTooLong}`}
                {trimmed === "" && " Saving an empty line puts back your CV line."}
              </p>
            </div>
          </div>
        ) : (
          <>
            <p dir="auto" className="mt-1 break-words text-sm text-foreground">
              {line.text}
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {original !== "" && !isUnchangedText(line.text, original) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-disabled={busy}
                  onClick={() => void save(original)}
                  className={BUSY}
                >
                  {saving ? (
                    <Spinner decorative className="h-3.5 w-3.5" />
                  ) : (
                    <Undo2 className="h-3.5 w-3.5" />
                  )}
                  Revert
                </Button>
              )}
              <Button
                ref={editRef}
                type="button"
                variant="outline"
                size="sm"
                aria-disabled={busy}
                onClick={startEditing}
                className={BUSY}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
