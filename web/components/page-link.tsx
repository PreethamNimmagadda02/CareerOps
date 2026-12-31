"use client";

import * as React from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";

import { useKeptLink, useShownPath } from "@/components/kept-pages";
import { placeOf } from "@/lib/kept-pages";

/** A click that asks for the link's page here, and not in a new tab or as a download. */
const isPlain = (e: React.MouseEvent<HTMLAnchorElement>) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.defaultPrevented;

/**
 * A link to one of the app's own pages. The pipeline and the profile are kept in the browser, so a
 * click shows them at once, as they were left, and the router follows in the background. A click
 * on the link of the page that is on screen goes to its top.
 *
 * Any other page the server makes with the user's data, so the old page stays until the new one is
 * here, and a thin line shows that it is coming when it takes a moment. That is the profile while
 * the user is setting up: pointing at its link, touching it or reaching it with Tab already asks
 * for the page. Not the dashboard's: the visit is what tells the server that the user is here.
 *
 * Other links to these pages have `prefetch={false}`: left alone, Next asks for the page of every
 * link in view, and gets nothing it can use.
 */
export function PageLink({ children, onClick, ...link }: React.ComponentProps<typeof Link>) {
  const pathname = usePathname();
  const shown = useShownPath();
  const href = String(link.href);
  const { path, mark } = placeOf(href);
  const { show, waits } = useKeptLink(href);
  const ahead = waits && link.href === "/profile" && pathname !== "/profile";
  const [wanted, setWanted] = React.useState(false);
  const want = () => setWanted(ahead);
  const leave = () => setWanted(false);

  return (
    <Link
      {...link}
      prefetch={wanted}
      // A kept page is on screen before the router is there, and is as far down as it was left.
      scroll={waits ? link.scroll : false}
      onClick={(e) => {
        onClick?.(e);
        if (!isPlain(e) || show()) return;
        if (path === shown && !mark) window.scrollTo({ top: 0 });
      }}
      onPointerEnter={want}
      onPointerLeave={leave}
      onFocus={want}
      onBlur={leave}
    >
      {children}
      {path !== shown && <OnItsWay />}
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
