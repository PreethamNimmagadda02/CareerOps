"use client";

import * as React from "react";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/spinner";
import { JD_PASTE_MAX_CHARS } from "@/lib/limits";

const inputCls = "field h-10";

/**
 * "Track a job you found" — paste a link from anywhere (LinkedIn, a company
 * site, a referral) and it joins the tracker like a scanned role, so it gets
 * scored against the CV and can move through Applied → Interview → Offer.
 */
export function AddJobDialog({
  open,
  onClose,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  /** Called after the job is saved. */
  onAdded: () => void;
}) {
  const [url, setUrl] = React.useState("");
  const [company, setCompany] = React.useState("");
  const [role, setRole] = React.useState("");
  const [location, setLocation] = React.useState("");
  const [jdText, setJdText] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // What was typed stays when the window closes, so that a swipe loses nothing. Once the job is
  // added the next one starts empty.
  const empty = () => {
    setUrl("");
    setCompany("");
    setRole("");
    setLocation("");
    setJdText("");
  };
  React.useEffect(() => {
    if (open) setError(null);
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, company, role, location, jdText }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't add this job");
      onAdded();
      onClose();
      empty();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Track a job you found"
      subtitle="Paste a link from any job site. We'll score it against your CV."
      className="max-w-lg"
    >
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="label mb-1.5 block">Job link</span>
          <input
            className={inputCls}
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://jobs.example.com/backend-engineer"
            autoFocus
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label mb-1.5 block">Company</span>
            <input
              className={inputCls}
              dir="auto"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Northwind"
            />
          </label>
          <label className="block">
            <span className="label mb-1.5 block">Job title</span>
            <input
              className={inputCls}
              dir="auto"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="Backend Engineer"
            />
          </label>
        </div>
        <label className="block">
          <span className="label mb-1.5 block">
            Location <span className="font-normal">(optional)</span>
          </span>
          <input
            className={inputCls}
            dir="auto"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="City, country, or Remote"
          />
        </label>
        <label className="block">
          <span className="label mb-1.5 block">
            Job description <span className="font-normal">(optional)</span>
          </span>
          <textarea
            className="field resize-y"
            dir="auto"
            rows={4}
            maxLength={JD_PASTE_MAX_CHARS}
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            placeholder="Paste it if the link needs a login. We'll score from this text."
          />
        </label>
        <p className="text-xs text-muted-foreground">
          If we already know this posting, we fill in the company, title and location for you.
        </p>
        {error && (
          <p role="alert" className="notice-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !url.trim()}>
            {saving ? <Spinner className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            Add job
          </Button>
        </div>
      </form>
    </Modal>
  );
}
