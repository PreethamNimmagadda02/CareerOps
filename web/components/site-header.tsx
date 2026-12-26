"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";

import { useAlerts } from "@/components/alerts-provider";
import { Wordmark } from "@/components/brand";
import { LevelChip } from "@/components/level-chip";
import { UserMenu } from "@/components/user-menu";
import { ThemeToggle } from "@/components/theme-toggle";
import { badgeText } from "@/lib/alerts-view";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Pipeline" },
  { href: "/profile", label: "Profile" },
] as const;

/**
 * Persistent app chrome: the wordmark, the two places the app has, the candidate's level,
 * the new-match badge and the account. Frosted and sticky, so orientation never scrolls away.
 */
export function SiteHeader() {
  const pathname = usePathname();
  // During onboarding the dashboard is gated (until the first evaluation
  // completes), so we hide primary nav — no dead links that just bounce back.
  const onboarding = pathname === "/onboarding";
  const { count } = useAlerts();
  const badge = badgeText(count);

  return (
    <header className="glass sticky top-0 z-30 border-b border-border/60">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
        <div className="flex items-center gap-7">
          <Link
            href={onboarding ? "/onboarding" : "/"}
            className="rounded-md transition-opacity duration-150 hover:opacity-80"
            aria-label="CareerOps home"
          >
            <Wordmark size="sm" />
          </Link>

          {/* Below sm the wordmark is the way home and the avatar the way to the profile. */}
          <nav
            className={cn("items-center gap-1", onboarding ? "hidden" : "hidden sm:flex")}
            aria-label="Primary"
          >
            {NAV.map(({ href, label }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative inline-flex h-14 items-center px-2.5 text-sm font-medium transition-colors duration-150",
                    // The current page is underlined on the header's own edge.
                    "after:absolute after:inset-x-2.5 after:-bottom-px after:h-[2px] after:origin-left after:rounded-full after:bg-foreground after:transition-transform after:duration-300 after:ease-out",
                    active
                      ? "text-foreground after:scale-x-100"
                      : "text-muted-foreground after:scale-x-0 hover:text-foreground",
                  )}
                >
                  {label}
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="flex items-center gap-0.5 sm:gap-1.5">
          {!onboarding && <LevelChip />}
          {!onboarding && badge && (
            <Link
              href="/#new-for-you"
              aria-label={`${count} new ${count === 1 ? "match" : "matches"}`}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <Bell className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />
              <span
                aria-hidden="true"
                className="absolute -right-1 -top-1 min-w-[1.125rem] rounded-full bg-primary px-1 ring-2 ring-background text-center text-[0.625rem] font-semibold leading-[1.125rem] tabular-nums text-primary-foreground"
              >
                {badge}
              </span>
            </Link>
          )}
          <ThemeToggle />
          <UserMenu />
        </div>
      </div>
    </header>
  );
}
