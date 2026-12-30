"use client";

import { ThemeProvider } from "next-themes";

/** What every page needs, signed in or not. The rest is in the signed-in pages' layout. */
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      {children}
    </ThemeProvider>
  );
}
