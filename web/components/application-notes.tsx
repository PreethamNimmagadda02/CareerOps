"use client";

import * as React from "react";
import { Check, NotebookPen } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { NOTES_MAX_CHARS } from "@/lib/limits";

/**
 * The candidate's private notes on one application — recruiter name,
 * interview dates, what they asked, salary discussed. Saved on demand.
 */
export function ApplicationNotes({
  initial,
  onSave,
}: {
  initial: string | null;
  onSave: (notes: string) => Promise<void>;
}) {
  const [value, setValue] = React.useState(initial ?? "");
  const [saving, setSaving] = React.useState(false);
  const [savedValue, setSavedValue] = React.useState(initial ?? "");
  const dirty = value !== savedValue;

  async function save() {
    setSaving(true);
    try {
      await onSave(value);
      setSavedValue(value);
    } catch {
      /* the parent shows a toast; the text stays unsaved so it can be retried */
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 border-t border-border/50 pt-3">
      <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <NotebookPen className="h-3.5 w-3.5" /> Your notes
      </label>
      <textarea
        dir="auto"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={NOTES_MAX_CHARS}
        rows={3}
        placeholder="Recruiter, interview dates, what they asked, salary discussed…"
        className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
      />
      <div className="mt-1.5 flex items-center gap-2">
        <Button size="sm" onClick={save} disabled={!dirty || saving}>
          {saving ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
          Save notes
        </Button>
        {!dirty && savedValue && <span className="text-xs text-muted-foreground">Saved</span>}
      </div>
    </div>
  );
}
