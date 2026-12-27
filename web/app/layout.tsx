import type { Metadata, Viewport } from "next";

import { Providers } from "@/components/providers";
import { TimeZoneCookie } from "@/components/time-zone-cookie";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "CareerOps — The modern way to land your next role",
    template: "%s · CareerOps",
  },
  description:
    "CareerOps is the modern solution for job hunting and career building — it discovers roles that fit you, scores every match against your CV with AI, and tracks your whole pipeline in one command center.",
  applicationName: "CareerOps",
  keywords: ["job search", "career", "applications", "CV", "AI", "job tracker"],
};

/** The browser's own chrome takes the page's surface colour in each theme. */
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f4f6" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // No font is loaded: the type is the system's own face (the stacks are in tailwind.config.ts).
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh font-sans antialiased">
        <Providers>{children}</Providers>
        <TimeZoneCookie />
      </body>
    </html>
  );
}
