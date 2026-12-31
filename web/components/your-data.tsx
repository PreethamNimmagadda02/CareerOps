"use client";

import * as React from "react";
import { signOut } from "next-auth/react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { FOLD_MS, useLeaving } from "@/lib/use-leaving";
import { canConfirmDelete, deleteMyAccount, downloadMyData } from "@/lib/your-data";
import { BRAND } from "../../src/lib/brand";

/** Where signing out lands after a delete: the login page then says the account is deleted. */
const DELETED_CALLBACK = "/login?deleted=1";

/** Hand the browser a file to save, through a temporary download link. */
function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // A moment later, so the browser has started the download before the URL goes.
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** Sign out after a delete. If that fails, Auth.js's own page ends the session instead. */
function signOutAfterDelete() {
  return signOut({ callbackUrl: DELETED_CALLBACK }).catch(() => {
    window.location.assign("/api/auth/signout");
  });
}

/**
 * The profile's "Your data" tab: download everything the product keeps, or delete the account.
 *
 * Busy buttons are `aria-disabled`, not `disabled`, so the focused button keeps focus while a
 * request runs (a delete can wait up to ~15 s for a run to stop) and its error can be retried
 * from the keyboard. The final delete button is truly `disabled` until DELETE is typed.
 */
export function YourData() {
  const inputId = React.useId();
  const warningId = React.useId();
  const openerRef = React.useRef<HTMLButtonElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const focusOpener = React.useRef(false);

  const [downloading, setDownloading] = React.useState(false);
  const [downloadError, setDownloadError] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const phase = useLeaving(confirming, FOLD_MS);
  const [typed, setTyped] = React.useState("");
  const [deleting, setDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [announcement, setAnnouncement] = React.useState("");

  // Opening the confirm step puts the cursor in its box; closing it returns focus to the opener.
  React.useEffect(() => {
    if (confirming) {
      inputRef.current?.focus();
    } else if (focusOpener.current) {
      focusOpener.current = false;
      openerRef.current?.focus();
    }
  }, [confirming]);

  async function download() {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    setAnnouncement("Preparing your data…");
    const result = await downloadMyData({ fetch: window.fetch.bind(window), save: saveFile });
    setDownloading(false);
    if (result.ok) {
      setAnnouncement("Your download has started.");
    } else {
      setAnnouncement("");
      setDownloadError(result.error);
    }
  }

  function cancelDelete() {
    if (deleting) return;
    focusOpener.current = true;
    setConfirming(false);
    setTyped("");
    setDeleteError(null);
  }

  async function confirmDelete(event: React.FormEvent) {
    event.preventDefault();
    if (deleting || !canConfirmDelete(typed)) return;
    setDeleting(true);
    setDeleteError(null);
    setAnnouncement("Deleting your account…");
    const result = await deleteMyAccount({
      fetch: window.fetch.bind(window),
      signOut: signOutAfterDelete,
    });
    if (result.ok) {
      // Signing out is taking the page away; stay busy until it does.
      setAnnouncement("Your account is deleted. Signing you out…");
      return;
    }
    setDeleting(false);
    setAnnouncement("");
    setDeleteError(result.error);
  }

  return (
    <div className="surface space-y-5 p-5 sm:p-6">
      <div className="space-y-1">
        <h2 className="h-section">Your data</h2>
        <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
          Download a copy of everything {BRAND.name} keeps about you, or delete your account.{" "}
          <a
            href="/privacy"
            className="font-medium underline transition-colors duration-150 hover:text-foreground"
          >
            How we handle your data
          </a>
        </p>
      </div>

      <div className="space-y-3 border-t border-border/70 pt-5">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Download my data</h3>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            One file with your profile, CV, jobs, notes and history. Your résumé, reports and
            tailored PDFs are listed by name.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          aria-disabled={downloading || undefined}
          onClick={() => void download()}
          className="min-h-11 aria-disabled:pointer-events-none aria-disabled:opacity-60"
        >
          {downloading && <Spinner decorative className="h-4 w-4" />}
          {downloading ? "Preparing…" : "Download my data"}
        </Button>
        {downloadError && (
          <p role="alert" className="notice-error">
            {downloadError}
          </p>
        )}
      </div>

      <div className="space-y-3 border-t border-border/70 pt-5">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Delete my account</h3>
          <p id={warningId} className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            This deletes your account and everything in it: profile, résumé, jobs, notes, reports
            and tailored résumés. You&apos;ll be signed out. This can&apos;t be undone.
          </p>
        </div>

        {phase !== "gone" && (
          <form
            onSubmit={(e) => void confirmDelete(e)}
            className="expand"
            data-leaving={confirming ? undefined : ""}
            inert={!confirming}
          >
            {/* Room for the focus rings, which the opening panel would otherwise clip. */}
            <div className="-m-1 space-y-3 p-1">
              <div className="space-y-1.5">
                <label htmlFor={inputId} className="label block">
                  Type DELETE to confirm
                </label>
                <input
                  ref={inputRef}
                  id={inputId}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") cancelDelete();
                  }}
                  readOnly={deleting}
                  aria-describedby={warningId}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="field h-11 max-w-xs"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={!canConfirmDelete(typed)}
                  aria-disabled={deleting || undefined}
                  className="min-h-11 aria-disabled:pointer-events-none aria-disabled:opacity-60"
                >
                  {deleting && <Spinner decorative className="h-4 w-4" />}
                  {deleting ? "Deleting…" : "Delete my account"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={cancelDelete}
                  disabled={deleting}
                  className="min-h-11"
                >
                  Cancel
                </Button>
              </div>
              {deleteError && (
                <p role="alert" className="notice-error">
                  {deleteError}
                </p>
              )}
            </div>
          </form>
        )}
        {!confirming && (
          <Button
            ref={openerRef}
            type="button"
            variant="outline"
            onClick={() => setConfirming(true)}
            className="min-h-11 text-destructive hover:border-destructive/40 hover:bg-destructive/10"
          >
            Delete my account
          </Button>
        )}
      </div>

      {/* Last, since `space-y` puts a gap above whatever follows it. */}
      <div role="status" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}
