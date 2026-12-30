import { describe, expect, it } from "vitest";

import { foldText } from "../src/lib/geo/fold.js";
import {
  OPEN_ENDED_JD_PATTERN,
  OPEN_ENDED_JD_WORLD_PATTERN,
  OPEN_ENDED_TITLE_PATTERN,
  OPEN_ENDED_TITLE_WORLD_PATTERN,
  REPOST_RUN_GAP_DAYS,
  SQL_FOLD_FROM,
  SQL_FOLD_TO,
  assessTrust,
  ageInDays,
  groupKeyFor,
  isAgeReason,
  isTrustLevel,
  listingAgeLabel,
  normaliseGroupPart,
  planTrustUpdates,
  type TrustRow,
} from "../src/lib/trust.js";

describe("normaliseGroupPart", () => {
  it.each([
    ["Senior Software Engineer (R-12345)", "senior software engineer"],
    ["Senior Software Engineer - R12345", "senior software engineer"],
    ["Backend Engineer, Payments [REQ-1234]", "backend engineer payments"],
    ["Data Engineer (Req #4567)", "data engineer"],
    ["Data Engineer (Req. 4567)", "data engineer"],
    ["Staff Engineer JR123456", "staff engineer"],
    ["Staff Engineer (JR-123456)", "staff engineer"],
    ["Site Reliability Engineer – Job ID: 98765", "site reliability engineer"],
    ["Requisition 123456 - Product Manager", "product manager"],
    ["Product Designer #10234", "product designer"],
    ["ML Engineer 2024567", "ml engineer"],
    ["  Account Executive,   AI Sales ", "account executive ai sales"],
    [
      "High School Internship, Software Engineering (Summer 2027)",
      "high school internship software engineering summer 2027",
    ],
    ["Software Engineer III", "software engineer iii"],
    ["Jr. Developer", "jr developer"],
    ["R&D Engineer", "r d engineer"],
    ["C++ Developer", "cplusplus developer"],
    ["C# Developer", "csharp developer"],
    ["ASP.NET Developer", "asp dotnet developer"],
    ["Ingeniero/a de Software — München", "ingeniero a de software münchen"],
    ["सॉफ्टवेयर इंजीनियर", "सॉफ्टवेयर इंजीनियर"],
    ["R-12345", ""],
    ["San Francisco, CA", "san francisco ca"],
    ["US-NYC", "us nyc"],
    ["Austin, TX 78701", "austin tx"],
  ])("normaliseGroupPart(%j) is %j", (input, expected) => {
    expect(normaliseGroupPart(input)).toBe(expected);
  });
});

describe("groupKeyFor", () => {
  it("gives a repost the same key as the original, whatever its requisition ID or spacing", () => {
    const original = { company: "Stripe", title: "Legal Entity Controller", location: "Bangalore" };
    expect(groupKeyFor(original)).toBe("Stripe|legal entity controller|bangalore");
    expect(
      groupKeyFor({
        ...original,
        title: "Legal Entity Controller (R-1001)",
        location: "Bangalore ",
      }),
    ).toBe(groupKeyFor(original));
  });

  it("keeps different roles and places apart", () => {
    const base = { company: "Acme", title: "C++ Developer", location: "Remote" };
    expect(groupKeyFor(base)).not.toBe(groupKeyFor({ ...base, title: "C# Developer" }));
    expect(groupKeyFor(base)).not.toBe(groupKeyFor({ ...base, location: "Berlin" }));
    expect(groupKeyFor(base)).not.toBe(groupKeyFor({ ...base, company: "Globex" }));
  });

  it("keeps a job's key when its board starts saying it is hybrid or on site", () => {
    const key = (location: string) => groupKeyFor({ company: "Acme", title: "Cook", location });
    expect(key("Berlin (Hybrid)")).toBe(key("Berlin"));
    expect(key("Berlin (On-site); Munich (On-site)")).toBe(key("Berlin; Munich"));
    expect(key("Berlin (Remote)")).not.toBe(key("Berlin"));
  });

  it("gives no key when the title is only a requisition ID", () => {
    expect(groupKeyFor({ company: "Acme", title: "R-12345", location: "Remote" })).toBe("");
  });

  it("gives no key, and does not throw, when the title is missing", () => {
    expect(groupKeyFor({ company: "Acme", title: undefined as never, location: "Remote" })).toBe(
      "",
    );
  });
});

const S = { ageDays: 0, reposts: 0, openEnded: false, companyStaleShare: 0 };

describe("assessTrust", () => {
  // Boundaries — every threshold on both sides
  it.each([
    [{ ...S }, "high"],
    [{ ...S, ageDays: 60 }, "high"],
    [{ ...S, ageDays: 61 }, "medium"],
    [{ ...S, reposts: 1 }, "medium"],
    [{ ...S, reposts: 2 }, "medium"],
    [{ ...S, reposts: 3 }, "low"],
    [{ ...S, openEnded: true }, "medium"],
    [{ ...S, companyStaleShare: 1 }, "high"], // company staleness alone never lowers the level
    [{ ...S, ageDays: 121 }, "medium"], // old alone is not low
    [{ ...S, ageDays: 120, reposts: 1 }, "medium"],
    [{ ...S, ageDays: 121, reposts: 1 }, "low"],
    [{ ...S, ageDays: 120, openEnded: true }, "medium"],
    [{ ...S, ageDays: 121, openEnded: true }, "low"],
  ])("assessTrust(%o).level is %s", (signals, level) => {
    expect(assessTrust(signals).level).toBe(level);
  });

  it("explains a low-trust listing in plain words, oldest signal first", () => {
    expect(assessTrust({ ...S, ageDays: 150, reposts: 3 })).toEqual({
      level: "low",
      reasons: ["Listed for 5 months", "Posted again 3 times"],
    });
    expect(
      assessTrust({ ...S, ageDays: 800, reposts: 1, openEnded: true, companyStaleShare: 0.8 })
        .reasons,
    ).toEqual([
      "Listed for 2 years",
      "Posted again once",
      "Asks for applicants for future openings",
      "Most of this company's listings are over 3 months old",
    ]);
  });
  it.each([
    [61, "Listed for 2 months"],
    [121, "Listed for 4 months"],
    [364, "Listed for 12 months"],
    [365, "Listed for over a year"],
    [729, "Listed for over a year"],
    [730, "Listed for 2 years"],
  ])("ageDays %i reads %j", (ageDays, reason) => {
    expect(assessTrust({ ...S, ageDays }).reasons).toEqual([reason]);
    expect(isAgeReason(reason)).toBe(true);
  });
  it("gives no reasons for a high-trust listing, even at a stale company", () => {
    expect(assessTrust(S).reasons).toEqual([]);
    expect(assessTrust({ ...S, companyStaleShare: 1 })).toEqual({ level: "high", reasons: [] });
  });
  it("adds the company reason only to a listing that is already medium or low", () => {
    expect(assessTrust({ ...S, ageDays: 61, companyStaleShare: 1 })).toEqual({
      level: "medium",
      reasons: ["Listed for 2 months", "Most of this company's listings are over 3 months old"],
    });
    expect(assessTrust({ ...S, ageDays: 61, companyStaleShare: 0.5 }).reasons).toEqual([
      "Listed for 2 months",
    ]);
    expect(assessTrust({ ...S, ageDays: 61, companyStaleShare: 0.5001 }).reasons).toEqual([
      "Listed for 2 months",
      "Most of this company's listings are over 3 months old",
    ]);
    expect(assessTrust({ ...S, reposts: 3, companyStaleShare: 0.9 }).reasons).toEqual([
      "Posted again 3 times",
      "Most of this company's listings are over 3 months old",
    ]);
  });
  it("never calls a listing fake", () => {
    for (const ageDays of [0, 61, 121, 800])
      for (const reposts of [0, 1, 5])
        for (const openEnded of [false, true])
          for (const companyStaleShare of [0, 1])
            for (const r of assessTrust({ ageDays, reposts, openEnded, companyStaleShare }).reasons)
              expect(r).not.toMatch(/fake|scam/i);
  });
});

describe("open-ended wording", () => {
  const title = new RegExp(OPEN_ENDED_TITLE_PATTERN, "i");
  const jd = new RegExp(OPEN_ENDED_JD_PATTERN, "i");

  it("spots a title that asks for applicants for future openings, but not near misses", () => {
    expect(OPEN_ENDED_TITLE_PATTERN).toBe(
      "talent\\s+pool|talent\\s+community|future\\s+opportunit(y|ies)|general\\s+(application|interest)|evergreen\\s+(role|position|requisition|req|posting|opening)|\\(evergreen\\)|pipeline\\s+role",
    );
    for (const t of [
      "Join our Talent Pool",
      "Talent Community (General Application)",
      "Enterprise Account Executive - U.S. (Evergreen Role)",
      "Future Opportunities: Partner Sales",
      "General Interest – Future Opportunities",
      "Software Engineer (Evergreen)",
    ])
      expect(title.test(t), t).toBe(true);
    for (const t of ["Pipeline Engineer", "Store Manager - Evergreen Park"])
      expect(title.test(t), t).toBe(false);
  });

  it("spots a description that says the posting itself is open-ended, not boilerplate", () => {
    expect(OPEN_ENDED_JD_PATTERN).toBe(
      "evergreen\\s+(role|position|requisition|req|posting|opening)|(not|rather\\s+than)\\s+(for\\s+)?(an?\\s+)?(immediate|current|specific)\\s+(hire|opening|vacancy|role|position)",
    );
    for (const t of [
      "This is an evergreen requisition.",
      "an Evergreen\n  Position",
      "This posting is for future openings rather than an immediate hire.",
      "This role is not for immediate hire.",
    ])
      expect(jd.test(t), t).toBe(true);
    for (const t of [
      "Get future opportunities sent straight to your email.",
      "committed to working with the broadest talent pool possible",
      "operated in a commission-driven, self-generated pipeline role before",
      "general application security",
      "Evergreen Health is hiring a data engineer.",
    ])
      expect(jd.test(t), t).toBe(false);
  });
});

describe("open-ended wording in other languages", () => {
  const title = new RegExp(OPEN_ENDED_TITLE_WORLD_PATTERN, "i");
  const jd = new RegExp(OPEN_ENDED_JD_WORLD_PATTERN, "i");

  /** What Postgres `translate(text, SQL_FOLD_FROM, SQL_FOLD_TO)` does. */
  const sqlFold = (text: string): string => {
    const from = Array.from(SQL_FOLD_FROM);
    const to = Array.from(SQL_FOLD_TO);
    return Array.from(text, (char) => {
      const at = from.indexOf(char);
      return at === -1 ? char : to[at];
    }).join("");
  };

  it("folds accents the way foldText does", () => {
    const from = Array.from(SQL_FOLD_FROM);
    const to = Array.from(SQL_FOLD_TO);
    expect(to).toHaveLength(from.length);
    expect(new Set(from).size).toBe(from.length);
    from.forEach((letter, i) => {
      expect(foldText(letter), letter).toBe(to[i]);
    });
  });

  it("spots talent-pool titles in other languages, but not near misses", () => {
    for (const t of [
      "Initiativbewerbung (m/w/d)",
      "Candidature spontanée",
      "CANDIDATURES SPONTANÉES",
      "Candidatura espontánea",
      "Banco de Talentos – Tecnologia",
      "Cadastro Reserva - Analista",
      "Vivier de talents : Développeur",
      "Candidatura spontanea",
      "Open sollicitatie",
      "Spontanansökan",
      "Talentpool Vertrieb",
    ])
      expect(title.test(sqlFold(t)), t).toBe(true);
    for (const t of [
      "Développeur Backend H/F",
      "Ingeniero de Datos",
      "Banco de Dados Engineer",
      "Talentmanager (m/w/d)",
    ])
      expect(title.test(sqlFold(t)), t).toBe(false);
  });

  it("spots a description that says the posting is open-ended", () => {
    for (const t of [
      "Esta vaga é para cadastro reserva.",
      "Cette offre vise à constituer un vivier de candidats.",
    ])
      expect(jd.test(sqlFold(t)), t).toBe(true);
    expect(
      jd.test(sqlFold("Cadastre-se em nosso banco de talentos para futuras oportunidades.")),
    ).toBe(false);
  });

  it("does not take a job's own duties or a reserve list for an open-ended posting", () => {
    for (const t of [
      // A recruiter's duties.
      "Vos missions : sourcer des profils, constituer un vivier de candidats qualifiés et piloter les entretiens.",
      // A salesperson's duties.
      "Vous développez votre portefeuille et savez constituer un vivier de prospects dans votre secteur.",
      // Real openings, plus a reserve list.
      "Vagas: 2 + cadastro reserva. Contratação imediata.",
      // Boilerplate about candidates who were not hired.
      "Os candidatos não aprovados farão parte do nosso cadastro reserva para oportunidades futuras.",
    ]) {
      expect(jd.test(t), t).toBe(false);
      expect(jd.test(sqlFold(t)), t).toBe(false);
    }
  });
});

describe("listingAgeLabel", () => {
  const NOW = new Date("2026-12-22T12:00:00Z");
  const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
  it("labels a listing's age", () => {
    expect(listingAgeLabel(ago(3), ago(1), NOW)).toBe("Posted 3 days ago");
    expect(listingAgeLabel(ago(0.5), null, NOW)).toBe("Posted today");
    expect(listingAgeLabel(ago(1.5), null, NOW)).toBe("Posted yesterday");
    expect(listingAgeLabel(new Date("2026-11-06T15:32:55Z"), null, NOW)).toBe("Posted 6 Nov 2026");
    expect(listingAgeLabel(null, ago(1), NOW)).toBe("First seen yesterday");
    expect(listingAgeLabel(null, null, NOW)).toBeNull();
  });
  it("counts days in the user's time zone", () => {
    const posted = new Date("2026-12-21T20:00:00Z");
    expect(listingAgeLabel(posted, null, NOW, "Asia/Kolkata")).toBe("Posted today");
    expect(listingAgeLabel(posted, null, NOW, "America/Los_Angeles")).toBe("Posted yesterday");
    expect(listingAgeLabel(posted, null, NOW)).toBe("Posted yesterday");

    const late = new Date("2026-12-21T18:00:00Z");
    const soon = new Date("2026-12-21T18:40:00Z");
    expect(listingAgeLabel(late, null, soon, "Asia/Kolkata")).toBe("Posted yesterday");
    expect(listingAgeLabel(late, null, soon)).toBe("Posted today");

    // Spring forward: 23 hours apart, but across midnight.
    expect(
      listingAgeLabel(
        new Date("2026-03-08T04:30:00Z"),
        null,
        new Date("2026-03-09T03:30:00Z"),
        "America/New_York",
      ),
    ).toBe("Posted yesterday");

    const old = new Date("2026-11-06T20:00:00Z");
    expect(listingAgeLabel(old, null, NOW, "Asia/Tokyo")).toBe("Posted 7 Nov 2026");
    expect(listingAgeLabel(old, null, NOW, "Mars/Base")).toBe("Posted 6 Nov 2026");
  });
  it("counts the 25-hour fall-back day as one day", () => {
    // 24 hours apart, but the same calendar day in New York (clocks went back on 1 Nov).
    const posted = new Date("2026-11-01T04:30:00Z");
    const now = new Date("2026-11-02T04:30:00Z");
    expect(listingAgeLabel(posted, null, now, "America/New_York")).toBe("Posted today");
    expect(listingAgeLabel(posted, null, now)).toBe("Posted yesterday");
  });
  it("treats an invalid date like a missing one", () => {
    const bad = new Date("garbage");
    expect(listingAgeLabel(bad, null, NOW)).toBeNull();
    expect(listingAgeLabel(null, bad, NOW)).toBeNull();
    expect(listingAgeLabel(bad, bad, NOW)).toBeNull();
    expect(listingAgeLabel(bad, ago(1), NOW)).toBe("First seen yesterday");
    expect(listingAgeLabel(ago(3), bad, NOW)).toBe("Posted 3 days ago");
    expect(listingAgeLabel(ago(3), ago(1), bad)).toBeNull();
    expect(listingAgeLabel(bad, null, NOW, "Asia/Kolkata")).toBeNull();
  });
  it("uses the first-seen date when the board's date is more than a day later", () => {
    // A first-publish date can't be after we first saw the listing: the board re-stamped it.
    expect(listingAgeLabel(ago(9), ago(10), NOW)).toBe("Posted 9 days ago");
    expect(listingAgeLabel(ago(8), ago(10), NOW)).toBe("First seen 10 days ago");
    expect(listingAgeLabel(ago(2), ago(20), NOW)).toBe("First seen 20 days ago");
  });
  it("treats a publish date in the future as today", () => {
    expect(ageInDays(new Date(NOW.getTime() + 2 * 3_600_000), NOW)).toBe(0);
    expect(listingAgeLabel(new Date(NOW.getTime() + 2 * 3_600_000), null, NOW)).toBe(
      "Posted today",
    );
  });
});

describe("REPOST_RUN_GAP_DAYS", () => {
  it("starts a fresh run 30 days after every earlier listing was last seen", () => {
    expect(REPOST_RUN_GAP_DAYS).toBe(30);
  });
});

describe("isTrustLevel", () => {
  it("recognises only the three trust levels", () => {
    expect(["high", "medium", "low"].every(isTrustLevel)).toBe(true);
    expect(isTrustLevel("unknown")).toBe(false);
    expect(isTrustLevel(null)).toBe(false);
  });
});

describe("planTrustUpdates", () => {
  const NOW = new Date("2026-12-22T12:00:00Z");
  const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
  const row = (o: Partial<TrustRow>): TrustRow => ({
    id: "p1",
    company: "Stripe",
    listedSince: ago(3),
    reposts: 0,
    openEnded: false,
    trustLevel: null,
    trustReasons: null,
    ...o,
  });
  const STALE_CO = "Most of this company's listings are over 3 months old";

  it("rates every posting that has no level yet", () => {
    expect(planTrustUpdates([row({})], new Map(), NOW)).toEqual([
      { id: "p1", level: "high", reasons: [] },
    ]);
  });

  it("uses the group's first listing date and its repost count", () => {
    expect(planTrustUpdates([row({ listedSince: ago(150), reposts: 3 })], new Map(), NOW)).toEqual([
      { id: "p1", level: "low", reasons: ["Listed for 5 months", "Posted again 3 times"] },
    ]);
  });

  it("skips rows whose level and reasons haven't changed, and rewrites ones whose reasons have", () => {
    const company = new Map([["Stripe", 0.75]]);
    const same = row({
      listedSince: ago(90),
      trustLevel: "medium",
      trustReasons: ["Listed for 3 months", STALE_CO],
    });
    const older = row({
      id: "p2",
      listedSince: ago(150),
      trustLevel: "medium",
      trustReasons: ["Listed for 4 months", STALE_CO],
    });
    expect(planTrustUpdates([same, older], company, NOW).map((u) => u.id)).toEqual(["p2"]);
  });

  it("treats a company missing from the staleness numbers as not stale", () => {
    expect(
      planTrustUpdates(
        [row({ company: "Unknown", listedSince: ago(61) })],
        new Map([["Stripe", 1]]),
        NOW,
      )[0]?.reasons,
    ).toEqual(["Listed for 2 months"]);
  });
});
