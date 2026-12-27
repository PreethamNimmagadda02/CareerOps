import type { Browser } from "playwright";

import { foldText, unicodeWordPattern } from "./geo/fold.js";
import { checkHost, isPublicIp } from "./job-url.js";
import { JOB_TEXT_WORDS, SIGN_IN_WALL_WORDS, type JobTextSignal } from "./world-words.js";

const PAGE_TIMEOUT_MS = 30_000;
/** The most job-description text a prompt gets, fetched or pasted. */
export const MAX_JD_CHARS = 8000;

/** Sentinel for a page that pointed the browser at a private network address. */
const BLOCKED_SENTINEL = "(JD fetch failed: the page tried to reach a private network address)";
/** Sentinel for a link whose host doesn't resolve, worded as the browser words it. */
const NOT_FOUND_SENTINEL = "(JD fetch failed: net::ERR_NAME_NOT_RESOLVED)";
/** Sentinel for a page that opened with no text on it. */
const EMPTY_SENTINEL = "(Could not extract text)";
/** How every other sentinel starts; the reason and ")" follow. */
const FAILED_PREFIX = "(JD fetch failed: ";

type HostVerdict = Awaited<ReturnType<typeof checkHost>>;

/** What one visit to a job's page found. */
export interface JobPage {
  /** The HTTP status the page came with; null when it didn't open or gave none. */
  status: number | null;
  /**
   * Everything on the page, menus and footers too; only when `wholePage` was asked for. For
   * looking phrases up in, never for storing or showing: unlike `jd`, it is also given for a page
   * that reached a private address.
   */
  wholeText: string;
  /** The job description, or a `(...)`-prefixed sentinel saying why there is none. */
  jd: string;
}

export interface VisitOptions {
  timeoutMs?: number;
  /** Also return the page's whole text, for what a board says outside the description. */
  wholePage?: boolean;
  userAgent?: string;
}

/**
 * Fetch and extract the visible text of a job description page. Returns a
 * `(...)`-prefixed sentinel string on failure so callers can detect it.
 */
export async function fetchJD(browser: Browser, url: string): Promise<string> {
  return (await visitJobPage(browser, url)).jd;
}

/** A visit that read nothing, and the sentinel that says why. */
const nothingRead = (jd: string): JobPage => ({ status: null, wholeText: "", jd });

/**
 * Open a job's page once and read it.
 *
 * The link may be one a candidate pasted, and the worker's browser can reach
 * internal services. So every request the page makes is vetted: requests to
 * private addresses are refused, and WebSockets are refused. Two things get
 * past that vetting: redirects, which the browser follows without consulting
 * the route handler, and a DNS answer that changes between our lookup and the
 * browser's (DNS rebinding). So the page is also thrown away if any redirect
 * hop or any response actually came from a private address, before any of its
 * text can reach a report.
 */
export async function visitJobPage(
  browser: Browser,
  url: string,
  opts: VisitOptions = {},
): Promise<JobPage> {
  // One DNS verdict per host for the whole page load.
  const verdicts = new Map<string, Promise<HostVerdict>>();
  const hostVerdict = (hostname: string): Promise<HostVerdict> => {
    let verdict = verdicts.get(hostname);
    if (!verdict) {
      verdict = checkHost(hostname);
      verdicts.set(hostname, verdict);
    }
    return verdict;
  };
  const isPublicTarget = async (target: string): Promise<boolean> => {
    let u: URL;
    try {
      u = new URL(target);
    } catch {
      return false;
    }
    if (u.protocol === "data:" || u.protocol === "blob:") return true;
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return (await hostVerdict(u.hostname)) === "public";
  };

  // The job link itself must be a public http(s) page (data:/blob: are only
  // fine for resources a page loads). A host that doesn't resolve at all is a
  // dead link, not a private one.
  if (!/^https?:\/\//i.test(url)) return nothingRead(BLOCKED_SENTINEL);
  let linkVerdict: HostVerdict;
  try {
    linkVerdict = await hostVerdict(new URL(url).hostname);
  } catch {
    return nothingRead("(JD fetch failed: invalid URL)");
  }
  if (linkVerdict === "unknown") return nothingRead(NOT_FOUND_SENTINEL);
  if (linkVerdict !== "public") return nothingRead(BLOCKED_SENTINEL);

  // Its own context, so service workers (which bypass routing) stay off.
  const page = await browser.newPage({
    serviceWorkers: "block",
    ...(opts.userAgent ? { userAgent: opts.userAgent } : {}),
  });
  // Whether each redirect hop and each response really came from a public address.
  const origins: Promise<boolean>[] = [];
  page.on("request", (request) => {
    if (request.redirectedFrom()) origins.push(isPublicTarget(request.url()));
  });
  // (Behind an HTTP proxy on a private address this would refuse every page.)
  page.on("response", (response) => {
    origins.push(
      response.serverAddr().then(
        // No address means no network connection was made (cache, data:).
        // IPv6 addresses come in brackets.
        (addr) => !addr || isPublicIp(addr.ipAddress.replace(/^\[|\]$/g, "")),
        // Where it came from is unknown, so don't trust it.
        () => false,
      ),
    );
  });
  try {
    await page.routeWebSocket(/.*/, (ws) => ws.close());
    await page.route("**/*", async (route) => {
      const request = route.request();
      // Only text is read: skip heavy media, which is also less to vet.
      if (["image", "media", "font"].includes(request.resourceType())) return route.abort();
      if (await isPublicTarget(request.url())) return route.continue();
      return route.abort("blockedbyclient");
    });
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: opts.timeoutMs ?? PAGE_TIMEOUT_MS,
    });
    const status = response?.status() ?? null;
    await page.waitForTimeout(2500);
    // Read before the description, which is found by taking the page's menus and footers out.
    const wholeText = opts.wholePage ? await page.locator("body").innerText() : "";
    const text = await page.evaluate((maxChars: number) => {
      for (const el of document.querySelectorAll("script,style,nav,header,footer")) el.remove();
      return (document.body?.innerText || "")
        .replace(/\s{3,}/g, "\n\n")
        .trim()
        .slice(0, maxChars);
    }, MAX_JD_CHARS);
    const allPublic = !(await Promise.all(origins)).includes(false);
    return { status, wholeText, jd: allPublic ? text || EMPTY_SENTINEL : BLOCKED_SENTINEL };
  } catch (err) {
    return nothingRead(`${FAILED_PREFIX}${(err as Error).message})`);
  } finally {
    await page.close().catch(() => {});
  }
}

/**
 * Whether a `fetchJD` result represents a real extraction, not one of its sentinels. A page's
 * own text may start with a bracket too: "(株)サンプル", "(Senior) Engineer".
 */
export function isJdOk(jdText: string): boolean {
  return jdText !== EMPTY_SENTINEL && !jdText.startsWith(FAILED_PREFIX);
}

/**
 * Bucket a failed `fetchJD` sentinel into a short, stable category so callers
 * can log a breakdown of *why* extractions failed instead of just a count —
 * that breakdown is what tells us which fix (longer wait, retry, per-site
 * handling) is actually worth making.
 */
export function describeJdFailure(jdText: string): string {
  if (jdText === EMPTY_SENTINEL) return "empty extraction";
  if (jdText === BLOCKED_SENTINEL) return "private address";
  const match = jdText.match(/^\(JD fetch failed: (.+)\)$/);
  if (!match) return "unknown";
  const message = match[1];
  if (/timeout/i.test(message)) return "timeout";
  const netErr = message.match(/net::ERR_[A-Z_]+/);
  if (netErr) return netErr[0];
  return message.length > 60 ? `${message.slice(0, 60)}…` : message;
}

/** Below this many characters a page can't hold a real job description. */
const MIN_JD_CHARS = 200;

/** Phrases from sign-in walls and bot checks. */
const WALL_PATTERNS = [
  /\bsign[ -]?in\b/i,
  /\blog[ -]?in\b/i,
  /\bsign[ -]?up\b/i,
  /\bjoin now\b/i,
  /\bcreate (?:an |your )?account\b/i,
  /\bforgot (?:your )?password\b/i,
  /\bcaptcha\b/i,
  /\bare you (?:a )?(?:human|robot)\b/i,
  /\bverify (?:that )?you(?:'re| are) (?:a )?human\b/i,
  /\bunusual traffic\b/i,
  /\bchecking your browser\b/i,
  /\benable (?:javascript|cookies)\b/i,
  /\baccess denied\b/i,
];

/** Words nearly every job description uses, one pattern for each thing a description says. */
const JD_PATTERNS: Record<JobTextSignal, RegExp> = {
  responsibilities: /responsibilit/i,
  requirements: /requirement/i,
  qualifications: /qualification/i,
  experience: /\bexperience\b/i,
  skills: /\bskills?\b/i,
  whatYouWillDo: /what you(?:'ll| will) do/i,
  aboutTheRole: /about (?:the|this) (?:role|job|position)/i,
  youWill: /\byou will\b/i,
  benefits: /\bbenefits\b/i,
};

const JOB_TEXT_SIGNALS = Object.keys(JD_PATTERNS) as JobTextSignal[];

/** The same wording in other languages, matched against folded text. */
interface WorldPatterns {
  wall: RegExp;
  jobText: Record<JobTextSignal, RegExp>;
}

let worldPatterns: WorldPatterns | undefined;

/** Built on first use, so the cost of compiling the long word lists stays out of processes that never check a page. */
function otherLanguages(): WorldPatterns {
  worldPatterns ??= {
    wall: unicodeWordPattern(SIGN_IN_WALL_WORDS),
    jobText: Object.fromEntries(
      JOB_TEXT_SIGNALS.map((signal) => [signal, unicodeWordPattern(JOB_TEXT_WORDS[signal])]),
    ) as Record<JobTextSignal, RegExp>,
  };
  return worldPatterns;
}

export type JdReadability = { ok: true } | { ok: false; reason: string };

/**
 * Whether text is worth scoring as a job description. A fetch error, an empty
 * page, a sign-in wall or a bot check would otherwise get a confident score
 * for a job nobody read, so callers skip those and ask for the text instead.
 * `reason` finishes the sentence "We couldn't read this job's description: …".
 */
export function checkJdReadable(text: string): JdReadability {
  if (!isJdOk(text)) {
    const kind = describeJdFailure(text);
    if (kind === "empty extraction") return { ok: false, reason: "the page had no readable text" };
    if (kind === "private address") {
      return { ok: false, reason: "the link points to a private network" };
    }
    if (kind === "timeout") return { ok: false, reason: "the page took too long to load" };
    return { ok: false, reason: "the page couldn't be opened" };
  }
  const body = text.trim();
  if (body.length < MIN_JD_CHARS) return { ok: false, reason: "the page had almost no text" };
  const folded = foldText(body);
  const world = otherLanguages();
  const walled = WALL_PATTERNS.some((re) => re.test(body)) || world.wall.test(folded);
  // Each thing counts once, in whichever language the page says it.
  const jdSignals = JOB_TEXT_SIGNALS.filter(
    (signal) => JD_PATTERNS[signal].test(body) || world.jobText[signal].test(folded),
  ).length;
  // A real posting can carry a "Sign in to apply" button; a wall has no job text.
  if (walled && jdSignals < 2 && body.length < 3000) {
    return { ok: false, reason: "the site asked for a sign-in or a robot check" };
  }
  return { ok: true };
}
