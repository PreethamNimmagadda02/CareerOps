import { AlertsProvider } from "@/components/alerts-provider";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

/**
 * Authenticated app shell — persistent header chrome above every signed-in
 * page, and the footer's privacy link below it. The login route lives outside
 * this group with no header (only the footer), and never polls for new
 * matches: `AlertsProvider` is mounted only here.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AlertsProvider>
      <div className="flex min-h-screen flex-col">
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SiteFooter />
      </div>
    </AlertsProvider>
  );
}
