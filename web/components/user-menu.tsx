"use client";

import { signOut } from "next-auth/react";
import { LogOut, User as UserIcon } from "lucide-react";

import { PageLink } from "@/components/page-link";
import { Button } from "@/components/ui/button";

export interface MenuUser {
  name: string | null;
  email: string | null;
  image: string | null;
}

export function UserMenu({ user }: { user: MenuUser }) {
  const { name, image, email } = user;
  const label = name || email || "Account";

  return (
    <div className="flex items-center gap-0.5 sm:gap-1">
      <PageLink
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
      </PageLink>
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
