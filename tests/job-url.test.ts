import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));

import { lookup } from "node:dns/promises";
import { checkJobUrl, isPublicIp, normalizeJobUrl } from "../src/lib/job-url.js";

describe("normalizeJobUrl", () => {
  it("recognises the same job pasted with tracking tags, a fragment or a trailing slash", () => {
    const canonical = "https://boards.greenhouse.io/groww/jobs/123";
    for (const raw of [
      canonical,
      `${canonical}/`,
      `${canonical}?utm_source=linkedin&utm_medium=social`,
      `${canonical}/?utm_source=linkedin#apply`,
      ` ${canonical}?fbclid=abc&gclid=def `,
    ]) {
      expect(normalizeJobUrl(raw), raw).toMatchObject({ ok: true, url: canonical });
    }
  });

  it("keeps the parameters that identify the job, exactly as written", () => {
    expect(
      normalizeJobUrl("https://acme.com/careers?gh_jid=42&utm_campaign=x&gh_src=abc&team=a%20b"),
    ).toMatchObject({ ok: true, url: "https://acme.com/careers?gh_jid=42&team=a%20b" });
    // `ref` can be the job's id or a referral code, so it stays.
    expect(normalizeJobUrl("https://acme.com/job?ref=EMP123&utm_source=x&refId=R9")).toMatchObject({
      ok: true,
      url: "https://acme.com/job?ref=EMP123&refId=R9",
    });
  });

  it("rejects a link too long to store", () => {
    expect(normalizeJobUrl(`https://acme.com/jobs/${"a".repeat(2100)}`)).toEqual({
      ok: false,
      error: "That link is too long. Paste the link to the job's own page.",
    });
  });

  it("offers the slash form and the link as pasted for corpus and duplicate lookups", () => {
    const r = normalizeJobUrl("https://jobs.lever.co/acme/abc-123?lever-source=LinkedIn");
    expect(r.ok && r.variants).toEqual(
      expect.arrayContaining([
        "https://jobs.lever.co/acme/abc-123",
        "https://jobs.lever.co/acme/abc-123/",
        "https://jobs.lever.co/acme/abc-123?lever-source=LinkedIn",
      ]),
    );
  });

  it("turns LinkedIn search, collection and slugged links into the job's own page", () => {
    for (const raw of [
      "https://www.linkedin.com/jobs/view/4012345678/?refId=abc&trackingId=xyz",
      "https://in.linkedin.com/jobs/view/backend-engineer-at-acme-4012345678",
      "https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4012345678",
      "https://www.linkedin.com/jobs/search/?currentJobId=4012345678&keywords=backend",
    ]) {
      expect(normalizeJobUrl(raw), raw).toMatchObject({
        ok: true,
        url: "https://www.linkedin.com/jobs/view/4012345678",
      });
    }
  });

  it("strips Naukri click tracking and keeps only Indeed's job key", () => {
    const naukri =
      "https://www.naukri.com/job-listings-backend-engineer-acme-bengaluru-3-to-6-years-201224012345";
    expect(normalizeJobUrl(`${naukri}?src=jobsearchDesk&sid=17&xp=1&px=1`)).toMatchObject({
      url: naukri,
    });
    expect(
      normalizeJobUrl("https://in.indeed.com/jobs?q=backend&l=Bengaluru&vjk=abc123def"),
    ).toMatchObject({ url: "https://in.indeed.com/viewjob?jk=abc123def" });
  });

  it("rejects links that aren't public http(s) pages", () => {
    for (const raw of [
      "not a link",
      "javascript:alert(1)",
      "ftp://example.com/job",
      "https://user:pw@example.com/job",
      "https://example.com:8443/job",
    ]) {
      expect(normalizeJobUrl(raw).ok, raw).toBe(false);
    }
  });

  it("rejects links into a private network, however the address is written", () => {
    for (const raw of [
      "http://localhost/admin",
      "http://app.localhost/",
      "http://127.0.0.1/",
      "http://2130706433/",
      "http://0x7f.1/",
      "http://127.1/",
      "http://0.0.0.0/",
      "http://169.254.169.254/latest/meta-data/",
      "http://169.254.170.2/v2/metadata",
      "http://10.0.1.5/",
      "http://172.20.0.3/",
      "http://192.168.1.1/",
      "http://100.64.0.1/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[fd00::1]/",
      "http://[fe80::1]/",
      "http://minio/",
      "http://db.internal/",
      "http://printer.local/",
    ]) {
      const r = normalizeJobUrl(raw);
      expect(r.ok, raw).toBe(false);
      expect(!r.ok && r.error, raw).toMatch(/private network/);
    }
  });
});

describe("isPublicIp", () => {
  it("accepts public addresses and refuses private and reserved ones", () => {
    expect(isPublicIp("8.8.8.8")).toBe(true);
    expect(isPublicIp("104.18.32.7")).toBe(true);
    expect(isPublicIp("2606:4700::1111")).toBe(true);
    expect(isPublicIp("10.1.2.3")).toBe(false);
    expect(isPublicIp("::ffff:10.1.2.3")).toBe(false);
    expect(isPublicIp("2002:7f00:1::")).toBe(false);
    expect(isPublicIp("224.0.0.1")).toBe(false);
    expect(isPublicIp("not-an-ip")).toBe(false);
  });
});

describe("checkJobUrl", () => {
  beforeEach(() => {
    vi.mocked(lookup).mockReset();
  });

  it("accepts a host that resolves only to public addresses", async () => {
    vi.mocked(lookup).mockResolvedValue([{ address: "104.18.32.7", family: 4 }] as never);
    expect(await checkJobUrl("https://jobs.example.com/1?utm_source=x")).toMatchObject({
      ok: true,
      url: "https://jobs.example.com/1",
    });
  });

  it("refuses a public-looking name that resolves inside the network", async () => {
    vi.mocked(lookup).mockResolvedValue([
      { address: "104.18.32.7", family: 4 },
      { address: "10.0.0.7", family: 4 },
    ] as never);
    const r = await checkJobUrl("https://tools.example.com/1");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/private network/);
  });

  it("says so when the site doesn't exist", async () => {
    vi.mocked(lookup).mockRejectedValue(
      Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }),
    );
    const r = await checkJobUrl("https://no-such-site.example.com/1");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/couldn't find/);
  });
});
