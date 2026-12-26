import type { CSSProperties } from "react";
import { Check } from "lucide-react";

import { enabledProviders } from "@/auth.config";
import { LoginForm } from "@/components/login-form";
import { BRAND, Wordmark } from "@/components/brand";
import { LandingPreview } from "@/components/landing-preview";
import { SiteFooter } from "@/components/site-footer";
import { ThemeToggle } from "@/components/theme-toggle";

export const metadata = {
  title: "Sign in",
};

const STEPS = [
  { title: "Upload your CV", text: "Your profile fills itself in." },
  { title: "Scan the job boards", text: "Matching roles found for you." },
  { title: "Apply to the best", text: "AI scores tell you where to aim." },
] as const;

/** Where a part sits in the page's arrival order: each follows the one before. */
const order = (i: number) => ({ "--i": i }) as CSSProperties;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; deleted?: string }>;
}) {
  const { callbackUrl, deleted } = await searchParams;

  return (
    <>
      <main className="relative min-h-dvh overflow-hidden">
        {/* The logo's radar rings, centred behind the product preview. */}
        <div
          aria-hidden="true"
          className="bg-rings pointer-events-none absolute inset-0"
          style={{ "--rings-x": "76%", "--rings-y": "42%" } as CSSProperties}
        />

        <div className="relative mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-5 sm:px-8">
          <header className="enter flex h-16 items-center justify-between" style={order(0)}>
            <Wordmark subtitle={BRAND.tagline} />
            <ThemeToggle />
          </header>

          <div className="grid flex-1 content-center gap-x-16 gap-y-12 pb-16 pt-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,29rem)]">
            {/* What it does, and the way in: the sign-in sits in the hero, not in a card. */}
            <section className="self-end">
              {deleted === "1" && (
                <p role="status" className="notice mb-8 inline-flex items-center gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-foreground text-background">
                    <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                  </span>
                  Your account and its data are deleted.
                </p>
              )}
              <h1
                className="enter max-w-[15ch] font-display text-[2.5rem] font-semibold leading-[1.04] tracking-[-0.035em] sm:text-[3.5rem]"
                style={order(1)}
              >
                Your next role, <span className="brand-text">hunted and evaluated</span> for you.
              </h1>
              <p
                className="enter mt-5 max-w-[52ch] text-base leading-relaxed text-muted-foreground"
                style={order(2)}
              >
                Upload your CV once. CareerOps scans the boards, grades every role against your
                experience, and tracks each application, so you only spend time on the jobs worth
                having.
              </p>

              <div className="enter mt-8 max-w-sm" style={order(3)}>
                <h2 className="h-section mb-3">Get started. It&apos;s free.</h2>
                <LoginForm providers={enabledProviders} callbackUrl={callbackUrl || "/"} />
                <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                  One click to sign in. No forms, no credit card. Your data stays private to you,
                  and there is no spam, ever.
                </p>
              </div>
            </section>

            {/* The product, running: a pipeline filling up as roles are found and scored. */}
            <section className="enter lg:row-span-2 lg:self-center" style={order(2)}>
              <LandingPreview />
              <p className="mt-4 text-center text-xs text-muted-foreground">
                One dashboard, zero spreadsheets.
              </p>
            </section>

            {/* How it works: three steps, in the order they happen. */}
            <section className="enter self-start" style={order(4)}>
              <ol className="grid gap-x-8 gap-y-5 border-t border-border/70 pt-6 sm:grid-cols-3">
                {STEPS.map(({ title, text }, i) => (
                  <li key={title}>
                    <span className="num text-xs text-muted-foreground">0{i + 1}</span>
                    <p className="mt-1 text-sm font-semibold">{title}</p>
                    <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">{text}</p>
                  </li>
                ))}
              </ol>
              <p className="mt-6 text-xs text-muted-foreground">
                Setup takes about a minute. Your CV does most of the work.
              </p>
            </section>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
