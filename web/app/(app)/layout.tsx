import { AlertsProvider } from "@/components/alerts-provider";
import { ProgressProvider } from "@/components/progress-provider";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

/**
 * Authenticated app shell — persistent header chrome above every signed-in
 * page, and the footer's privacy link below it. The login route lives outside
 * this group with no header (only the footer), and never polls for new
 * matches or loads progress: `AlertsProvider` and `ProgressProvider` are
 * mounted only here.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AlertsProvider>
      <ProgressProvider>
        <div className="flex min-h-dvh flex-col">
          {/* The first Tab stop on every page: past the header, straight to the content. */}
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-foreground focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-background"
          >
            Skip to content
          </a>
          <SiteHeader />
          <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
            {children}
          </main>
          <SiteFooter />
        </div>
      </ProgressProvider>
    </AlertsProvider>
  );
}
