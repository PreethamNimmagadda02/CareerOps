"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";

import { clicked, shownPath, type Going } from "@/lib/kept-pages";
import { OnScreenContext } from "@/lib/on-screen";

/*
 * The pipeline and the profile come with the first page and stay in the browser, drawn or hidden.
 * A click on a link to either shows it in the same moment, as it was left: the router asks the
 * server for the address in the background, and no one waits for the answer.
 */

interface Kept {
  /** The pages, by address. */
  pages: Readonly<Record<string, React.ReactNode>>;
  /** Where the router is. */
  pathname: string;
  going: Going | null;
  setGoing: (going: Going | null) => void;
  profileSaves: number;
  profileSaved: () => void;
}

const KeptContext = React.createContext<Kept | null>(null);

const has = (kept: Kept | null, path: string): kept is Kept =>
  kept !== null && Object.hasOwn(kept.pages, path);

/** Holds the kept pages for everything inside it: the header's links, and where they are drawn. */
export function KeptPages({
  pages,
  children,
}: {
  pages: Readonly<Record<string, React.ReactNode>>;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [going, setGoing] = React.useState<Going | null>(null);
  // The router has moved, there or elsewhere: the click is over.
  if (going && going.from !== pathname) setGoing(null);
  const [profileSaves, setProfileSaves] = React.useState(0);
  const profileSaved = React.useCallback(() => setProfileSaves((n) => n + 1), []);

  const kept = React.useMemo(
    () => ({ pages, pathname, going, setGoing, profileSaves, profileSaved }),
    [pages, pathname, going, profileSaves, profileSaved],
  );
  return <KeptContext.Provider value={kept}>{children}</KeptContext.Provider>;
}

/** The address of the page on screen: the one just clicked, before the router is there. */
export function useShownPath(): string {
  const pathname = usePathname();
  const kept = React.useContext(KeptContext);
  return kept ? shownPath(kept.pathname, kept.going) : pathname;
}

/**
 * How often the profile was saved since the page came, and the way to count a save. New job
 * preferences take jobs off the list, so the pipeline reads its jobs again after each.
 */
export function useProfileSaves(): [number, () => void] {
  const kept = React.useContext(KeptContext);
  return [kept?.profileSaves ?? 0, kept?.profileSaved ?? nothing];
}
const nothing = () => {};

/**
 * For a link: `show` puts the kept page it leads to on screen at once and says whether it did,
 * and `waits` is whether a click has to wait for the server.
 */
export function useKeptLink(href: string): { show: () => boolean; waits: boolean } {
  const kept = React.useContext(KeptContext);
  const pathname = usePathname();
  const shown = kept ? shownPath(kept.pathname, kept.going) : pathname;
  const next = kept ? clicked(href, kept.pathname, shown, Object.keys(kept.pages)) : undefined;
  return {
    waits: next === undefined,
    show: () => {
      if (!kept || next === undefined) return false;
      kept.setGoing(next);
      return true;
    },
  };
}

/** Runs `task` once the browser has nothing more pressing to do. Returns the way to call it off. */
function whenIdle(task: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(task, { timeout: 2000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(task, 300);
  return () => window.clearTimeout(id);
}

/**
 * Where a kept page is drawn. One that is away stays laid out, cut down to no height and out of
 * the page's own, where nothing of it shows; `inert` keeps pointer, keys and screen readers out.
 *
 * Showing it again is then only a matter of putting the box back in the page. That is why the box
 * is a plain one, always: Safari builds every box of a page anew when its place changes its kind
 * (`hidden`, `contents`), a tenth of a second and more for a full list of jobs, and each part of
 * it would arrive again, fading in as on the first visit.
 *
 * `inert` restyles every part of the page too, so it follows a frame later: the click shows the
 * page first, and no hand is on it yet.
 */
export function Place({ away, children }: { away: boolean; children: React.ReactNode }) {
  const [reach, setReach] = React.useState(!away);
  React.useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setReach(!away));
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [away]);

  return (
    <div
      inert={!reach}
      className={away ? "absolute inset-x-0 h-0 overflow-hidden [contain:strict]" : undefined}
    >
      <OnScreenContext.Provider value={!away}>{children}</OnScreenContext.Provider>
    </div>
  );
}

/**
 * Where the pages are drawn: the router's own (`children`), and the kept ones. A kept page that
 * isn't on screen stays as it is, with what was typed and opened in it.
 */
export function PageOutlet({ children }: { children: React.ReactNode }) {
  const kept = React.useContext(KeptContext);
  const pathname = usePathname();
  const shown = kept ? shownPath(kept.pathname, kept.going) : pathname;
  const here = has(kept, shown) ? shown : null;
  const mark = kept?.going?.mark ?? null;
  const pages = kept?.pages;

  // The page of the address comes drawn from the server. The other is drawn once the browser has
  // time, so that the first click on its link finds it there too.
  const [drawn, setDrawn] = React.useState<readonly string[]>(here ? [here] : []);
  if (here && !drawn.includes(here)) setDrawn([...drawn, here]);
  React.useEffect(() => {
    const all = Object.keys(pages ?? {});
    return whenIdle(() =>
      React.startTransition(() =>
        setDrawn((now) => (all.every((path) => now.includes(path)) ? now : all)),
      ),
    );
  }, [pages]);

  // Each kept page is as far down as it was left; a link to a mark on it goes to the mark.
  const places = React.useRef<Record<string, number>>({});
  const was = React.useRef(here);
  React.useEffect(() => {
    const note = () => {
      if (was.current) places.current[was.current] = window.scrollY;
    };
    window.addEventListener("scroll", note, { passive: true });
    return () => window.removeEventListener("scroll", note);
  }, []);
  React.useLayoutEffect(() => {
    const before = was.current;
    was.current = here;
    if (!here || here === before) return;
    const part = mark ? document.getElementById(mark) : null;
    if (part) part.scrollIntoView({ behavior: "instant" });
    else window.scrollTo({ top: places.current[here] ?? 0, behavior: "instant" });
  }, [here, mark]);

  const routers = shown === pathname;
  return (
    <>
      <div hidden={!routers} className={routers ? "contents" : undefined}>
        {children}
      </div>
      {Object.entries(pages ?? {}).map(([path, page]) =>
        path === here || drawn.includes(path) ? (
          <Place key={path} away={path !== here}>
            {page}
          </Place>
        ) : null,
      )}
    </>
  );
}

/**
 * What a kept page's own address has for the router: nothing, since the layout has the page. A
 * layout from before the user had it (they finished setting up in another tab) is asked for again.
 */
export function KeptPage({ path }: { path: string }) {
  const missing = !has(React.useContext(KeptContext), path);
  const router = useRouter();
  React.useEffect(() => {
    if (missing) router.refresh();
  }, [missing, router]);
  return null;
}
