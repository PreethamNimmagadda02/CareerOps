"use client";

import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";

import { useAlerts } from "@/components/alerts-provider";
import { Wordmark } from "@/components/brand";
import { useShownPath } from "@/components/kept-pages";
import { LevelChip } from "@/components/level-chip";
import { PageLink } from "@/components/page-link";
import { UserMenu, type MenuUser } from "@/components/user-menu";
import { ThemeToggle } from "@/components/theme-toggle";
import { badgeText } from "@/lib/alerts-view";
import { useScrollEdge } from "../lib/use-scroll-edge";
import { BRAND } from "../../src/lib/brand";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Pipeline" },
  { href: "/profile", label: "Profile" },
] as const;

/**
 * Persistent app chrome: the wordmark, the two places the app has, the candidate's level,
 * the new-match badge and the account. Sticky, so orientation never scrolls away: part of the
 * page while the page is at its top, frosted with a hairline once the page scrolls under it.
 */
export function SiteHeader({ user }: { user: MenuUser | null }) {
  const pathname = usePathname();
  // The page on screen: a click on the other's link shows it before the router is there.
  const shown = useShownPath();
  // During onboarding the dashboard is gated (until the first evaluation
  // completes), so we hide primary nav — no dead links that just bounce back.
  const onboarding = pathname === "/onboarding";
  const { count } = useAlerts();
  const badge = badgeText(count);
  const edge = useScrollEdge();

  return (
    <header data-edge={edge} className="chrome sticky top-0 z-30">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
        <div className="flex items-center gap-7">
          <PageLink
            href={onboarding ? "/onboarding" : "/"}
            className="rounded-md transition-opacity duration-150 hover:opacity-80"
            aria-label={`${BRAND.name} home`}
          >
            {/* A narrow phone hasn't room for the name and the bell. */}
            <Wordmark size="sm" nameClassName={badge ? "max-[374.98px]:hidden" : undefined} />
          </PageLink>

          {/* Below sm the wordmark is the way home and the avatar the way to the profile. */}
          <nav
            className={cn("items-center gap-1", onboarding ? "hidden" : "hidden sm:flex")}
            aria-label="Primary"
          >
            {NAV.map(({ href, label }) => {
              const active = shown === href;
              return (
                <PageLink
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    // The current page is a filled capsule; the other is plain text until pointed at.
                    "inline-flex h-8 items-center rounded-full px-3.5 text-sm font-medium transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97]",
                    active
                      ? "bg-foreground/[0.08] text-foreground"
                      : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
                  )}
                >
                  {label}
                </PageLink>
              );
            })}
          </nav>
        </div>
        <div className="flex items-center gap-0.5 sm:gap-1.5">
          {!onboarding && <LevelChip />}
          {!onboarding && badge && (
            <PageLink
              href="/#new-for-you"
              aria-label={`${count} new ${count === 1 ? "match" : "matches"}`}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-150 ease-out hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.94]"
            >
              <Bell className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
              <span
                aria-hidden="true"
                className="absolute -right-1 -top-1 min-w-[1.125rem] rounded-full bg-primary px-1 ring-2 ring-background text-center text-[0.625rem] font-semibold leading-[1.125rem] tabular-nums text-primary-foreground"
              >
                {badge}
              </span>
            </PageLink>
          )}
          <ThemeToggle />
          {user && <UserMenu user={user} />}
        </div>
      </div>
    </header>
  );
}
