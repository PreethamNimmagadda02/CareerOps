/**
 * Progress: the points, level, streak, weekly goal and milestones the dashboard shows.
 *
 * Nothing here is stored and nothing is made up. Every number is worked out, each time it is
 * asked for, from what the candidate really did: applications sent, follow-ups, referral
 * requests, tailored résumés, and how far each application got. Undo a status set by mistake
 * and its points go with it.
 *
 * Pure (no database, no browser), so the route, the components and the tests all use it.
 */
import { isoDay } from "../../src/lib/dates";

/** What each thing the candidate does is worth. Listed in the order the breakdown shows them. */
export const POINTS = {
  setup: 100,
  application: 50,
  tailored: 30,
  followUp: 20,
  referral: 20,
  reply: 40,
  interview: 100,
  offer: 300,
} as const;

export type PointKind = keyof typeof POINTS;

/** The breakdown's name for each kind, for one and for several. */
const KIND_LABELS: Record<PointKind, [one: string, many: string]> = {
  setup: ["Profile set up", "Profile set up"],
  application: ["Application sent", "Applications sent"],
  tailored: ["Résumé tailored", "Résumés tailored"],
  followUp: ["Follow-up sent", "Follow-ups sent"],
  referral: ["Referral request drafted", "Referral requests drafted"],
  reply: ["Reply received", "Replies received"],
  interview: ["Interview reached", "Interviews reached"],
  offer: ["Offer received", "Offers received"],
};

/** A name for each level; levels past the last keep its name. */
export const LEVEL_NAMES = [
  "Scout",
  "Seeker",
  "Tracker",
  "Navigator",
  "Pathfinder",
  "Contender",
  "Front-runner",
  "Finalist",
  "Closer",
  "Trailblazer",
] as const;

export const DEFAULT_WEEKLY_GOAL = 5;
export const MIN_WEEKLY_GOAL = 1;
export const MAX_WEEKLY_GOAL = 30;

/** The most events the route reads: the newest ones, enough for years of a real search. */
export const MAX_PROGRESS_EVENTS = 5000;

const DAY_MS = 86_400_000;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The statuses that mean the application was sent and is still alive. */
const SENT = ["Applied", "Responded", "Interview", "Offer"];
/** The statuses that mean the employer wrote back. */
const REPLIED = ["Responded", "Interview", "Offer"];
/** Settled one way or the other; what the application reached before still counts. */
const CLOSED = ["Rejected", "Discarded"];

/**
 * The points at which a level begins. Each level asks for a little more than the last
 * (100, 150, 200, …), so the first few come quickly and the later ones are earned.
 */
export function levelFloor(level: number): number {
  const n = Math.max(1, Math.floor(level));
  return 25 * (n - 1) * (n + 2);
}

/** The level a number of points is in: 1 from zero points up. */
export function levelFor(points: number): number {
  let level = 1;
  while (levelFloor(level + 1) <= points) level++;
  return level;
}

export function levelName(level: number): string {
  return LEVEL_NAMES[Math.min(Math.max(1, level), LEVEL_NAMES.length) - 1] as string;
}

/** A weekly goal as the user may set it: a whole number from 1 to 30, else the default. */
export function cleanWeeklyGoal(value: unknown): number {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n)) return DEFAULT_WEEKLY_GOAL;
  return n >= MIN_WEEKLY_GOAL && n <= MAX_WEEKLY_GOAL ? n : DEFAULT_WEEKLY_GOAL;
}

/** The rows the route reads, as the database has them. */
export interface ProgressRows {
  /** The account finished its setup: profile, first scan, first scores. */
  onboarded: boolean;
  /** Every application that was sent or settled: its status now, and when it was first sent. */
  applications: { id: string; status: string; appliedAt: Date | null }[];
  /** The candidate's logged actions: status changes, follow-ups, referral drafts. */
  events: { applicationId: string; kind: string; toStatus: string | null; at: Date }[];
  /** When each tailored résumé that has a PDF was made. */
  resumes: Date[];
}

/** What the candidate has done, counted once each. */
export interface ProgressInput {
  onboarded: boolean;
  /** Applications sent, including those whose date was never recorded. */
  sent: number;
  /** When each application with a known date was sent. */
  sentAt: Date[];
  replies: number;
  interviews: number;
  offers: number;
  followUps: Date[];
  /** The first draft for each application: a second copy of the same request adds nothing. */
  referrals: Date[];
  tailored: Date[];
  /** Every logged action, for the streak: any of them makes its day an active one. */
  activity: Date[];
}

/**
 * Counts what the rows show, once each.
 *
 * An application counts as sent while its status says so, or once it is settled after having
 * been sent. One moved back to "Evaluated" was a slip, and counts for nothing. The same goes
 * for how far it got: a live application is as far along as its status; a settled one keeps
 * the furthest status its history shows.
 */
export function progressInputFrom(rows: ProgressRows): ProgressInput {
  const reached = new Map<string, Set<string>>();
  const referralAt = new Map<string, Date>();
  const followUps: Date[] = [];

  for (const event of rows.events) {
    if (event.kind === "status" && event.toStatus) {
      const seen = reached.get(event.applicationId) ?? new Set<string>();
      seen.add(event.toStatus);
      reached.set(event.applicationId, seen);
    } else if (event.kind === "follow_up") {
      followUps.push(event.at);
    } else if (event.kind === "referral_draft") {
      const first = referralAt.get(event.applicationId);
      if (!first || event.at < first) referralAt.set(event.applicationId, event.at);
    }
  }

  let sent = 0;
  let replies = 0;
  let interviews = 0;
  let offers = 0;
  const sentAt: Date[] = [];

  for (const app of rows.applications) {
    const live = SENT.includes(app.status);
    const closed = CLOSED.includes(app.status);
    if (!live && !closed) continue;

    const history = closed ? (reached.get(app.id) ?? new Set<string>()) : new Set<string>();
    const got = (statuses: string[]) =>
      statuses.includes(app.status) || statuses.some((status) => history.has(status));

    const wasSent = live || app.appliedAt !== null || got(SENT);
    if (!wasSent) continue;
    sent++;
    if (app.appliedAt) sentAt.push(app.appliedAt);
    if (got(REPLIED)) replies++;
    if (got(["Interview", "Offer"])) interviews++;
    if (got(["Offer"])) offers++;
  }

  return {
    onboarded: rows.onboarded,
    sent,
    sentAt,
    replies,
    interviews,
    offers,
    followUps,
    referrals: [...referralAt.values()],
    tailored: rows.resumes,
    activity: rows.events.map((event) => event.at),
  };
}

export interface MilestoneView {
  id: string;
  title: string;
  /** What earns it, worded so it reads the same before and after it is earned. */
  detail: string;
  earned: boolean;
  /** How far along, never past `target`. */
  current: number;
  target: number;
}

export interface WeekDayView {
  /** "2026-12-21" in the candidate's zone. */
  day: string;
  /** "Monday". */
  name: string;
  active: boolean;
  today: boolean;
  /** Later this week: not missed, just not here yet. */
  future: boolean;
}

export interface ProgressView {
  points: number;
  level: number;
  levelName: string;
  /** Where this level began, and where the next begins. */
  levelFloor: number;
  nextLevelAt: number;
  /** What the points are made of, in the order of `POINTS`; kinds not done yet are left out. */
  breakdown: { kind: PointKind; label: string; count: number; points: number }[];
  streak: {
    /** Days in a row with something done, up to today, or to yesterday if today is still open. */
    days: number;
    best: number;
    activeToday: boolean;
  };
  /** Monday to Sunday of this week. */
  week: WeekDayView[];
  weekly: { sent: number; goal: number };
  milestones: MilestoneView[];
}

function shiftDay(day: string, by: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date) + by * DAY_MS).toISOString().slice(0, 10);
}

/** 0 for Monday … 6 for Sunday. */
function weekdayOf(day: string): number {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return (new Date(Date.UTC(year, month - 1, date)).getUTCDay() + 6) % 7;
}

function longestRun(days: Set<string>): number {
  let best = 0;
  for (const day of days) {
    // Count each run once, from its first day.
    if (days.has(shiftDay(day, -1))) continue;
    let length = 1;
    for (let next = shiftDay(day, 1); days.has(next); next = shiftDay(next, 1)) length++;
    best = Math.max(best, length);
  }
  return best;
}

function milestone(
  id: string,
  title: string,
  detail: string,
  current: number,
  target: number,
): MilestoneView {
  return {
    id,
    title,
    detail,
    earned: current >= target,
    current: Math.min(current, target),
    target,
  };
}

/**
 * Everything the progress panel shows, for one moment in one time zone. Days are the
 * candidate's days: an application sent at 23:30 in Tokyo belongs to that Tokyo day.
 */
export function buildProgress(
  input: ProgressInput,
  now: Date,
  timeZone: string | null | undefined,
  weeklyGoal: number = DEFAULT_WEEKLY_GOAL,
): ProgressView {
  const counts: Record<PointKind, number> = {
    setup: input.onboarded ? 1 : 0,
    application: input.sent,
    tailored: input.tailored.length,
    followUp: input.followUps.length,
    referral: input.referrals.length,
    reply: input.replies,
    interview: input.interviews,
    offer: input.offers,
  };
  const breakdown = (Object.keys(POINTS) as PointKind[])
    .filter((kind) => counts[kind] > 0)
    .map((kind) => ({
      kind,
      label: KIND_LABELS[kind][counts[kind] === 1 ? 0 : 1],
      count: counts[kind],
      points: counts[kind] * POINTS[kind],
    }));
  const points = breakdown.reduce((sum, row) => sum + row.points, 0);
  const level = levelFor(points);

  const today = isoDay(now, timeZone);
  const activeDays = new Set<string>();
  for (const at of [
    ...input.sentAt,
    ...input.followUps,
    ...input.referrals,
    ...input.tailored,
    ...input.activity,
  ]) {
    const day = isoDay(at, timeZone);
    // A date ahead of now is a clock that was wrong, not a day that happened.
    if (day && day <= today) activeDays.add(day);
  }

  const activeToday = activeDays.has(today);
  let days = 0;
  for (let day = activeToday ? today : shiftDay(today, -1); activeDays.has(day); ) {
    days++;
    day = shiftDay(day, -1);
  }
  const best = Math.max(days, longestRun(activeDays));

  const monday = shiftDay(today, -weekdayOf(today));
  const week = WEEKDAYS.map((name, i) => {
    const day = shiftDay(monday, i);
    return { day, name, active: activeDays.has(day), today: day === today, future: day > today };
  });
  const sentThisWeek = input.sentAt.filter((at) => {
    const day = isoDay(at, timeZone);
    return day >= monday && day <= today;
  }).length;

  const milestones = [
    milestone("setup", "On the radar", "Profile set up and first scan run", counts.setup, 1),
    milestone("application-1", "First application", "Your first application sent", input.sent, 1),
    milestone("application-5", "Five sent", "Five applications sent", input.sent, 5),
    milestone("application-10", "Ten sent", "Ten applications sent", input.sent, 10),
    milestone(
      "application-25",
      "Twenty-five sent",
      "Twenty-five applications sent",
      input.sent,
      25,
    ),
    milestone("tailored-1", "Made to measure", "A résumé tailored to a job", counts.tailored, 1),
    milestone("follow-up-3", "Follow-through", "Three follow-ups sent", counts.followUp, 3),
    milestone("referral-1", "Warm introduction", "A referral request drafted", counts.referral, 1),
    milestone("streak-5", "Five days running", "Five days in a row on your search", best, 5),
    milestone("reply-1", "First reply", "A reply from an employer", input.replies, 1),
    milestone("interview-1", "First interview", "An interview reached", input.interviews, 1),
    milestone("interview-3", "Three interviews", "Three interviews reached", input.interviews, 3),
    milestone("offer-1", "The offer", "An offer received", input.offers, 1),
  ];

  return {
    points,
    level,
    levelName: levelName(level),
    levelFloor: levelFloor(level),
    nextLevelAt: levelFloor(level + 1),
    breakdown,
    streak: { days, best, activeToday },
    week,
    weekly: { sent: sentThisWeek, goal: weeklyGoal },
    milestones,
  };
}

/** What changed between two looks at the same account: what there is to celebrate. */
export interface ProgressGain {
  /** Points added; 0 when nothing was added (or some were taken back). */
  points: number;
  /** The new level, when one was reached. */
  level: number | null;
  /** Milestones earned since the earlier look. */
  milestones: MilestoneView[];
}

/**
 * `now` with the level and the milestones that were there before: one that comes back, when a
 * change that took it away is undone, is no news. Points are counted as they are.
 */
export function mostSeen(before: ProgressView, now: ProgressView): ProgressView {
  const had = new Set(before.milestones.filter((m) => m.earned).map((m) => m.id));
  return {
    ...now,
    level: Math.max(before.level, now.level),
    milestones: now.milestones.map((m) => (had.has(m.id) ? { ...m, earned: true } : m)),
  };
}

export function progressGain(before: ProgressView, after: ProgressView): ProgressGain {
  const had = new Set(before.milestones.filter((m) => m.earned).map((m) => m.id));
  return {
    points: Math.max(0, after.points - before.points),
    level: after.level > before.level ? after.level : null,
    milestones: after.milestones.filter((m) => m.earned && !had.has(m.id)),
  };
}
