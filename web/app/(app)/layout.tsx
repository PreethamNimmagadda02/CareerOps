import { headers } from "next/headers";

import { AlertsProvider } from "@/components/alerts-provider";
import { PipelineProvider } from "@/components/pipeline-provider";
import { ProgressProvider } from "@/components/progress-provider";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { TimeZoneProvider } from "@/components/time-zone";
import { ToastProvider } from "@/components/ui/toast";
import { readShellData, type ShellData } from "@/lib/page-data";
import { signedInUser } from "@/lib/signed-in-user";
import { timeZoneFromCookies } from "../../../src/lib/dates";

const NOTHING: ShellData = { alerts: null, progress: null, job: null };

/**
 * Authenticated app shell — persistent header chrome above every signed-in
 * page, and the footer's privacy link below it. The login route lives outside
 * this group with no header (only the footer), and never polls for new
 * matches, follows a run or loads progress: those providers are mounted only
 * here. What they show first comes with the page.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // The page reads the same user, and fails inside `error.tsx`, which doesn't cover this layout.
  const user = await signedInUser().catch(() => null);
  const zone = timeZoneFromCookies((await headers()).get("cookie"));
  // Without a user the page itself redirects.
  const shell = user ? await readShellData(user.id, zone) : NOTHING;

  return (
    <TimeZoneProvider zone={zone}>
      <ToastProvider>
        <PipelineProvider job={shell.job}>
          <AlertsProvider initial={shell.alerts}>
            <ProgressProvider initial={shell.progress}>
              <div className="flex min-h-dvh flex-col">
                {/* The first Tab stop on every page: past the header, straight to the content. */}
                <a
                  href="#main"
                  className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-foreground focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-background"
                >
                  Skip to content
                </a>
                <SiteHeader user={user} />
                <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
                  {children}
                </main>
                <SiteFooter />
              </div>
            </ProgressProvider>
          </AlertsProvider>
        </PipelineProvider>
      </ToastProvider>
    </TimeZoneProvider>
  );
}
