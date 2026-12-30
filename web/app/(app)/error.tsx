"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * Shown in place of a signed-in page that failed to render. The header stays, so the way
 * to every other page stays too; this says what happened and offers another try.
 */
export default function PageError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    // The error's name and Next's reference only: a message could quote the user's data.
    console.error(
      `[page] failed to render (${error.name}${error.digest ? `, ${error.digest}` : ""})`,
    );
  }, [error]);

  // The server makes the page, so ask it again; `reset` alone shows the same failure.
  const router = useRouter();
  const retry = () =>
    React.startTransition(() => {
      router.refresh();
      reset();
    });

  return (
    <div className="mx-auto flex min-h-[60dvh] w-full max-w-md flex-col items-center justify-center px-5 text-center">
      <h1 className="enter h-page">This page didn&apos;t load</h1>
      <p
        className="enter mt-3 text-sm leading-relaxed text-muted-foreground"
        style={{ "--i": 1 } as React.CSSProperties}
      >
        Something went wrong while loading it. Try again, and if it keeps happening, come back in a
        few minutes.
      </p>
      <div className="enter mt-6" style={{ "--i": 2 } as React.CSSProperties}>
        <Button onClick={retry}>
          <RotateCcw className="h-4 w-4" />
          Try again
        </Button>
      </div>
    </div>
  );
}
