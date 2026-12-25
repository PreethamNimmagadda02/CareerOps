import { describe, expect, it } from "vitest";

import {
  COMPETENCY_COUNT,
  jobPaperFormat,
  paperFormat,
  renderCvHtml,
} from "../src/lib/cv-render.js";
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
    expect(html).toContain('<h1 dir="auto">Jane Doe</h1>');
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
    expect(jobs[0]).toContain(
      '<span class="job-location"> · <span dir="auto">Austin, TX</span></span>',
    );
  });

  it("leaves the location out of a job that has none", () => {
    const cv = {
      ...CV_FIXTURE,
      experience: [{ ...CV_FIXTURE.experience[0], location: " " }, CV_FIXTURE.experience[1]],
    };
    const html = renderCvHtml(draft, cv, PROFILE_FIXTURE);
    expect(html).not.toContain('<span class="job-location"> · <span dir="auto"></span></span>');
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
    expect(emptyJob).toContain('<span class="job-company" dir="auto">Initech</span>');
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
    expect(html).toContain(`<h1 dir="auto">Jane ${HOSTILE_ESCAPED}</h1>`);
    expect(html).toContain(`<title>Jane ${HOSTILE_ESCAPED} — CV</title>`);
    for (const where of [
      `jane${HOSTILE_ESCAPED}@example.com`,
      `Austin ${HOSTILE_ESCAPED}`,
      `Summary ${HOSTILE_ESCAPED}`,
      `<li><span dir="auto">Did a thing ${HOSTILE_ESCAPED}</span></li>`,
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
    expect(html).toContain(
      `<div class="project-desc" dir="auto">Double-entry ${HOSTILE_ESCAPED}</div>`,
    );
    expect(html).toContain(`<li><span dir="auto">Used by 3 teams ${HOSTILE_ESCAPED}</span></li>`);
    expect(html).toContain(
      `<span class="edu-title" dir="auto">BSc, Computer Science ${HOSTILE_ESCAPED}</span>`,
    );
    expect(html).toContain('<span class="edu-year">2014 – 2018</span>');
    expect(html).toContain(`<div class="edu-org" dir="auto">State U ${HOSTILE_ESCAPED}</div>`);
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
  it("prints on Letter in the CLDR Letter countries", () => {
    const letter = [
      "US",
      "CA",
      "MX",
      "PH",
      "CL",
      "CO",
      "CR",
      "GT",
      "NI",
      "PA",
      "PR",
      "SV",
      "VE",
      "BZ",
    ];
    expect(letter).toHaveLength(14);
    for (const code of letter) expect(paperFormat(code), code).toBe("letter");
    expect(["us", "ca", "mx"].map(paperFormat)).toEqual(["letter", "letter", "letter"]);
  });

  it("prints on A4 everywhere else, and when the country is unknown (P5-D12)", () => {
    for (const country of [
      "IN",
      "GB",
      "DE",
      "JP",
      "BR",
      "AU",
      "ZA",
      "NG",
      "",
      " ",
      undefined,
      null,
      "ZZ",
      "United States", // a name, not a code: callers resolve names first
    ]) {
      expect(paperFormat(country), String(country)).toBe("a4");
    }
  });
});

describe("jobPaperFormat", () => {
  it.each([
    ["Berlin, Germany", "US", "a4"],
    ["Toronto, ON", "IN", "letter"],
    ["Ciudad de México, México", "GB", "letter"],
    ["Manila, Philippines", "DE", "letter"],
    ["Remote (EMEA)", "US", "a4"],
    ["Remote", "US", "letter"],
    ["", "IN", "a4"],
    [null, null, "a4"],
    ["London, UK; New York, NY", "IN", "a4"],
    ["London, UK; New York, NY", "US", "letter"],
  ] as const)("job %j, user %j → %s", (jobLocation, userCountry, paper) => {
    expect(jobPaperFormat(jobLocation, userCountry)).toBe(paper);
  });

  it("gives a US user Letter for a US job", () => {
    expect(jobPaperFormat("New York, NY", "US")).toBe("letter");
    expect(jobPaperFormat("Austin, TX, United States", "US")).toBe("letter");
  });

  it("gives a US user Letter when the job's location can't be read", () => {
    expect(jobPaperFormat("Qzxv Wplk", "US")).toBe("letter");
    expect(jobPaperFormat("   ", "US")).toBe("letter");
    expect(jobPaperFormat(undefined, "US")).toBe("letter");
  });

  it("falls back to the user's country when the job names none, or countries that disagree", () => {
    expect(jobPaperFormat("Remote", "IN")).toBe("a4");
    expect(jobPaperFormat("Remote", "CA")).toBe("letter");
    expect(jobPaperFormat("Remote", null)).toBe("a4");
    expect(jobPaperFormat("Berlin or Toronto", "US")).toBe("letter");
    expect(jobPaperFormat("Berlin or Toronto", "IN")).toBe("a4");
  });
});

describe("text written right to left", () => {
  it("lets names, titles, companies, places and free text set their own direction", () => {
    const cv: CV = {
      ...CV_FIXTURE,
      experience: CV_FIXTURE.experience.map((job) => ({
        ...job,
        company: "شركة",
        role: "مهندس",
        location: "دبي",
      })),
      projects: [{ name: "مشروع", description: "وصف", highlights: ["بند"] }],
      education: [
        { institution: "جامعة", degree: "بكالوريوس", field: "", period: "2014", details: "تفاصيل" },
      ],
      certifications: [{ name: "شهادة", issuer: "جهة", year: "2020" }],
    };
    const html = renderCvHtml(
      draft,
      cv,
      withCandidate({ full_name: "ليلى حداد", location: "القاهرة" }),
    );
    for (const text of [
      "ليلى حداد",
      "القاهرة",
      "شركة",
      "مهندس",
      "دبي",
      "مشروع",
      "وصف",
      "بند",
      "بكالوريوس",
      "جامعة",
      "تفاصيل",
      "شهادة",
      "جهة",
    ]) {
      expect(html).toMatch(new RegExp(`<[a-z0-9]+ [^>]*dir="auto"[^>]*>${text}</`));
    }
    // The summary and each highlight too; the page itself stays left to right.
    expect(html).toContain('<div class="summary-text" dir="auto">');
    expect(html).toContain('<li><span dir="auto">');
    expect(html).toContain('<html lang="en">');
    divsBalance(html);
  });
});

describe("contact row and languages", () => {
  const contactRowOf = (html: string) => html.match(/<div class="contact-row">[\s\S]*?<\/div>/)![0];

  it("shows the phone after the email, as text", () => {
    const row = contactRowOf(
      renderCvHtml(draft, CV_FIXTURE, withCandidate({ phone: "+49 30 1234567" })),
    );
    expect(row).toContain("<span>+49 30 1234567</span>");
    expect(row.match(/class="separator"/g)).toHaveLength(3); // email | phone | linkedin | location
    expect(row.indexOf("jane@example.com")).toBeLessThan(row.indexOf("+49 30 1234567"));
    expect(row.indexOf("+49 30 1234567")).toBeLessThan(row.indexOf("linkedin.com"));
    expect(row).not.toContain("tel:");
  });

  it("escapes the phone", () => {
    const row = contactRowOf(renderCvHtml(draft, CV_FIXTURE, withCandidate({ phone: HOSTILE })));
    expect(row).toContain(HOSTILE_ESCAPED);
    expect(row).not.toContain(HOSTILE);
  });

  it("leaves a blank phone out, with no stray separator", () => {
    const row = contactRowOf(renderCvHtml(draft, CV_FIXTURE, withCandidate({ phone: "  " })));
    expect(row.match(/class="separator"/g)).toHaveLength(2);
  });

  const languagesOf = (profile: Profile, cv: CV = CV_FIXTURE) => {
    const html = renderCvHtml(draft, cv, profile);
    return {
      html,
      line: html.match(/<div class="languages-line">([\s\S]*?)<\/div>/)?.[1],
    };
  };

  it("adds a Languages line from the profile", () => {
    const { html, line } = languagesOf(
      withCandidate({
        languages: [
          { name: "English", level: "Native" },
          { name: "German", level: "B2" },
          { name: "english" },
        ],
      } as Partial<Profile["candidate"]>),
    );
    expect(html).toContain('<div class="section-title">Languages</div>');
    expect(line).toBe("English (Native) · German (B2)");
    expect(html.match(/<div class="section[" ]/g)).toHaveLength(5);
    expect(html.indexOf(">Skills<")).toBeGreaterThan(-1);
    expect(html.indexOf(">Skills<")).toBeLessThan(html.indexOf(">Languages<"));
    divsBalance(html);
  });

  it("writes a language with no level as its name", () => {
    const { line } = languagesOf(
      withCandidate({ languages: [{ name: " Hindi " }, { name: "Tamil", level: "  " }] }),
    );
    expect(line).toBe("Hindi · Tamil");
  });

  it("falls back to the CV's languages", () => {
    const cv: CV = {
      ...CV_FIXTURE,
      languages: [
        { language: "Hindi", proficiency: "Native" },
        { language: "English", proficiency: "Fluent" },
      ],
    };
    expect(languagesOf(PROFILE_FIXTURE, cv).line).toBe("Hindi (Native) · English (Fluent)");
  });

  it("prefers the profile's languages to the CV's", () => {
    const cv: CV = {
      ...CV_FIXTURE,
      languages: [{ language: "Hindi", proficiency: "Native" }],
    };
    const { line } = languagesOf(
      withCandidate({ languages: [{ name: "German", level: "B2" }] }),
      cv,
    );
    expect(line).toBe("German (B2)");
  });

  it("falls back to the CV's languages when the profile's are junk", () => {
    const cv: CV = { ...CV_FIXTURE, languages: [{ language: "Hindi", proficiency: "Native" }] };
    const junk = withCandidate({ languages: [null, 5, { name: "" }] } as unknown as Partial<
      Profile["candidate"]
    >);
    expect(languagesOf(junk, cv).line).toBe("Hindi (Native)");
  });

  it("leaves the section out when there are none or they are junk", () => {
    for (const languages of ["German", [null, 5, { name: "" }], []]) {
      const profile = withCandidate({ languages } as unknown as Partial<Profile["candidate"]>);
      let html = "";
      expect(
        () => (html = renderCvHtml(draft, CV_FIXTURE, profile)),
        JSON.stringify(languages),
      ).not.toThrow();
      expect(html, JSON.stringify(languages)).not.toContain(">Languages<");
      expect(html.match(/<div class="section[" ]/g)).toHaveLength(4);
      divsBalance(html);
    }
    const cvJunk = { ...CV_FIXTURE, languages: "German" } as unknown as CV;
    expect(renderCvHtml(draft, cvJunk, PROFILE_FIXTURE)).not.toContain(">Languages<");
  });

  it("escapes language names and levels", () => {
    const { line } = languagesOf(
      withCandidate({ languages: [{ name: HOSTILE }, { name: "German", level: HOSTILE }] }),
    );
    expect(line).toContain(HOSTILE_ESCAPED);
    expect(line).toBe(`${HOSTILE_ESCAPED} · German (${HOSTILE_ESCAPED})`);
    expect(line).not.toContain("<img");
  });

  it("uses the paper it is given", () => {
    expect(renderCvHtml(draft, CV_FIXTURE, PROFILE_FIXTURE, undefined, "a4")).toContain(
      "max-width: 210mm;",
    );
    const india = {
      ...PROFILE_FIXTURE,
      location: { ...PROFILE_FIXTURE.location, country: "India" },
    };
    expect(renderCvHtml(draft, CV_FIXTURE, india, undefined, "letter")).toContain(
      "max-width: 8.5in;",
    );
  });
});
