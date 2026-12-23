import { CheckCircle2, FileUp, MousePointerClick, Radar, Zap } from "lucide-react";

import { enabledProviders } from "@/auth.config";
import { LoginForm } from "@/components/login-form";
import { BRAND, Logo, Wordmark } from "@/components/brand";
import { LandingPreview } from "@/components/landing-preview";
import { SiteFooter } from "@/components/site-footer";

export const metadata = {
  title: "Sign in",
};

const STEPS = [
  { icon: FileUp, title: "Upload your CV", text: "Your profile fills itself in." },
  { icon: Radar, title: "Scan job boards", text: "Matching roles found for you." },
  { icon: MousePointerClick, title: "Apply to the best", text: "AI scores tell you where to aim." },
] as const;

const CARD_POINTS = [
  "Upload your CV — profile auto-filled",
  "AI scores every role against you",
  "One dashboard, zero spreadsheets",
] as const;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; deleted?: string }>;
}) {
  const { callbackUrl, deleted } = await searchParams;

  return (
    <>
    <main className="relative min-h-screen overflow-hidden">
      {/* Ambient backdrop: dot grid + brand light wash */}
      <div className="bg-grid pointer-events-none absolute inset-0" />
      <div className="pointer-events-none absolute -top-48 left-1/4 h-[28rem] w-[46rem] -translate-x-1/2 rounded-full bg-[hsl(var(--brand-from))] opacity-[0.08] blur-3xl" />
      <div className="pointer-events-none absolute -top-32 right-[-10rem] h-[24rem] w-[40rem] rounded-full bg-[hsl(var(--brand-to))] opacity-[0.10] blur-3xl" />

      <div className="relative mx-auto flex min-h-screen w-full max-w-6xl flex-col justify-center gap-10 px-4 py-10 sm:px-8 lg:grid lg:grid-cols-[1.15fr_minmax(0,25rem)] lg:items-center lg:gap-16">
        {/* ── Value panel ─────────────────────────────────────────────── */}
        <section className="flex flex-col gap-8">
          <div className="animate-fade-in-up space-y-5">
            {deleted === "1" && (
              <p role="status" className="flex items-center gap-2 rounded-md border border-border bg-card/70 px-3 py-2 text-sm">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-ctp-green" />
                Your account and its data are deleted.
              </p>
            )}
            <Wordmark size="lg" />
            <h1 className="max-w-xl font-display text-4xl font-bold leading-[1.1] tracking-tight sm:text-5xl">
              Your next role, <span className="brand-text">hunted and evaluated</span> for you.
            </h1>
            <p className="max-w-lg text-base leading-relaxed text-muted-foreground">
              Upload your CV once. CareerOps scans the boards, grades every role
              against your experience, and tracks each application — so you only
              spend time on the jobs worth having.
            </p>
          </div>

          {/* Sign-in card surfaces here on mobile — value above, action immediately after. */}
          <div className="lg:hidden">
            <SignInCard providers={enabledProviders} callbackUrl={callbackUrl || "/"} />
          </div>

          {/* Live product demo — self-running & pointer-reactive. */}
          <div className="animate-fade-in-up [animation-delay:150ms]">
            <LandingPreview />
          </div>

          {/* How it works — three beats, one glance. */}
          <div className="max-w-xl animate-fade-in-up [animation-delay:300ms]">
            <ol className="grid gap-3 sm:grid-cols-3">
              {STEPS.map(({ icon: Icon, title, text }, i) => (
                <li
                  key={title}
                  className="group rounded-xl border border-border/70 bg-card/50 p-3.5 backdrop-blur transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card hover:shadow-lg"
                >
                  <div className="mb-2 flex items-center gap-2">
                    <span className="brand-gradient flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-bold text-white transition-transform duration-200 group-hover:scale-110">
                      {i + 1}
                    </span>
                    <Icon className="h-4 w-4 text-muted-foreground transition-colors duration-200 group-hover:text-primary" />
                  </div>
                  <p className="font-display text-sm font-semibold">{title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{text}</p>
                </li>
              ))}
            </ol>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Zap className="h-3.5 w-3.5 text-ctp-yellow" />
              Setup takes about a minute — your CV does most of the work.
            </p>
          </div>
        </section>

        {/* ── Sign-in card (desktop) ──────────────────────────────────── */}
        <section className="hidden lg:block">
          <SignInCard providers={enabledProviders} callbackUrl={callbackUrl || "/"} />
        </section>
      </div>
    </main>
    <SiteFooter />
    </>
  );
}

function SignInCard({
  providers,
  callbackUrl,
}: {
  providers: { id: string; name: string }[];
  callbackUrl: string;
}) {
  return (
    <div className="brand-glow relative w-full animate-fade-in-up space-y-6 rounded-2xl border border-border bg-card/70 p-7 backdrop-blur [animation-delay:100ms]">
      <div className="flex flex-col items-center gap-3 text-center">
        <Logo className="h-11 w-11" />
        <div className="space-y-1">
          <h2 className="font-display text-xl font-bold tracking-tight">
            Get started — it&apos;s free
          </h2>
          <p className="text-sm text-muted-foreground">
            One click to sign in. No forms, no credit card.
          </p>
        </div>
      </div>

      <LoginForm providers={providers} callbackUrl={callbackUrl} />

      <ul className="space-y-2">
        {CARD_POINTS.map((point) => (
          <li key={point} className="flex items-center gap-2 text-xs text-muted-foreground">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-ctp-green" />
            {point}
          </li>
        ))}
      </ul>

      <p className="text-center text-xs text-muted-foreground/80">
        {BRAND.tagline}. Your data stays private to you — no spam, ever.
      </p>
    </div>
  );
}
