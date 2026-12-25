"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { JD_PASTE_MAX_CHARS, JD_PASTE_MIN_CHARS } from "@/lib/limits";

/**
 * Shown on a job whose page scoring couldn't read (it needs a login, or it
 * blocked the robot). The candidate pastes the description and the job is
 * scored from that text instead of staying unscored.
 */
export function PasteJobDescription({
  reason,
  onSave,
}: {
  /** Why the page couldn't be read, e.g. "the site asked for a sign-in or a robot check". */
  reason: string;
  onSave: (jdText: string) => Promise<void>;
}) {
  const [value, setValue] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const length = value.trim().length;
  const missing = JD_PASTE_MIN_CHARS - length;

  async function save() {
    setSaving(true);
    try {
      await onSave(value);
    } catch {
      /* the parent shows a toast */
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 rounded-md border border-ctp-yellow/40 bg-ctp-yellow/5 p-3">
      <p className="text-sm text-foreground">
        We couldn&apos;t read this job&apos;s description: {reason}. Paste it here and we&apos;ll
        score the job from it.
      </p>
      <textarea
        dir="auto"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={JD_PASTE_MAX_CHARS}
        rows={6}
        aria-label="Job description"
        placeholder="Paste the whole job description: what you'd do, requirements, location…"
        className="mt-2 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
      />
      <div className="mt-1.5 flex items-center gap-2">
        <Button size="sm" onClick={save} disabled={missing > 0 || saving}>
          {saving ? <Spinner className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
          Save and score
        </Button>
        {length > 0 && missing > 0 && (
          <span className="text-xs text-muted-foreground">
            Paste the whole description ({missing} more characters).
          </span>
        )}
      </div>
    </div>
  );
}
