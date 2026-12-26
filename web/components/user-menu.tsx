"use client";

import * as React from "react";
import Link from "next/link";
import { signOut, useSession } from "next-auth/react";
import { LogOut, User as UserIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export function UserMenu() {
  const { data: session, status } = useSession();
  const [profileName, setProfileName] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (status !== "authenticated" || !session?.user) return;
    let cancelled = false;
    fetch("/api/profile", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (!cancelled && d?.user?.name) setProfileName(d.user.name as string); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [status, session?.user]);

  if (status === "loading") {
    return (
      <div className="flex items-center gap-1">
        <Skeleton className="h-8 w-8 rounded-full" />
        <Skeleton className="hidden h-4 w-20 sm:block" />
      </div>
    );
  }

  if (!session?.user) return null;

  const { image, email } = session.user;
  // Prefer the fresh name from Postgres (kept in sync with profile edits),
  // falling back to the session-cached name, then email.
  const label = profileName || session.user.name || email || "Account";

  return (
    <div className="flex items-center gap-0.5 sm:gap-1">
      <Link
        href="/profile"
        className="flex h-9 items-center gap-2 rounded-full pl-0.5 pr-0.5 transition-[background-color,transform] duration-150 ease-out hover:bg-accent active:scale-[0.97] sm:pr-3"
        title="View profile"
      >
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="h-8 w-8 rounded-full" />
        ) : (
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <UserIcon className="h-4 w-4" />
          </span>
        )}
        {/* Phones show the avatar only, so the header fits; the name stays for screen readers. */}
        <span className="hidden max-w-[10rem] truncate text-sm font-medium sm:inline" title={email ?? undefined}>
          {label}
        </span>
        <span className="sr-only sm:hidden">{label}</span>
      </Link>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => signOut({ callbackUrl: "/login" })}
        title="Sign out"
        aria-label="Sign out"
      >
        <LogOut className="h-4 w-4" />
      </Button>
    </div>
  );
}
