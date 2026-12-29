import Link from "next/link";

/** The footer under the signed-in app and the login page: one link, to the privacy notice. */
export function SiteFooter() {
  return (
    <footer className="border-t border-border/70 py-2 text-center text-xs text-muted-foreground">
      <Link
        href="/privacy"
        className="inline-flex min-h-11 items-center rounded-lg px-3 transition-colors duration-150 hover:text-foreground"
      >
        Privacy
      </Link>
    </footer>
  );
}
