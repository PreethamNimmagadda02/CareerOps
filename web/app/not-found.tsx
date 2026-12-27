import type { CSSProperties } from "react";
import Link from "next/link";

import { Wordmark } from "@/components/brand";
import { buttonVariants } from "@/components/ui/button";

export const metadata = { title: "Page not found" };

/** Any address the app doesn't have: says so plainly and offers the way back. */
export default function NotFound() {
  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden px-5 sm:px-8">
      <div
        aria-hidden="true"
        className="bg-rings pointer-events-none absolute inset-0"
        style={{ "--rings-x": "50%", "--rings-y": "46%" } as CSSProperties}
      />
      <header className="relative mx-auto flex h-16 w-full max-w-6xl items-center">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center rounded-lg transition-opacity duration-150 hover:opacity-80"
        >
          <Wordmark />
        </Link>
      </header>
      <div className="relative mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center pb-24 text-center">
        <p className="enter num text-sm text-muted-foreground">404</p>
        <h1 className="enter h-page mt-2" style={{ "--i": 1 } as CSSProperties}>
          Nothing on the radar here
        </h1>
        <p
          className="enter mt-3 text-sm leading-relaxed text-muted-foreground"
          style={{ "--i": 2 } as CSSProperties}
        >
          This page doesn&apos;t exist, or it has moved. Your pipeline is where you left it.
        </p>
        <div className="enter mt-6" style={{ "--i": 3 } as CSSProperties}>
          <Link href="/" className={buttonVariants()}>
            Back to your pipeline
          </Link>
        </div>
      </div>
    </main>
  );
}
