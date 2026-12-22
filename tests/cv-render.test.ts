import { describe, expect, it } from "vitest";

import { COMPETENCY_COUNT, paperFormat, renderCvHtml } from "../src/lib/cv-render.js";
import type { CV } from "../src/lib/cv-store.js";
import type { Profile } from "../src/lib/profile-store.js";
import type { TailoredCv } from "../src/lib/tailor.js";
import { CV_FIXTURE, PROFILE_FIXTURE, VERIFIED } from "./fixtures/tailor.js";

const draft = VERIFIED;

const render = (
  overrides: Partial<TailoredCv> = {},
  cv: CV = CV_FIXTURE,
  p: Profile = PROFILE_FIXTURE,
) => renderCvHtml({ ...draft, ...overrides }, cv, p);

const withCandidate = (candidate: Partial<Profile["candidate"]>): Profile => ({
  ...PROFILE_FIXTURE,
  candidate: { ...PROFILE_FIXTURE.candidate, ...candidate },
});

const divsBalance = (html: string) =>
  expect(html.match(/<div\b/g)!.length).toBe(html.match(/<\/div>/g)!.length);

/** Every field a CV can hold, each carrying markup that must never reach the page as markup. */
const HOSTILE = "<img src=x onerror=\"alert(1)\"> & 'q'";
const HOSTILE_ESCAPED = "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;q&#39;";
const FULL_CV: CV = {
  ...CV_FIXTURE,
  projects: [
    {
      name: `Ledger ${HOSTILE}`,
      description: `Double-entry ${HOSTILE}`,
      url: "https://example.com/ledger",
      highlights: [`Used by 3 teams ${HOSTILE}`],
    },
    { name: "Dead link", description: "", url: "javascript:alert(1)", highlights: [] },
  ],
  education: [
    {
      institution: `State U ${HOSTILE}`,
      degree: "BSc",
      field: `Computer Science ${HOSTILE}`,
      period: "2014 – 2018",
      details: `Honours ${HOSTILE}`,
    },
  ],
  certifications: [{ name: `AWS SAA ${HOSTILE}`, issuer: `Amazon ${HOSTILE}`, year: "2022" }],
};

describe("renderCvHtml", () => {
  it("fills the header from the profile", () => {
    const html = renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE);
    expect(html).toContain("<h1>Jane Doe</h1>");
    expect(html).toContain('href="https://www.linkedin.com/in/janedoe/"');
    expect(html).toContain(">linkedin.com/in/janedoe<");
  });

  it("leaves out empty contact items without stray separators", () => {
    const row = renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE).match(
      /<div class="contact-row">[\s\S]*?<\/div>/,
    )![0];
    expect(row.match(/class="separator"/g)).toHaveLength(2); // email | linkedin | location
  });

  it("puts no separator in a row with a single item", () => {
    const only = withCandidate({ linkedin: "", location: "", portfolio_url: "" });
    const row = renderCvHtml(draft, CV_FIXTURE, only).match(
      /<div class="contact-row">[\s\S]*?<\/div>/,
    )![0];
    expect(row).not.toContain("separator");
    expect(row).toContain("jane@example.com");
  });

  it("takes company, role and dates from the CV, never the draft", () => {
    const tampered = {
      ...draft,
      experience: [{ ...draft.experience[0], company: "Google" }, draft.experience[1]],
    } as unknown as TailoredCv;
    const html = renderCvHtml(tampered, CV_FIXTURE, PROFILE_FIXTURE);
    expect(html).toContain("Initech");
    expect(html).toContain("Senior Software Engineer");
    expect(html).toContain("2021 – Present");
    expect(html).not.toContain("Google");
  });

  it("puts each job's highlights under that job, in the draft's order", () => {
    const html = renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE);
    const jobs = html.match(/<div class="job">[\s\S]*?<\/ul><\/div>/g)!;
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toContain("Initech");
    expect(jobs[0].indexOf("Cut payment failures")).toBeLessThan(
      jobs[0].indexOf("Ran a team of 4"),
    );
    expect(jobs[0]).not.toContain("Migrated 12 services");
    expect(jobs[1]).toContain("Globex");
    expect(jobs[1]).toContain("Migrated 12 services");
    expect(jobs[0]).toContain('<span class="job-location"> · Austin, TX</span>');
  });

  it("leaves the location out of a job that has none", () => {
    const cv = {
      ...CV_FIXTURE,
      experience: [{ ...CV_FIXTURE.experience[0], location: " " }, CV_FIXTURE.experience[1]],
    };
    const html = renderCvHtml(draft, cv, PROFILE_FIXTURE);
    expect(html).not.toContain('<span class="job-location"> · </span>');
    expect(html.match(/class="job-location"/g)).toHaveLength(1);
  });

  it("skips a job whose source isn't in the CV", () => {
    const stray = { ...draft, experience: [...draft.experience, { source: 9, highlights: [] }] };
    const html = renderCvHtml(stray, CV_FIXTURE, PROFILE_FIXTURE);
    expect(html.match(/<div class="job">/g)).toHaveLength(2);
  });

  it("keeps a job's header but writes no list for an entry with no highlights", () => {
    const sparse = { ...draft, experience: [{ source: 0, highlights: [] }, draft.experience[1]] };
    const html = renderCvHtml(sparse, CV_FIXTURE, PROFILE_FIXTURE);

    const [, emptyJob, otherJob] = html.split('<div class="job">');
    expect(emptyJob).toContain('<span class="job-company">Initech</span>');
    expect(emptyJob).toContain('<span class="job-period">2021 – Present</span>');
    expect(emptyJob).toContain("Senior Software Engineer");
    expect(emptyJob).not.toContain("<ul");
    expect(emptyJob).not.toContain("<li>");
    expect(otherJob).toContain("Globex");

    const experience = html
      .split('<div class="section-title">Work Experience</div>')[1]
      .split(/<div class="section[" ]/)[0];
    expect(experience.match(/<ul/g)).toHaveLength(1); // one entry has highlights
    expect(html).not.toContain("<ul></ul>");
    divsBalance(html);
  });

  it("shows user text literally: escaped, and no $ patterns", () => {
    const summary = { ...draft.summary, text: "<script>x</script> grew to $1.2M ($& more)" };
    const html = renderCvHtml({ ...draft, summary }, CV_FIXTURE, PROFILE_FIXTURE);
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt; grew to $1.2M ($&amp; more)");
    expect(html).not.toContain("<script>");
  });

  it("does not expand a placeholder written inside user text", () => {
    const summary = { ...draft.summary, text: "Ask about {{NAME}} and {{SKILLS}}" };
    const html = renderCvHtml({ ...draft, summary }, CV_FIXTURE, PROFILE_FIXTURE);
    expect(html).toContain("Ask about {{NAME}} and {{SKILLS}}");
  });

  it("escapes every CV, profile and draft value, in text and in attributes", () => {
    const profile = withCandidate({
      full_name: `Jane ${HOSTILE}`,
      email: `jane${HOSTILE}@example.com`,
      location: `Austin ${HOSTILE}`,
      linkedin: 'https://example.com/in/"onmouseover="alert(1)',
    });
    const cv: CV = {
      ...FULL_CV,
      experience: [
        {
          ...FULL_CV.experience[0],
          company: `Initech ${HOSTILE}`,
          role: `Engineer ${HOSTILE}`,
          location: `Austin ${HOSTILE}`,
          period: `2021 ${HOSTILE}`,
        },
        FULL_CV.experience[1],
      ],
      skills: [{ category: `Tools ${HOSTILE}`, items: [`Hammer ${HOSTILE}`, "Python"] }],
    };
    const tailored: TailoredCv = {
      summary: { ...draft.summary, text: `Summary ${HOSTILE}` },
      experience: [
        {
          source: 0,
          highlights: [
            { text: `Did a thing ${HOSTILE}`, source: "experience[0].highlights[0]", flags: [] },
          ],
        },
        draft.experience[1],
      ],
      skills: [`Hammer ${HOSTILE}`, "Python"],
    };
    const html = renderCvHtml(tailored, cv, profile);

    expect(html).not.toContain("<img");
    expect(html).not.toContain('"onmouseover="');
    expect(html).toContain(`<h1>Jane ${HOSTILE_ESCAPED}</h1>`);
    expect(html).toContain(`<title>Jane ${HOSTILE_ESCAPED} — CV</title>`);
    for (const where of [
      `jane${HOSTILE_ESCAPED}@example.com`,
      `Austin ${HOSTILE_ESCAPED}`,
      `Summary ${HOSTILE_ESCAPED}`,
      `<li>Did a thing ${HOSTILE_ESCAPED}</li>`,
      `Initech ${HOSTILE_ESCAPED}`,
      `Engineer ${HOSTILE_ESCAPED}`,
      `2021 ${HOSTILE_ESCAPED}`,
      `<span class="competency-tag">Hammer ${HOSTILE_ESCAPED}</span>`,
      `Tools ${HOSTILE_ESCAPED}:`,
      `Ledger ${HOSTILE_ESCAPED}`,
      `Double-entry ${HOSTILE_ESCAPED}`,
      `Used by 3 teams ${HOSTILE_ESCAPED}`,
      `State U ${HOSTILE_ESCAPED}`,
      `Computer Science ${HOSTILE_ESCAPED}`,
      `Honours ${HOSTILE_ESCAPED}`,
      `AWS SAA ${HOSTILE_ESCAPED}`,
      `Amazon ${HOSTILE_ESCAPED}`,
    ]) {
      expect(html, where).toContain(where);
    }
    divsBalance(html);
  });

  it("leaves no placeholder behind", () => {
    expect(renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE)).not.toMatch(/\{\{[A-Z_]+\}\}/);
    expect(renderCvHtml(draft, FULL_CV, PROFILE_FIXTURE)).not.toMatch(/\{\{[A-Z_]+\}\}/);
  });

  it("omits sections the CV doesn't have and keeps the markup balanced", () => {
    const html = renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE); // fixture has no projects, education or certifications
    expect(html).not.toContain(">Projects<");
    expect(html).not.toContain(">Education<");
    expect(html).not.toContain(">Certifications<");
    expect(html.match(/<div\b/g)!.length).toBe(html.match(/<\/div>/g)!.length);
  });

  it("removes the whole section block, not only its title (P5-D11)", () => {
    const html = renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE);
    // summary, competencies, experience and skills: no empty wrapper left behind
    expect(html.match(/<div class="section[" ]/g)).toHaveLength(4);
    expect(html.match(/<div class="section-title">/g)).toHaveLength(4);
    expect(html).not.toMatch(/<div class="section avoid-break">\s*<\/div>/);
  });

  it("keeps all seven sections when the CV has them", () => {
    const html = renderCvHtml(draft, FULL_CV, PROFILE_FIXTURE);
    expect(html.match(/<div class="section[" ]/g)).toHaveLength(7);
    for (const title of [
      "Professional Summary",
      "Core Competencies",
      "Work Experience",
      "Projects",
      "Education",
      "Certifications",
      "Skills",
    ]) {
      expect(html).toContain(`<div class="section-title">${title}</div>`);
    }
    divsBalance(html);
  });

  it("drops the sections whose content is empty, wherever they sit", () => {
    const html = render(
      { summary: { ...draft.summary, text: "  " }, skills: [], experience: [] },
      FULL_CV,
    );
    expect(html).not.toContain(">Professional Summary<");
    expect(html).not.toContain(">Core Competencies<");
    expect(html).not.toContain(">Work Experience<");
    expect(html).not.toContain(">Skills<");
    expect(html).toContain(">Projects<");
    expect(html.match(/<div class="section[" ]/g)).toHaveLength(3);
    divsBalance(html);
  });

  it("uses the first tailored skills as competencies, at most 8", () => {
    const tags = (html: string) =>
      [...html.matchAll(/<span class="competency-tag">(.*?)<\/span>/g)].map((m) => m[1]);
    expect(tags(renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE))).toEqual([
      "Python",
      "PostgreSQL",
      "AWS",
    ]);
    const many = Array.from({ length: 12 }, (_, i) => `Skill ${i + 1}`);
    const capped = tags(render({ skills: many }));
    expect(COMPETENCY_COUNT).toBe(8);
    expect(capped).toEqual(many.slice(0, 8));
  });

  it("groups skills under their CV category, in CV category order and tailored item order", () => {
    const html = render({ skills: ["AWS", "python", "PostgreSQL"] });
    const grid = html.match(/<div class="skills-grid">[\s\S]*?<\/div><\/div>/)![0];
    const items = [
      ...grid.matchAll(/<span class="skill-category">(.*?)<\/span> (.*?)<\/div>/g),
    ].map((m) => [m[1], m[2]]);
    expect(items).toEqual([
      ["Languages:", "python"],
      ["Infrastructure:", "AWS, PostgreSQL"],
    ]);
    expect(grid).not.toContain("TypeScript");
    expect(grid).not.toContain("Docker");
  });

  it("leaves a category out when none of its skills was kept", () => {
    const grid = render({ skills: ["Python"] }).match(/<div class="skills-grid">[\s\S]*$/)![0];
    expect(grid).toContain("Languages:");
    expect(grid).not.toContain("Infrastructure:");
  });

  it("renders projects, education and certifications from the CV unchanged", () => {
    const html = renderCvHtml(draft, FULL_CV, PROFILE_FIXTURE);
    expect(html).toContain(`<div class="project-title"><a href="https://example.com/ledger"`);
    expect(html).toContain(`<div class="project-desc">Double-entry ${HOSTILE_ESCAPED}</div>`);
    expect(html).toContain(`<li>Used by 3 teams ${HOSTILE_ESCAPED}</li>`);
    expect(html).toContain(
      `<span class="edu-title">BSc, Computer Science ${HOSTILE_ESCAPED}</span>`,
    );
    expect(html).toContain('<span class="edu-year">2014 – 2018</span>');
    expect(html).toContain(`<div class="edu-org">State U ${HOSTILE_ESCAPED}</div>`);
    expect(html).toContain('<span class="cert-year">2022</span>');
  });

  it("drops links that aren't http(s)", () => {
    const p = {
      ...PROFILE_FIXTURE,
      candidate: { ...PROFILE_FIXTURE.candidate, linkedin: "javascript:alert(1)" },
    };
    expect(renderCvHtml(draft, CV_FIXTURE, p)).not.toContain("javascript:");
  });

  it("never lets a javascript:, data: or vbscript: URL reach a link", () => {
    const hostile = [
      "javascript:alert(1)",
      "  JavaScript:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "//evil.example/x",
      "javascript://example.com/%0Aalert(1)",
    ];
    for (const url of hostile) {
      const p = withCandidate({ linkedin: url, portfolio_url: url, github: url });
      const cv: CV = { ...FULL_CV, projects: [{ ...FULL_CV.projects![0], url }] };
      const html = renderCvHtml(draft, cv, p);
      expect(html, url).not.toMatch(/javascript:|data:text|vbscript:/i);
      expect(html, url).not.toContain('href="//');
      // The only links left are the ones the template itself would never write.
      expect(html.match(/<a [^>]*>/g), url).toBeNull();
    }
  });

  it("keeps http(s) links and gives a bare domain https://", () => {
    const html = renderCvHtml(
      draft,
      FULL_CV,
      withCandidate({
        linkedin: "linkedin.com/in/janedoe",
        portfolio_url: "http://www.jane.dev/work/",
      }),
    );
    expect(html).toContain('<a href="https://linkedin.com/in/janedoe">linkedin.com/in/janedoe</a>');
    expect(html).toContain('<a href="http://www.jane.dev/work/">jane.dev/work</a>');
  });

  it("escapes a quote in a link so it can't leave the attribute", () => {
    const html = renderCvHtml(
      draft,
      CV_FIXTURE,
      withCandidate({ portfolio_url: 'https://jane.dev/"onmouseover="alert(1)' }),
    );
    expect(html).toContain('href="https://jane.dev/&quot;onmouseover=&quot;alert(1)"');
    expect(html).not.toMatch(/<a [^>]*"onmouseover="/);
  });

  it("sets the page width from the paper format", () => {
    expect(renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE)).toContain("max-width: 8.5in;");
    const india = {
      ...PROFILE_FIXTURE,
      location: { ...PROFILE_FIXTURE.location, country: "India" },
    };
    expect(renderCvHtml(draft, CV_FIXTURE, india)).toContain("max-width: 210mm;");
  });

  it("renders a profile with no location, as A4 (P5-D12)", () => {
    const old = { ...PROFILE_FIXTURE, location: undefined } as unknown as Profile;
    let html = "";
    expect(() => (html = renderCvHtml(draft, CV_FIXTURE, old))).not.toThrow();
    expect(html).toContain("max-width: 210mm;");
  });

  it("uses the template it is given", () => {
    const html = renderCvHtml(
      draft,
      CV_FIXTURE,
      PROFILE_FIXTURE,
      "<p>{{NAME}} / {{NAME}} {{NOPE}}</p>",
    );
    expect(html).toBe("<p>Jane Doe / Jane Doe {{NOPE}}</p>");
  });

  it("reads templates/cv-template.html when no template is given", () => {
    const html = renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("<title>Jane Doe — CV</title>");
  });
});

describe("paperFormat", () => {
  it("picks Letter for the US and Canada", () => {
    expect(["United States", "USA", "Canada"].map(paperFormat)).toEqual([
      "letter",
      "letter",
      "letter",
    ]);
    expect([" us ", "U.S.A.", "united states of america", "CA", "canada"].map(paperFormat)).toEqual(
      ["letter", "letter", "letter", "letter", "letter"],
    );
  });

  it("picks A4 everywhere else, and when the country is unknown (P5-D12)", () => {
    expect(["", undefined, "India"].map(paperFormat)).toEqual(["a4", "a4", "a4"]);
    expect(["  ", "Mexico", "United Kingdom", "Canada Goose"].map(paperFormat)).toEqual([
      "a4",
      "a4",
      "a4",
      "a4",
    ]);
  });
});
