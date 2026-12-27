/**
 * Job titles from today's listings on two free public job boards: We Work Remotely (ten RSS feeds)
 * and RemoteOK (one JSON feed). `/api/options` adds them to its own list of titles.
 *
 * Reading them takes seconds, so nobody waits: a request gets what the shared cache holds, and
 * starts a refresh when that is empty.
 */
import { cleanTitle, isUsableTitle } from "./job-titles";
import { cacheGetJSON, cacheSetJSON } from "./kv";

const UA = "CareerOps/1.0 (job-search dashboard; contact@careerops.dev)";
const CACHE_TTL_SEC = 6 * 60 * 60; // 6 hours
const CACHE_KEY = "job-titles:v2";
const RETRY_MS = 10 * 60 * 1000;

const WWR_CATEGORIES = [
  "remote-full-stack-programming-jobs",
  "remote-front-end-programming-jobs",
  "remote-back-end-programming-jobs",
  "remote-programming-jobs",
  "remote-design-jobs",
  "remote-devops-sysadmin-jobs",
  "remote-management-and-finance-jobs",
  "remote-product-jobs",
  "remote-customer-support-jobs",
  "remote-sales-and-marketing-jobs",
];

async function fetchWWRTitles(): Promise<string[]> {
  const results = await Promise.allSettled(
    WWR_CATEGORIES.map(async (cat) => {
      const res = await fetch(`https://weworkremotely.com/categories/${cat}.rss`, {
        headers: { "User-Agent": UA, Accept: "application/rss+xml, application/xml" },
        signal: AbortSignal.timeout(6_000),
      });
      if (!res.ok) throw new Error(`WWR ${cat} returned ${res.status}`);
      const xml = await res.text();
      // Skip index 0 — that's the channel's own <title>, not a job listing.
      return [...xml.matchAll(/<title>(.*?)<\/title>/g)].map((m) => m[1] ?? "").slice(1);
    }),
  );
  return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

async function fetchRemoteOKTitles(): Promise<string[]> {
  const res = await fetch("https://remoteok.com/api", {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(6_000),
  });
  if (!res.ok) throw new Error(`RemoteOK returned ${res.status}`);
  const data = (await res.json()) as Array<{ position?: string }>;
  return data
    .map((entry) => entry.position?.trim())
    .filter((t): t is string => typeof t === "string" && t.length > 1 && t.length < 80);
}

async function fetchTitles(): Promise<string[]> {
  const feeds = await Promise.allSettled([fetchWWRTitles(), fetchRemoteOKTitles()]);
  const raw = feeds.flatMap((feed) => (feed.status === "fulfilled" ? feed.value : []));
  return [...new Set(raw.map(cleanTitle).filter(isUsableTitle))];
}

// One refresh at a time on this node, and none for a while after one: a board that is down isn't
// asked again at every letter typed.
let refreshed = 0;

/** The titles listed today, as far as they are known now; never waits for the job boards. */
export async function listedTitles(): Promise<string[]> {
  const cached = await cacheGetJSON<string[]>(CACHE_KEY);
  if (cached && cached.length > 0) return cached;
  if (Date.now() - refreshed > RETRY_MS) {
    refreshed = Date.now();
    void fetchTitles()
      .then((titles) => (titles.length > 0 ? cacheSetJSON(CACHE_KEY, titles, CACHE_TTL_SEC) : null))
      .catch((err) => console.warn("[listed-titles] fetch failed:", (err as Error).message));
  }
  return [];
}
