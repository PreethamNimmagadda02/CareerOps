import { cookies, headers } from "next/headers";

import { AlertsProvider } from "@/components/alerts-provider";
import { Dashboard } from "@/components/dashboard";
import { KeptPages, PageOutlet } from "@/components/kept-pages";
import { PageGuard } from "@/components/page-guard";
import { PipelineProvider } from "@/components/pipeline-provider";
import { ProfileView, type AccountData } from "@/components/profile-view";
import { ProgressProvider } from "@/components/progress-provider";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { TimeZoneProvider } from "@/components/time-zone";
import { ToastProvider } from "@/components/ui/toast";
import { readAccountData } from "@/lib/account-data";
import { readDashboardData, readShellData, type ShellData } from "@/lib/page-data";
import { SEEN_SCORE_COOKIE, seenScoreFrom } from "@/lib/seen-score";
import { signedInUser } from "@/lib/signed-in-user";
import { timeZoneFromCookies } from "../../../src/lib/dates";

const NOTHING: ShellData = { alerts: null, progress: null, job: null };

/** The profile's data; null when it can't be read, and the browser then asks for it. */
async function accountOrNull(userId: string): Promise<AccountData | null> {
  try {
    return (await readAccountData(userId)) as AccountData;
  } catch (err) {
    console.error("[page] couldn't read the profile:", err instanceof Error ? err.name : "unknown error");
    return null;
  }
}

/**
 * Authenticated app shell — persistent header chrome above every signed-in
 * page, and the footer's privacy link below it. The login route lives outside
 * this group with no header (only the footer), and never polls for new
 * matches, follows a run or loads progress: those providers are mounted only
 * here. What they show first comes with the page.
 *
 * So do the pipeline and the profile themselves, both of them, once the user is set up: a layout
 * stays while its pages change, so each is there, as it was left, when the other's link is
 * clicked (`components/kept-pages.tsx`). Their own pages have nothing more to add.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // The page reads the same user, and fails inside `error.tsx`, which doesn't cover this layout.
  const user = await signedInUser().catch(() => null);
  const [jar, sent] = await Promise.all([cookies(), headers()]);
  const zone = timeZoneFromCookies(sent.get("cookie"));
  // Without a user the page itself redirects.
  const [shell, jobs, account] = await Promise.all([
    user ? readShellData(user.id, zone) : NOTHING,
    user?.onboardedAt ? readDashboardData(user.id) : null,
    user?.onboardedAt ? accountOrNull(user.id) : null,
  ]);
  const pages: Record<string, React.ReactNode> = user?.onboardedAt
    ? {
        "/": (
          <PageGuard>
            <Dashboard
              name={user.name}
              seenScore={seenScoreFrom(jar.get(SEEN_SCORE_COOKIE)?.value)}
              initial={jobs}
            />
          </PageGuard>
        ),
        "/profile": (
          <PageGuard>
            <ProfileView initial={account} />
          </PageGuard>
        ),
      }
    : {};

  return (
    <TimeZoneProvider zone={zone}>
      <ToastProvider>
        <PipelineProvider job={shell.job}>
          <AlertsProvider initial={shell.alerts}>
            <ProgressProvider initial={shell.progress}>
              <KeptPages pages={pages}>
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
                    <PageOutlet>{children}</PageOutlet>
                  </main>
                  <SiteFooter />
                </div>
              </KeptPages>
            </ProgressProvider>
          </AlertsProvider>
        </PipelineProvider>
      </ToastProvider>
    </TimeZoneProvider>
  );
}
