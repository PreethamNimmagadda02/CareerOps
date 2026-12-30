"use client";

import * as React from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";

/**
 * A link to one of the app's own pages. The server makes those with the user's data, so the old
 * page stays until the new one is here, and a thin line shows that it is coming when it takes a
 * moment. Pointing at the profile's link, touching it or reaching it with Tab already asks for the
 * page. Not the dashboard's: a run can end before the click, and its jobs would be missing.
 *
 * Other links to these pages have `prefetch={false}`: left alone, Next asks for the page of every
 * link in view, and gets nothing it can use.
 */
export function PageLink({ children, ...link }: React.ComponentProps<typeof Link>) {
  const pathname = usePathname();
  const ahead = link.href === "/profile" && pathname !== "/profile";
  const [wanted, setWanted] = React.useState(false);
  const want = () => setWanted(ahead);
  const leave = () => setWanted(false);

  return (
    <Link
      {...link}
      prefetch={wanted}
      onPointerEnter={want}
      onPointerLeave={leave}
      onFocus={want}
      onBlur={leave}
    >
      {children}
      <OnItsWay />
    </Link>
  );
}

/** The line along the header's top edge while the link's page is on its way. */
function OnItsWay() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span
      aria-hidden="true"
      className="fixed inset-x-0 top-0 h-0.5 animate-[fade-in_150ms_ease-out_150ms_backwards] overflow-hidden bg-primary/15"
    >
      <span className="block h-full w-1/3 animate-indeterminate bg-primary/70" />
    </span>
  );
}
