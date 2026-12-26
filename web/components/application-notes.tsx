"use client";

import * as React from "react";
import { Check } from "lucide-react";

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
  const fieldId = React.useId();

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
    <div className="mt-5 border-t border-border/70 pt-4">
      <label htmlFor={fieldId} className="label mb-1.5 block">
        Your notes
      </label>
      <textarea
        id={fieldId}
        dir="auto"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={NOTES_MAX_CHARS}
        rows={3}
        placeholder="Recruiter, interview dates, what they asked, salary discussed…"
        className="field resize-y"
      />
      <div className="mt-2 flex items-center gap-3">
        <Button size="sm" variant="outline" onClick={save} disabled={!dirty || saving}>
          {saving ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
          Save notes
        </Button>
        {!dirty && savedValue && (
          <span className="animate-fade-in text-xs text-muted-foreground">Saved</span>
        )}
      </div>
    </div>
  );
}
