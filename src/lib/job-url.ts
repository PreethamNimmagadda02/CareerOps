/**
 * Job links a candidate pastes in. Two jobs:
 *
 *  - Put each link in one canonical form, so the same job copied from
 *    different places (with tracking tags, a trailing slash, a LinkedIn search
 *    page) is recognised as one job and matched to the shared posting corpus.
 *  - Refuse links into a private network. The scoring worker opens these links
 *    in a real browser that can reach internal services, so an internal
 *    address must never get that far. `fetchJD` (jd.ts) re-checks every
 *    request the page makes, since a public page can still point inward.
 */
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * Query parameters that only record where a click came from (lower-case).
 * Not `ref` or `refid`: some sites use them for the job's own id or for a
 * referral code, and losing either is worse than missing a duplicate.
 */
const TRACKING_PARAMS = new Set([
  "gclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "igshid",
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
  "ref_src",
  "trk",
  "trkinfo",
  "trackingid",
  "gh_src",
  "lever-source",
  "lever-origin",
]);

/**
 * Address ranges no public job page lives in: private, loopback, link-local
 * (incl. cloud metadata), carrier-grade NAT, documentation, multicast and
 * reserved. IPv4 rules also catch IPv4-mapped IPv6 (`::ffff:127.0.0.1`).
 * Never add `::ffff:0:0/96` here: Node's BlockList then matches every IPv4
 * address.
 */
const PRIVATE_RANGES = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  PRIVATE_RANGES.addSubnet(net, bits, "ipv4");
}
for (const [net, bits] of [
  ["::", 96], // unspecified, loopback and IPv4-compatible
  ["64:ff9b::", 96], // NAT64: embeds an IPv4 address
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23], // Teredo and other IETF special-purpose blocks
  ["2001:db8::", 32],
  ["2002::", 16], // 6to4: embeds an IPv4 address
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10],
  ["ff00::", 8], // multicast
] as const) {
  PRIVATE_RANGES.addSubnet(net, bits, "ipv6");
}

/** Name suffixes that only resolve inside a private network. */
const PRIVATE_SUFFIXES = [
  ".localhost",
  ".local",
  ".localdomain",
  ".internal",
  ".intranet",
  ".lan",
  ".home.arpa",
  ".corp",
];

function bareHost(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
}

/** True for an IP literal outside every private, local and reserved range. */
export function isPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return false;
  return !PRIVATE_RANGES.check(ip, family === 4 ? "ipv4" : "ipv6");
}

/**
 * Whether a URL's hostname (as `URL.hostname` gives it) could be a public
 * site, judged without DNS. The WHATWG URL parser has already turned encoded
 * IPv4 forms (`2130706433`, `0x7f.1`, `127.1`) into dotted decimal.
 */
export function isPublicHostname(hostname: string): boolean {
  const host = bareHost(hostname);
  if (!host) return false;
  if (isIP(host)) return isPublicIp(host);
  if (host === "localhost" || PRIVATE_SUFFIXES.some((s) => host.endsWith(s))) return false;
  // A single-label name ("intranet", "minio") resolves on the local network.
  return host.includes(".");
}

/**
 * "public" when every address the host resolves to is public; "private" when
 * any isn't; "unknown" when it doesn't resolve at all.
 */
export async function checkHost(hostname: string): Promise<"public" | "private" | "unknown"> {
  if (!isPublicHostname(hostname)) return "private";
  const host = bareHost(hostname);
  if (isIP(host)) return "public";
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    return "unknown";
  }
  if (addresses.length === 0) return "unknown";
  return addresses.every((a) => isPublicIp(a.address)) ? "public" : "private";
}

/** Rewrite links from the big job boards to the one URL that shows the job itself. */
function useBoardJobUrl(u: URL): void {
  const host = u.hostname;
  if (host === "linkedin.com" || host.endsWith(".linkedin.com")) {
    // /jobs/view/<id>, /jobs/view/<title-slug>-<id>, or a search/collections
    // page with the job open (?currentJobId=<id>).
    const id =
      u.pathname.match(/^\/jobs\/view\/(?:[^/]*?-)?(\d{6,})\/?$/)?.[1] ??
      (u.pathname.startsWith("/jobs") ? u.searchParams.get("currentJobId") : null);
    if (id && /^\d{6,}$/.test(id)) {
      u.hostname = "www.linkedin.com";
      u.pathname = `/jobs/view/${id}`;
      u.search = "";
    }
  } else if (host === "naukri.com" || host.endsWith(".naukri.com")) {
    // Every query parameter on a Naukri job page is click tracking.
    if (u.pathname.startsWith("/job-listings-")) u.search = "";
  } else if (host === "indeed.com" || host.endsWith(".indeed.com")) {
    // A job is ?jk=<key>; search pages carry the open job as ?vjk=<key>.
    const key = u.searchParams.get("jk") ?? u.searchParams.get("vjk");
    if (key && /^[a-z0-9]+$/i.test(key)) {
      u.pathname = "/viewjob";
      u.search = `?jk=${key}`;
    }
  }
}

/** Drop tracking parameters, leaving every other parameter exactly as written. */
function dropTrackingParams(u: URL): void {
  if (!u.search) return;
  const kept = u.search
    .slice(1)
    .split("&")
    .filter((pair) => {
      if (!pair) return false;
      let key = pair.split("=")[0] ?? "";
      try {
        key = decodeURIComponent(key.replace(/\+/g, " "));
      } catch {
        /* keep the raw key */
      }
      key = key.toLowerCase();
      return !(key.startsWith("utm_") || TRACKING_PARAMS.has(key));
    });
  u.search = kept.length ? `?${kept.join("&")}` : "";
}

export type JobUrlResult =
  | {
      ok: true;
      /** The canonical link to store. */
      url: string;
      /** Forms the same job may already be stored under, for lookups. */
      variants: string[];
    }
  | { ok: false; error: string };

const PRIVATE_LINK_ERROR = "That link points to a private network. Paste the job's public link.";

/** Longest canonical job link accepted; Postgres can't index much longer text. */
const MAX_JOB_URL_CHARS = 2048;

/**
 * Check a pasted job link's shape and put it in canonical form: no fragment,
 * no tracking parameters, no trailing slash, and the job's own page for
 * LinkedIn, Indeed and Naukri links. No DNS — see `checkJobUrl`.
 */
export function normalizeJobUrl(raw: string): JobUrlResult {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, error: "That doesn't look like a link. Paste the full job URL." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, error: "Only http(s) job links are supported." };
  }
  if (u.username || u.password) {
    return { ok: false, error: "Remove the username and password from the link." };
  }
  if (!isPublicHostname(u.hostname)) return { ok: false, error: PRIVATE_LINK_ERROR };
  // Job sites use the standard ports; internal services listen on others.
  if (u.port) {
    return { ok: false, error: "Links with a port number (like :8080) aren't supported." };
  }

  u.hash = "";
  const asPasted = u.toString();
  useBoardJobUrl(u);
  dropTrackingParams(u);
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, "") || "/";
  const url = u.toString();
  // Far longer than a job page's link, and too long to store and index.
  if (url.length > MAX_JOB_URL_CHARS) {
    return { ok: false, error: "That link is too long. Paste the link to the job's own page." };
  }

  const variants = new Set([url, asPasted]);
  if (u.pathname !== "/") {
    u.pathname = `${u.pathname}/`;
    variants.add(u.toString());
  }
  return { ok: true, url, variants: [...variants] };
}

/** `normalizeJobUrl`, plus a DNS check that the host resolves only to public addresses. */
export async function checkJobUrl(raw: string): Promise<JobUrlResult> {
  const result = normalizeJobUrl(raw);
  if (!result.ok) return result;
  const verdict = await checkHost(new URL(result.url).hostname);
  if (verdict === "private") return { ok: false, error: PRIVATE_LINK_ERROR };
  if (verdict === "unknown") {
    return { ok: false, error: "We couldn't find that website. Check the link and try again." };
  }
  return result;
}
