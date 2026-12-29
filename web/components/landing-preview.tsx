"use client";

import * as React from "react";
import { Radar } from "lucide-react";

import { ScoreBadge, StatusBadge } from "@/components/status-badge";
import { cn } from "@/lib/utils";

/**
 * The landing page's live product demo — a self-running "pipeline" that scans,
 * reveals scored roles one by one (scores counting up), fills the week's goal as
 * applications go out, and leans a little toward the pointer. Purely decorative
 * (aria-hidden) and fully reduced-motion aware: motion-sensitive visitors get the
 * same information as a calm, static board. Every name and figure here is made up.
 */

type Role = { company: string; role: string; score: number; status: string };

const POOL: Role[] = [
  { company: "Northwind Labs", role: "Senior Software Engineer", score: 4.8, status: "interview" },
  { company: "Kestrel Cloud", role: "Staff Platform Engineer", score: 4.5, status: "applied" },
  { company: "Lumen AI", role: "Backend Engineer, Infra", score: 4.2, status: "evaluated" },
  { company: "Vertex Systems", role: "Distributed Systems Engineer", score: 4.6, status: "applied" },
  { company: "Orbit Data", role: "Senior Backend Engineer", score: 4.3, status: "evaluated" },
  { company: "Helix Robotics", role: "Platform Engineer", score: 4.1, status: "interview" },
  { company: "Nimbus", role: "Staff Software Engineer", score: 4.7, status: "applied" },
  { company: "Cobalt", role: "Cloud Infrastructure Engineer", score: 4.4, status: "evaluated" },
];

const BOARDS = ["Greenhouse", "Ashby", "Lever", "Workday"];
const VISIBLE = 4;
/** The demo's weekly goal, and how many applications were out before this board. */
const DEMO_GOAL = 5;
const DEMO_SENT_BEFORE = 1;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState(false);
  React.useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(m.matches);
    on();
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

function useCountUp(target: number, run: boolean, duration = 700): number {
  const [v, setV] = React.useState(run ? 0 : target);
  React.useEffect(() => {
    if (!run) {
      setV(target);
      return;
    }
    let raf = 0;
    let start: number | null = null;
    const tick = (t: number) => {
      if (start === null) start = t;
      const p = Math.min(1, (t - start) / duration);
      setV(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
      else setV(target);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, run, duration]);
  return v;
}

function PreviewRow({ role, revealed, animate }: { role: Role; revealed: boolean; animate: boolean }) {
  const score = useCountUp(role.score, revealed && animate);
  return (
    <li
      className={cn(
        "flex items-center gap-3 px-5 py-3 transition-[opacity,transform] duration-500 ease-out",
        revealed ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
      )}
    >
      <ScoreBadge score={revealed ? Number(score.toFixed(1)) : null} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{role.company}</p>
        <p className="truncate text-xs text-muted-foreground">{role.role}</p>
      </div>
      <StatusBadge status={role.status} />
    </li>
  );
}

export function LandingPreview() {
  const reduced = usePrefersReducedMotion();
  const [cycle, setCycle] = React.useState(0);
  const [revealed, setRevealed] = React.useState(0);
  const [board, setBoard] = React.useState(0);
  const [chip, setChip] = React.useState(0);
  const [tilt, setTilt] = React.useState({ rx: 0, ry: 0 });

  // Reveal rows one at a time, pause on a full board, then re-run with a fresh set.
  React.useEffect(() => {
    if (reduced) {
      setRevealed(VISIBLE);
      return;
    }
    const t =
      revealed < VISIBLE
        ? setTimeout(() => setRevealed((r) => r + 1), 850)
        : setTimeout(() => {
            setRevealed(0);
            setCycle((c) => c + 1);
          }, 2600);
    return () => clearTimeout(t);
  }, [revealed, reduced]);

  // Rotate the "scanning" board name and the floating "new match" chip.
  React.useEffect(() => {
    if (reduced) return;
    const b = setInterval(() => setBoard((x) => (x + 1) % BOARDS.length), 1500);
    const c = setInterval(() => setChip((x) => (x + 1) % POOL.length), 2400);
    return () => {
      clearInterval(b);
      clearInterval(c);
    };
  }, [reduced]);

  const rows = Array.from({ length: VISIBLE }, (_, i) => POOL[(cycle * VISIBLE + i) % POOL.length]);
  const matches = 18 + cycle * 3 + revealed;
  const chipRole = POOL[chip];
  const resting = tilt.rx === 0 && tilt.ry === 0;
  // Each revealed role that was applied to counts toward the week, as it does in the app.
  const sent = Math.min(
    DEMO_GOAL,
    DEMO_SENT_BEFORE + rows.slice(0, revealed).filter((r) => r.status !== "evaluated").length,
  );

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (reduced) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    setTilt({ rx: -py * 4, ry: px * 4 });
  };

  return (
    <div aria-hidden="true" className="relative" style={{ perspective: "1200px" }}>
      {/* A match arriving: it comes in again each time the role changes. */}
      <div
        key={reduced ? "still" : chip}
        className="absolute -top-7 right-3 z-10 animate-fade-in-up rounded-xl border border-border/70 bg-card px-3 py-1.5 shadow-lift sm:right-6"
      >
        <div className="flex items-center gap-2 text-xs">
          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
          <span className="font-medium">New match</span>
          <span className="hidden max-w-[8rem] truncate text-muted-foreground sm:inline">
            {chipRole.role}
          </span>
          <ScoreBadge score={chipRole.score} />
        </div>
      </div>

      <div
        onMouseMove={onMove}
        onMouseLeave={() => setTilt({ rx: 0, ry: 0 })}
        style={{
          transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
          transition: resting
            ? "transform 0.6s cubic-bezier(0.16, 1, 0.3, 1)"
            : "transform 0.08s linear",
          transformStyle: "preserve-3d",
        }}
        className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-lift"
      >
        {/* Title bar */}
        <div className="flex items-center justify-between px-5 pb-2.5 pt-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <span className="relative flex h-2 w-2">
              <span className="absolute h-2 w-2 animate-ring-pulse rounded-full bg-primary" />
              <span className="relative h-2 w-2 rounded-full bg-primary" />
            </span>
            Your pipeline
          </div>
          <span className="text-xs text-muted-foreground">live</span>
        </div>

        {/* Scanning strip */}
        <div className="border-b border-border/70 px-5 pb-3.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Radar className="h-3.5 w-3.5 text-primary" />
              Scanning{" "}
              <span
                key={board}
                className="inline-block min-w-[5.5rem] animate-fade-in font-medium text-foreground"
              >
                {BOARDS[board]}…
              </span>
            </span>
            <span className="num">{matches} matches</span>
          </div>
          <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full w-full animate-shimmer bg-[linear-gradient(90deg,transparent,hsl(var(--primary)),transparent)] bg-[length:200%_100%]" />
          </div>
        </div>

        {/* Scored roles */}
        <ul className="divide-y divide-border/70">
          {rows.map((r, i) => (
            <PreviewRow key={`${cycle}-${i}`} role={r} revealed={i < revealed} animate={!reduced} />
          ))}
        </ul>

        {/* The week's goal filling as applications go out. */}
        <div className="flex items-center gap-4 border-t border-border/70 px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">
              <span className="num font-semibold text-foreground">{sent}</span> of {DEMO_GOAL}{" "}
              applications this week
            </p>
            <div className="mt-2 flex gap-1">
              {Array.from({ length: DEMO_GOAL }, (_, i) => (
                <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn(
                      "block h-full origin-left rounded-full bg-primary transition-transform duration-500 ease-out",
                      i < sent ? "scale-x-100" : "scale-x-0",
                    )}
                  />
                </span>
              ))}
            </div>
          </div>
          <p className="shrink-0 text-right text-xs text-muted-foreground">
            <span className="block font-semibold text-foreground">Level 3</span>
            Tracker
          </p>
        </div>
      </div>
    </div>
  );
}
