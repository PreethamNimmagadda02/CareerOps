import { NextResponse } from "next/server";

import { cleanTitle, isUsableTitle, matchTitles } from "@/lib/job-titles";
import { cacheGetJSON, cacheSetJSON } from "@/lib/kv";

export const runtime = "nodejs";

/**
 * GET /api/job-titles?q=<query> — autocomplete job title suggestions
 *
 * Sourced from real, currently-listed job postings across TWO free, keyless
 * public job boards:
 *   - We Work Remotely (10 category RSS feeds — programming, design,
 *     devops/sysadmin, product, management/finance, customer support,
 *     sales/marketing) — the primary source, ~200+ unique titles, broad
 *     coverage across both tech and non-tech roles.
 *   - RemoteOK (single JSON feed) — a smaller, tech-focused supplement.
 *
 * Combining both gives a much larger and more varied pool than either alone
 * (roughly 300+ unique titles vs. ~90 from RemoteOK by itself), covering
 * engineering, product, design, sales, marketing, support, and finance
 * roles — not just software engineering.
 *
 * Titles are cleaned (company-name prefixes, gender-marker suffixes like
 * "(m/w/d)" or "(H/F)", HTML entities, trailing location fragments), kept in
 * whatever language they were written in, then cached in-memory (the
 * combined fetch is a non-trivial number of requests — too slow/heavy to
 * redo on every keystroke). Matching ignores case and accents, so
 * "developpeur" finds "Développeur Backend".
 *
 * Used for both "Job titles you want" and "Avoid these roles" — both are
 * just free-form job-title strings, so the same suggestion source works
 * for either direction.
 */

const UA = "CareerOps/1.0 (job-search dashboard; contact@careerops.dev)";
const CACHE_TTL_SEC = 6 * 60 * 60; // 6 hours
const CACHE_KEY = "job-titles:v2";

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

// Per-process guard to coalesce concurrent upstream fetches on a single node.
// The fetched result itself is stored in the shared KV cache (Redis when
// configured) so the expensive multi-feed fetch is reused across every
// instance, not just within one process.
let inFlight: Promise<string[]> | null = null;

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
      return [...xml.matchAll(/<title>(.*?)<\/title>/g)].map((m) => m[1]).slice(1);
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
  const [wwr, remoteok] = await Promise.allSettled([fetchWWRTitles(), fetchRemoteOKTitles()]);

  const raw = [
    ...(wwr.status === "fulfilled" ? wwr.value : []),
    ...(remoteok.status === "fulfilled" ? remoteok.value : []),
  ];

  const cleaned = raw.map(cleanTitle).filter(isUsableTitle);
  return [...new Set(cleaned)];
}

async function getTitles(): Promise<string[]> {
  // Shared cache first (Redis across instances, in-memory otherwise).
  const cached = await cacheGetJSON<string[]>(CACHE_KEY);
  if (cached && cached.length) return cached;

  // Coalesce concurrent requests on this node into a single upstream fetch.
  if (!inFlight) {
    inFlight = fetchTitles()
      .then(async (titles) => {
        if (titles.length) await cacheSetJSON(CACHE_KEY, titles, CACHE_TTL_SEC);
        return titles;
      })
      .catch((err) => {
        console.warn("[job-titles] fetch failed:", (err as Error).message);
        return [] as string[];
      })
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get("q")?.trim();

  if (!q || q.length < 2) {
    return NextResponse.json([], { status: 200 });
  }

  try {
    const titles = await getTitles();
    // Titles that *start with* the query first, then shorter titles; accents ignored.
    return NextResponse.json(matchTitles(titles, q));
  } catch (err) {
    console.warn("[job-titles] error:", (err as Error).message);
    return NextResponse.json([], { status: 200 });
  }
}
