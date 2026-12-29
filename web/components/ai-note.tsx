import Link from "next/link";

import { aiProviderNames } from "@/lib/privacy";
import { cn } from "@/lib/utils";

/**
 * One line on the résumé upload step saying who reads the résumé. The link opens a new tab,
 * so an upload in progress isn't left behind.
 */
export function AiNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs leading-relaxed text-muted-foreground", className)}>
      {`Your résumé is sent to an AI service (${aiProviderNames()}) to fill in your profile.`}{" "}
      <Link
        href="/privacy"
        target="_blank"
        rel="noreferrer"
        className="font-medium underline transition-colors duration-150 hover:text-foreground"
      >
        Privacy
        <span className="sr-only">{" (opens in a new tab)"}</span>
      </Link>
    </p>
  );
}
