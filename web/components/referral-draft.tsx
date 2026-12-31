"use client";

import * as React from "react";
import { Copy, Handshake } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { buildReferralDraft, canCopyReferral, referralHints } from "@/lib/referral-draft";
import { canAskForReferral } from "@/lib/tracker-rules";
import { FOLD_MS, useLeaving } from "@/lib/use-leaving";
import type { Application, ScoreDimensionView } from "@/lib/types";

/**
 * A referral request the candidate edits and copies to send themselves; nothing
 * is sent from here. Copy stays off until every [placeholder] is replaced.
 * Closed, it is one button that sits among a row's actions; open, it takes the
 * full width under them, so render it inside a wrapping flex row.
 */
export function ReferralDraft({
  app,
  dimensions,
  senderName,
  onCopied,
}: {
  app: Application;
  /** The job's score factors, for hints on what to mention; missing while they are read. */
  dimensions: ScoreDimensionView[] | undefined;
  senderName: string | null;
  /** Called once the text is on the clipboard, so the copy can be recorded. */
  onCopied: (num: string) => void;
}) {
  const toast = useToast();
  // null until first opened, so the draft picks up the signed-in name by then.
  const [text, setText] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState(false);
  const phase = useLeaving(open, FOLD_MS);
  const openerRef = React.useRef<HTMLButtonElement>(null);
  const closed = React.useRef(false);
  // Closing it gives the focus back to the button that opened it.
  React.useEffect(() => {
    if (!open && closed.current) openerRef.current?.focus({ preventScroll: true });
    closed.current = false;
  }, [open]);

  if (!canAskForReferral(app)) return null;

  const hints = referralHints(dimensions);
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

  const opener = !open && (
    <Button ref={openerRef} size="sm" variant="outline" onClick={show}>
      <Handshake className="h-3.5 w-3.5" /> Ask for a referral
    </Button>
  );
  if (phase === "gone") return opener;

  return (
    <>
    {opener}
    <div
      className="expand order-last mt-3 basis-full"
      data-leaving={open ? undefined : ""}
      inert={!open}
      // The row's own gap above the panel goes with it.
      style={{ "--leave-mt": "-0.5rem" } as React.CSSProperties}
    >
      <div>
        <p className="h-section">Ask for a referral</p>
        {hints.length > 0 && (
          <div className="mt-2">
            <p className="label">From your report</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-sm text-foreground marker:text-muted-foreground">
              {hints.map((hint, i) => (
                <li key={`${i}-${hint}`}>{hint}</li>
              ))}
            </ul>
          </div>
        )}
        <textarea
          dir="auto"
          value={draft}
          onChange={(e) => setText(e.target.value)}
          rows={10}
          aria-label="Referral request"
          className="field mt-3 resize-y leading-relaxed"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void copy()} disabled={!copyable}>
            <Copy className="h-3.5 w-3.5" /> Copy
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              closed.current = true;
              setOpen(false);
            }}
          >
            Close
          </Button>
          {!copyable && (
            <span className="text-xs text-muted-foreground">
              Replace the [bracketed] parts with your own words to copy it.
            </span>
          )}
        </div>
      </div>
    </div>
    </>
  );
}
