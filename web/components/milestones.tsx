"use client";

import * as React from "react";
import {
  Award,
  CalendarCheck,
  Flame,
  Handshake,
  MailOpen,
  PenLine,
  Radar,
  Reply,
  Send,
  Users,
} from "lucide-react";

import { Modal } from "@/components/ui/modal";
import { POINTS, type MilestoneView, type PointKind, type ProgressView } from "@/lib/progress";
import { cn } from "@/lib/utils";

type Icon = React.ComponentType<{ className?: string; strokeWidth?: number }>;

/** A milestone that counts to a number wears the number; the rest wear an icon. */
const FACES: Record<string, Icon | string> = {
  setup: Radar,
  "application-1": Send,
  "application-5": "5",
  "application-10": "10",
  "application-25": "25",
  "tailored-1": PenLine,
  "follow-up-3": Reply,
  "referral-1": Handshake,
  "streak-5": Flame,
  "reply-1": MailOpen,
  "interview-1": CalendarCheck,
  "interview-3": Users,
  "offer-1": Award,
};

/** How the points table names each rule. */
const RULES: Record<PointKind, string> = {
  setup: "Setting up your profile",
  application: "Each application sent",
  tailored: "Each résumé tailored",
  followUp: "Each follow-up sent",
  referral: "Each referral request drafted",
  reply: "Each reply received",
  interview: "Each interview reached",
  offer: "Each offer received",
};

/**
 * One milestone as a medallion: a solid ink disc once earned, a dashed outline until then.
 * `fresh` is for one earned while the page is open: it lands with a small pop and one pass
 * of light, and never again.
 */
export function Medallion({ milestone, fresh }: { milestone: MilestoneView; fresh: boolean }) {
  const face = FACES[milestone.id] ?? Award;
  const { earned } = milestone;
  return (
    <li className="flex flex-col items-center text-center">
      <span
        className={cn(
          "relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-full",
          earned
            ? "bg-foreground text-background shadow-lift"
            : "border border-dashed border-input text-muted-foreground",
          fresh && "animate-pop",
        )}
      >
        {earned && (
          <span className="absolute inset-[3px] rounded-full border border-background/25" />
        )}
        {typeof face === "string" ? (
          <span className="num text-lg font-semibold">{face}</span>
        ) : (
          React.createElement(face, { className: "h-5 w-5", strokeWidth: 1.75 })
        )}
        {/* The light is a band inside a medallion-wide carrier, so it starts and ends fully
            outside the disc; with reduced motion there is no pass at all. */}
        {fresh && (
          <span aria-hidden="true" className="absolute inset-0 animate-sheen motion-reduce:hidden">
            <span className="absolute inset-y-0 left-1/3 w-1/3 bg-background/45 blur-[2px]" />
          </span>
        )}
      </span>
      <span className="mt-2.5 text-[0.8125rem] font-medium leading-tight">{milestone.title}</span>
      <span className="mt-1 text-xs leading-snug text-muted-foreground">
        {milestone.detail}
        {!earned && milestone.target > 1 && (
          <span className="num mt-0.5 block text-foreground">
            {milestone.current} of {milestone.target}
          </span>
        )}
        <span className="sr-only">{earned ? " (earned)" : " (not earned yet)"}</span>
      </span>
    </li>
  );
}

/** Every milestone, and the table of what earns points: nothing about the score is hidden. */
export function MilestonesDialog({
  open,
  onClose,
  progress,
  fresh,
}: {
  open: boolean;
  onClose: () => void;
  progress: ProgressView;
  fresh: readonly string[];
}) {
  const earned = progress.milestones.filter((m) => m.earned).length;
  const counts = new Map(progress.breakdown.map((row) => [row.kind, row]));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Milestones"
      subtitle={`${earned} of ${progress.milestones.length} earned`}
      className="max-w-2xl"
    >
      <ul className="grid grid-cols-2 gap-x-4 gap-y-7 py-2 sm:grid-cols-4">
        {progress.milestones.map((milestone) => (
          <Medallion
            key={milestone.id}
            milestone={milestone}
            fresh={fresh.includes(milestone.id)}
          />
        ))}
      </ul>

      <h3 className="h-section mt-8">How points add up</h3>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        Points come only from what you record here. Set a status back and its points go with it.
      </p>
      <table className="mt-3 w-full text-sm">
        <thead className="sr-only">
          <tr>
            <th scope="col">What you do</th>
            <th scope="col">Points</th>
            <th scope="col">Yours so far</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(POINTS) as PointKind[]).map((kind) => {
            const row = counts.get(kind);
            return (
              <tr key={kind} className="border-t border-border/60">
                <th scope="row" className="py-2 pr-3 text-left font-normal">
                  {RULES[kind]}
                </th>
                <td className="num whitespace-nowrap py-2 pr-3 text-right text-muted-foreground">
                  {POINTS[kind]}
                  {row && row.count > 1 ? ` × ${row.count}` : ""}
                </td>
                <td
                  className={cn(
                    "num w-20 whitespace-nowrap py-2 text-right",
                    row ? "font-semibold" : "text-muted-foreground",
                  )}
                >
                  {(row?.points ?? 0).toLocaleString("en-US")}
                </td>
              </tr>
            );
          })}
          <tr className="border-t border-border">
            <th scope="row" className="py-2.5 pr-3 text-left font-semibold">
              Total
            </th>
            <td />
            <td className="num py-2.5 text-right text-base font-semibold">
              {progress.points.toLocaleString("en-US")}
            </td>
          </tr>
        </tbody>
      </table>
    </Modal>
  );
}
