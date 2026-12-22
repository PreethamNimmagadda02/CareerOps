"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, LayoutDashboard } from "lucide-react";

import { useAlerts } from "@/components/alerts-provider";
import { Wordmark } from "@/components/brand";
import { UserMenu } from "@/components/user-menu";
import { ThemeToggle } from "@/components/theme-toggle";
import { badgeText } from "@/lib/alerts-view";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
] as const;

/**
 * Persistent app chrome: brand wordmark, primary navigation, the new-match
 * badge, and the account menu — frosted and sticky so orientation never
 * scrolls away.
 */
export function SiteHeader() {
  const pathname = usePathname();
  // During onboarding the command center is gated (until the first evaluation
  // completes), so we hide primary nav — no dead links that just bounce back.
  const onboarding = pathname === "/onboarding";
  const { count } = useAlerts();
  const badge = badgeText(count);

  return (
    <header className="glass sticky top-0 z-30 border-b border-border/70">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href={onboarding ? "/onboarding" : "/"}
            className="transition-opacity hover:opacity-85"
            aria-label="CareerOps home"
          >
            <Wordmark size="sm" />
          </Link>

          {/* Below sm the only nav item would be an icon-only link to "/", which the
              wordmark already is, so it gives its room to the account controls. */}
          <nav className={cn("items-center gap-1", onboarding ? "hidden" : "hidden sm:flex")} aria-label="Primary">
            {NAV.map(({ href, label, icon: Icon }) => {
              const active = pathname === href;
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors",
                    active
                      ? "bg-accent text-foreground"
                      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span className="hidden sm:inline">{label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="flex items-center gap-1 sm:gap-2">
          {!onboarding && badge && (
            <Link
              href="/#new-for-you"
              aria-label={`${count} new ${count === 1 ? "match" : "matches"}`}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <Bell className="h-[1.2rem] w-[1.2rem]" aria-hidden="true" />
              <span
                aria-hidden="true"
                className="absolute -right-1.5 -top-1.5 min-w-[1.125rem] rounded-full bg-primary px-1 ring-2 ring-background text-center text-[0.625rem] font-semibold leading-[1.125rem] tabular-nums text-primary-foreground"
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
