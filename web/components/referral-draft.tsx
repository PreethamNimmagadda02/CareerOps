"use client";

import * as React from "react";
import { Copy, Handshake } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { buildReferralDraft, canCopyReferral, referralHints } from "@/lib/referral-draft";
import type { Application } from "@/lib/types";

/** Verdicts strong enough to be worth asking someone for a referral. */
const REFERRAL_VERDICTS = ["APPLY_NOW", "APPLY_WITH_TWEAKS"];

/**
 * A referral request the candidate edits and copies to send themselves; nothing
 * is sent from here. Copy stays off until every [placeholder] is replaced.
 */
export function ReferralDraft({
  app,
  senderName,
  onCopied,
}: {
  app: Application;
  senderName: string | null;
  /** Called once the text is on the clipboard, so the copy can be recorded. */
  onCopied: (num: string) => void;
}) {
  const toast = useToast();
  // null until first opened, so the draft picks up the signed-in name by then.
  const [text, setText] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);

  if (!app.recommendation || !REFERRAL_VERDICTS.includes(app.recommendation)) return null;

  const hints = referralHints(app.dimensions);
  const draft = text ?? "";
  const copyable = canCopyReferral(draft);

  function show() {
    setText(
      (cur) => cur ?? buildReferralDraft({ company: app.company, role: app.role, senderName }),
    );
    setOpen(true);
  }

  async function copy() {
    if (!canCopyReferral(draft)) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard is not available");
      await navigator.clipboard.writeText(draft);
    } catch {
      toast.error("Couldn't copy", "Select the text and copy it yourself.");
      return;
    }
    toast.success("Copied", "Paste it into your message to them.");
    onCopied(app.num);
  }

  if (!open) {
    return (
      <div className="mt-4">
        <Button size="sm" variant="outline" onClick={show}>
          <Handshake className="h-3.5 w-3.5" /> Ask for a referral
        </Button>
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-md border border-border bg-card/40 p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Handshake className="h-3.5 w-3.5" /> Ask for a referral
      </p>
      {hints.length > 0 && (
        <div className="mt-2">
          <p className="text-xs font-medium text-muted-foreground">From your report</p>
          <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-sm text-foreground">
            {hints.map((hint, i) => (
              <li key={`${i}-${hint}`}>{hint}</li>
            ))}
          </ul>
        </div>
      )}
      <textarea
        value={draft}
        onChange={(e) => setText(e.target.value)}
        rows={10}
        aria-label="Referral request"
        className="mt-2 w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50"
      />
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void copy()} disabled={!copyable}>
          <Copy className="h-3.5 w-3.5" /> Copy
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Close
        </Button>
        {!copyable && (
          <span className="text-xs text-muted-foreground">
            Replace the [bracketed] parts with your own words to copy it.
          </span>
        )}
      </div>
    </div>
  );
}
