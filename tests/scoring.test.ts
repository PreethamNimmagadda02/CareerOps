import { describe, expect, it } from "vitest";

import { parseEvaluation } from "../src/lib/evaluation.js";
import {
  FACTOR_WEIGHTS,
  ratingsIn,
  readScoreInputs,
  reportWithScore,
  scoredInsights,
  scoreJob,
  type ScoreInputs,
  type Standing,
} from "../src/lib/scoring.js";

const usd = (low: number, high = low) => ({ low, high, currency: "USD" });
const posted = (low: number, high = low) => ({ ...usd(low, high), posted: true });

/** Rated 4 throughout, with nothing counted. */
const INPUTS: ScoreInputs = {
  skills: { score: 4 },
  level: { score: 4 },
  role: { score: 4 },
  location: { score: 5 },
  yearsAsked: null,
  pay: null,
  why: "Your API work fits; you haven't led a team.",
};
const STANDING: Standing = {
  years: 6,
  pay: usd(100_000, 130_000),
  country: "US",
  inListedPlace: true,
  blockedBecause: null,
};
const score = (inputs: Partial<ScoreInputs> = {}, standing: Partial<Standing> = {}) =>
  scoreJob({ ...INPUTS, ...inputs }, { ...STANDING, ...standing });
const factor = (result: ReturnType<typeof score>, key: string) =>
  result.dimensions.find((dimension) => dimension.key === key);

describe("the weights", () => {
  it("add up to 100%, and put doing the job first", () => {
    expect(FACTOR_WEIGHTS.reduce((sum, { pct }) => sum + pct, 0)).toBe(100);
    const order = FACTOR_WEIGHTS.map(({ pct }) => pct);
    expect(order).toEqual([...order].sort((a, b) => b - a));
    expect(FACTOR_WEIGHTS[0]?.label).toBe("Skills match");
  });

  it("weigh each factor as they say", () => {
    // 45% of 5, 25% of 4, 20% of 3 and 10% of the posted pay's 5.
    const result = score({
      skills: { score: 5 },
      level: { score: 4 },
      role: { score: 3 },
      pay: posted(120_000, 140_000),
    });
    expect(result.scoreNumeric).toBe(4.4);
    expect(result.dimensions.map((d) => d.weight)).toEqual([0.45, 0.25, 0.2, 0.1]);
  });

  it("are shared out again among the factors something is known about", () => {
    const result = score({ skills: { score: 5 }, level: { score: 3 }, role: { score: 3 } });
    expect(result.dimensions.map((d) => d.weight)).toEqual([0.5, 0.278, 0.222]);
    expect(result.scoreNumeric).toBe(4);
  });

  it("give no score without a rating of the skills or the level", () => {
    for (const missing of [{ skills: null }, { level: null }]) {
      expect(score(missing)).toMatchObject({ score: null, recommendation: null, dimensions: [] });
    }
    expect(score({ role: null }).score).toBe("4.0");
  });
});

describe("the years", () => {
  it.each([
    [6, 4],
    // Half a year short is no different.
    [6.5, 4],
    // The model's 4 with the count's 4, 3, 2 and 1.
    [7, 4],
    [8, 3.5],
    [9, 3],
    [12, 2.5],
  ])("asked %s of someone with 6 makes the level %s", (yearsAsked, level) => {
    expect(factor(score({ yearsAsked }), "level")?.score).toBe(level);
  });

  it("never raise the model's rating", () => {
    expect(factor(score({ level: { score: 2 }, yearsAsked: 7 }), "level")?.score).toBe(2);
    expect(factor(score({ level: { score: 2 }, yearsAsked: 1 }), "level")?.score).toBe(2);
  });

  it("say how far short the user is, before the model's reason", () => {
    const level = { score: 4, reason: "You led one project." };
    expect(factor(score({ level, yearsAsked: 9 }), "level")?.reason).toBe(
      "Asks for 9+ years; you have about 6. You led one project.",
    );
    expect(factor(score({ yearsAsked: 3 }, { years: 0.4 }), "level")?.reason).toBe(
      "Asks for 3+ years; you have less than one.",
    );
  });

  it("count for nothing when the résumé has no dates", () => {
    expect(factor(score({ yearsAsked: 12 }, { years: null }), "level")?.score).toBe(4);
  });
});

describe("the pay", () => {
  it.each([
    [posted(120_000, 140_000), 5],
    [posted(90_000, 110_000), 4],
    [posted(80_000, 92_000), 3],
    [posted(70_000, 80_000), 2],
    [posted(40_000, 60_000), 1],
  ])("posted as %j rates %s", (pay, rating) => {
    expect(factor(score({ pay }), "pay")?.score).toBe(rating);
  });

  it("guessed by the model counts only when it is too low, and never sinks the job", () => {
    expect(factor(score({ pay: { ...usd(150_000), posted: false } }), "pay")).toBeUndefined();
    const low = factor(score({ pay: { ...usd(40_000), posted: false } }), "pay");
    expect(low?.score).toBe(2);
    expect(low?.reason).toMatch(/^Estimated at .*40,000.*; you want .*100,000/);
  });

  it("isn't judged without a target, or in another currency", () => {
    const pay = posted(40_000);
    expect(factor(score({ pay }, { pay: null }), "pay")).toBeUndefined();
    const euros = { low: 9e4, high: 9e4, currency: "EUR" };
    expect(factor(score({ pay }, { pay: euros }), "pay")).toBeUndefined();
  });
});

describe("the limits", () => {
  const five = { skills: { score: 5 }, level: { score: 5 }, role: { score: 5 } };

  it("keep a job that won't take the user at 2.0, and say why", () => {
    const because = "The posting says it won't sponsor a visa";
    expect(score(five, { blockedBecause: because })).toMatchObject({
      score: "2.0",
      recommendation: "SKIP",
      recommendationNote: because,
      limit: because,
    });
    // Skip it for that reason, though its own score is lower still.
    const poor = { skills: { score: 1 }, level: { score: 1 }, role: { score: 1 } };
    expect(score(poor, { blockedBecause: because })).toMatchObject({
      score: "1.0",
      recommendation: "SKIP",
      limit: because,
    });
  });

  it("keep another kind of work, and a level far away, out of the jobs to look at", () => {
    expect(score({ ...five, role: { score: 1, reason: "This is sales." } })).toMatchObject({
      score: "2.9",
      recommendation: "SKIP",
      limit: "This is sales.",
    });
    expect(score({ ...five, level: { score: 1 } }).score).toBe("2.9");
    expect(score({ ...five, level: { score: 1.5 } }).limit).toBeNull();
  });

  it("keep a job that asks for far more years than the user has out of the jobs to look at", () => {
    const rated = { ...five, level: { score: 2 }, yearsAsked: 5 };
    expect(score(rated, { years: 0.4 })).toMatchObject({
      score: "2.9",
      recommendation: "SKIP",
      limit: "Asks for 5+ years; you have less than one.",
    });
    // Three years short, or with half the years or more, it is still worth a look.
    expect(score({ ...rated, yearsAsked: 3 }, { years: 0.4 }).limit).toBeNull();
    expect(score({ ...rated, yearsAsked: 12 }, { years: 8 }).limit).toBeNull();
    expect(score(rated, { years: null }).limit).toBeNull();
  });

  it("count the place only when the user didn't list it", () => {
    const wrong = { ...five, location: { score: 2, reason: "It is in Osaka." } };
    expect(score(wrong)).toMatchObject({ score: "5.0", limit: null });
    expect(score(wrong, { inListedPlace: false })).toMatchObject({
      score: "2.9",
      limit: "It is in Osaka.",
    });
    const unclear = { ...five, location: { score: 3 } };
    expect(score(unclear, { inListedPlace: false })).toMatchObject({
      score: "4.1",
      recommendation: "APPLY_WITH_TWEAKS",
    });
  });

  it("say nothing when the score is below them anyway", () => {
    const low = { skills: { score: 2 }, level: { score: 3 }, role: { score: 1 } };
    expect(score(low).limit).toBeNull();
    expect(score(low).recommendationNote).toBe(INPUTS.why);
  });
});

describe("the verdict", () => {
  it.each([
    [4.2, "APPLY_NOW"],
    [4.1, "APPLY_WITH_TWEAKS"],
    [3.6, "APPLY_WITH_TWEAKS"],
    [3.5, "MONITOR"],
    [3, "MONITOR"],
    [2.9, "SKIP"],
  ])("%s is %s", (rating, verdict) => {
    const all = { score: rating };
    const result = score({ skills: all, level: all, role: all });
    expect(result.scoreNumeric).toBe(rating);
    expect(result.recommendation).toBe(verdict);
  });
});

const ANSWER = `## D) COMPENSATION
About $90k.
PAY: USD 85,000-95,000 a year

## SCORE BREAKDOWN
- Skills Match: 4/5 — You built the same APIs.
- **Level Match:** 3.5/5 — You are one step below.
- Role Fit: 5/5 — It is the job you want.
- Location: 5/5 — You can do it from home.
**WHY:** Your API work fits; you haven't led a team.
`;

describe("readScoreInputs", () => {
  it("reads the ratings, the pay and the reason", () => {
    const inputs = readScoreInputs(ANSWER, { yearsAsked: 5, posted: null });
    expect(inputs).toEqual({
      skills: { score: 4, reason: "You built the same APIs." },
      level: { score: 3.5, reason: "You are one step below." },
      role: { score: 5, reason: "It is the job you want." },
      location: { score: 5, reason: "You can do it from home." },
      yearsAsked: 5,
      pay: { ...usd(85_000, 95_000), posted: false },
      why: "Your API work fits; you haven't led a team.",
    });
  });

  it("believes the posting's own pay before the model's", () => {
    const read = readScoreInputs(ANSWER, { yearsAsked: null, posted: usd(120_000) });
    expect(read.pay).toEqual(posted(120_000));
  });

  it.each(["PAY: NONE", "PAY: USD 500-600 a day", ""])("reads no pay from %j", (line) => {
    const answer = ANSWER.replace("PAY: USD 85,000-95,000 a year", line);
    expect(readScoreInputs(answer, { yearsAsked: null, posted: null }).pay).toBeNull();
  });

  it("reads the ratings under the names older reports used", () => {
    const old = `## SCORE BREAKDOWN
- Technical Fit: 4/5 — solid
- Level Match: 3/5 — a stretch
- Location/Remote: 5/5 — remote
- Growth Potential: 4/5 — good
- Domain Fit: 2/5 — new field
`;
    expect(ratingsIn(parseEvaluation(old).dimensions)).toEqual({
      skills: { score: 4, reason: "solid" },
      level: { score: 3, reason: "a stretch" },
      role: { score: 2, reason: "new field" },
      location: { score: 5, reason: "remote" },
    });
  });
});

describe("the stored report", () => {
  const inputs = readScoreInputs(ANSWER, { yearsAsked: 8, posted: null });

  it("shows the score worked out here, and reads back as the same one", () => {
    const result = score(inputs);
    const report = reportWithScore(ANSWER, inputs, result);
    expect(report).toContain("## D) COMPENSATION");
    expect(report.match(/SCORE BREAKDOWN/g)).toHaveLength(1);
    expect(report).toContain(`**OVERALL_SCORE: ${result.score}/5**`);
    expect(report).toContain("- Skills match: 4/5 — You built the same APIs. (");
    expect(report).toContain("(can only limit the score)");

    const read = parseEvaluation(report);
    expect(read.score).toBe(result.score);
    expect(read.recommendation).toBe(result.recommendation);
    for (const key of ["technical", "level", "domain"]) {
      const shown = read.dimensions.find((dimension) => dimension.key === key)?.score;
      expect(shown).toBeCloseTo(factor(result, key)!.score, 2);
    }
  });

  it("replaces a verdict the model wrote anyway, and says what kept the score down", () => {
    const said = `${ANSWER}\n## RECOMMENDATION\nVERDICT: APPLY NOW — go for it\n`;
    const report = reportWithScore(said, inputs, score(inputs, { blockedBecause: "No visa." }));
    expect(report).not.toContain("go for it");
    expect(report).toContain("Kept down because: No visa.");
    expect(report).toContain("VERDICT: SKIP — No visa.");
  });

  it("leaves an answer that couldn't be scored as it is", () => {
    const unread = readScoreInputs("I can't help.", { yearsAsked: null, posted: null });
    expect(reportWithScore("I can't help.", unread, score(unread))).toBe("I can't help.");
  });

  it("writes the pay from the amounts it read, as the user's country does", () => {
    const comp = (pay: ScoreInputs["pay"], country = "US") =>
      scoredInsights(
        { ...parseEvaluation(ANSWER), comp: "the report's line" },
        { ...inputs, pay },
        score(inputs),
        country,
      ).comp;
    expect(comp(posted(90_000, 120_000))).toBe("Posted at $90,000–$120,000 a year");
    expect(comp({ low: 3_000_000, high: 4_000_000, currency: "INR", posted: false }, "IN")).toBe(
      "Estimated at ₹30,00,000–₹40,00,000 a year",
    );
    expect(comp(null)).toBe("the report's line");
  });

  it("stores the score with what it was worked out from", () => {
    const result = score(inputs);
    expect(scoredInsights(parseEvaluation(ANSWER), inputs, result, "US")).toMatchObject({
      score: result.score,
      recommendation: result.recommendation,
      limit: null,
      inputs,
    });
  });
});
