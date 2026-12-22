/**
 * The résumé HTML: `templates/cv-template.html` filled from a verified tailored draft.
 *
 * Company, role, location and dates come from the CV, never from the draft. Every value that
 * reaches the page is HTML-escaped, and a link is kept only if it is http(s), so nothing in a CV,
 * profile or draft can add markup or script to the PDF. No database, no LLM, no browser here:
 * `generatePdf` turns this HTML into a PDF.
 */
import { readFileSync } from "node:fs";

import type { CV } from "./cv-store.js";
import { paths } from "./paths.js";
import type { PdfFormat } from "./pdf.js";
import type { Profile } from "./profile-store.js";
import type { TailoredCv, TailoredExperience } from "./tailor.js";

/** How many of the tailored skills show as competency tags. */
export const COMPETENCY_COUNT = 8;

const LETTER_COUNTRY = /^(us|usa|u\.s\.a?\.?|united states( of america)?|canada|ca)$/i;

/** US and Canada print on Letter; any other or unknown country on A4. */
export function paperFormat(country: string | undefined): PdfFormat {
  const name = typeof country === "string" ? country.trim() : "";
  return LETTER_COUNTRY.test(name) ? "letter" : "a4";
}

const PAGE_WIDTH: Record<PdfFormat, string> = { letter: "8.5in", a4: "210mm" };

// ─── Values ───────────────────────────────────────────────────────────────────

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** A stored value as text: anything that isn't a string (an older or damaged record) is "". */
const str = (value: unknown): string => (typeof value === "string" ? value : "");

const esc = (value: unknown): string => str(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/** A stored list: anything that isn't an array is empty. */
const list = <T>(value: readonly T[] | undefined): readonly T[] =>
  Array.isArray(value) ? value : [];

const BARE_DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i;

/** An http(s) URL, a bare domain made into one, or null. Any other scheme is dropped. */
function safeUrl(raw: unknown): string | null {
  const url = str(raw).trim();
  if (/^https?:\/\/\S+$/i.test(url)) return url;
  if (BARE_DOMAIN.test(url)) return `https://${url}`;
  return null;
}

/** A link's text: the URL without its protocol, a leading `www.` and trailing slashes. */
const linkText = (url: string): string =>
  url
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "");

function link(raw: unknown): string | null {
  const url = safeUrl(raw);
  return url === null ? null : `<a href="${esc(url)}">${esc(linkText(url))}</a>`;
}

// ─── Blocks ───────────────────────────────────────────────────────────────────

const SEPARATOR = '<span class="separator">|</span>';

function contactRow(profile: Profile): string {
  const who = profile.candidate;
  const email = str(who?.email).trim();
  const place = str(who?.location).trim();
  const items = [
    email ? `<span>${esc(email)}</span>` : null,
    link(who?.linkedin),
    link(who?.portfolio_url),
    place ? `<span>${esc(place)}</span>` : null,
  ].filter((item): item is string => item !== null);
  return `<div class="contact-row">${items.join(SEPARATOR)}</div>`;
}

const bullets = (texts: readonly string[], style = ""): string => {
  const items = texts.filter((text) => str(text).trim() !== "");
  return items.length === 0
    ? ""
    : `<ul${style}>${items.map((text) => `<li>${esc(text)}</li>`).join("")}</ul>`;
};

function experienceBlock(entry: TailoredExperience, cv: CV): string {
  const job = list(cv.experience)[entry.source];
  if (!job) return "";
  const place = str(job.location).trim();
  const location = place ? `<span class="job-location"> · ${esc(place)}</span>` : "";
  return (
    `<div class="job"><div class="job-header">` +
    `<span class="job-company">${esc(job.company)}</span>` +
    `<span class="job-period">${esc(job.period)}</span></div>` +
    `<div class="job-role">${esc(job.role)}${location}</div>` +
    `${bullets(list(entry.highlights).map((line) => line.text))}</div>`
  );
}

// The template styles `.job ul` and `.contact-row a` only; a project's list and link get their look inline.
const PROJECT_LIST_STYLE = ' style="padding-left: 16px; margin-top: 4px; font-size: 10.5px"';
const PROJECT_LINK_STYLE = ' style="color: inherit; text-decoration: none"';

function projectBlock(project: NonNullable<CV["projects"]>[number]): string {
  const name = str(project.name).trim();
  if (!name) return "";
  const url = safeUrl(project.url);
  const title = url ? `<a href="${esc(url)}"${PROJECT_LINK_STYLE}>${esc(name)}</a>` : esc(name);
  const description = str(project.description).trim();
  return (
    `<div class="project"><div class="project-title">${title}</div>` +
    (description ? `<div class="project-desc">${esc(description)}</div>` : "") +
    `${bullets(list(project.highlights), PROJECT_LIST_STYLE)}</div>`
  );
}

function educationBlock(item: NonNullable<CV["education"]>[number]): string {
  const title = [str(item.degree).trim(), str(item.field).trim()].filter(Boolean).join(", ");
  const institution = str(item.institution).trim();
  if (!title && !institution) return "";
  const period = str(item.period).trim();
  const details = str(item.details).trim();
  return (
    `<div class="edu-item"><div class="edu-header">` +
    `<span class="edu-title">${esc(title)}</span>` +
    (period ? `<span class="edu-year">${esc(period)}</span>` : "") +
    `</div>` +
    (institution ? `<div class="edu-org">${esc(institution)}</div>` : "") +
    (details ? `<div class="edu-desc">${esc(details)}</div>` : "") +
    `</div>`
  );
}

function certificationBlock(item: NonNullable<CV["certifications"]>[number]): string {
  const name = str(item.name).trim();
  if (!name) return "";
  const issuer = str(item.issuer).trim();
  const year = str(item.year).trim();
  return (
    `<div class="cert-item"><span class="cert-title">${esc(name)}` +
    (issuer ? ` — <span class="cert-org">${esc(issuer)}</span>` : "") +
    `</span>` +
    (year ? `<span class="cert-year">${esc(year)}</span>` : "") +
    `</div>`
  );
}

/** The kept skills under their CV category: categories in CV order, items in tailored order. */
function skillsBlock(skills: readonly string[], cv: CV): string {
  const placed = new Set<string>();
  const groups: string[] = [];
  for (const group of list(cv.skills)) {
    const own = new Set(list(group.items).map((item) => str(item).trim().toLowerCase()));
    const items: string[] = [];
    for (const skill of skills) {
      const key = skill.trim().toLowerCase();
      if (key && own.has(key) && !placed.has(key)) {
        placed.add(key);
        items.push(skill.trim());
      }
    }
    if (items.length > 0) {
      groups.push(
        `<div class="skill-item"><span class="skill-category">${esc(str(group.category).trim())}:</span> ` +
          `${items.map(esc).join(", ")}</div>`,
      );
    }
  }
  return groups.length === 0 ? "" : `<div class="skills-grid">${groups.join("")}</div>`;
}

// ─── Template ─────────────────────────────────────────────────────────────────

let cachedTemplate: string | undefined;

/** `templates/cv-template.html`, read on first use (not at import) and kept. */
function defaultTemplate(): string {
  cachedTemplate ??= readFileSync(paths.cvTemplate, "utf-8");
  return cachedTemplate;
}

const SECTION_OPENER = /<div class="section[" ]/g;

/**
 * The template without the section that holds `placeholder`: from the last `<div class="section…">`
 * before it to that div's closing tag. `<div class="section-title">` doesn't count as an opener.
 */
function removeSection(html: string, placeholder: string): string {
  const at = html.indexOf(placeholder);
  if (at < 0) return html;
  const openers = [...html.slice(0, at).matchAll(SECTION_OPENER)];
  const start = openers.at(-1)?.index;
  if (start === undefined) return html;

  const tags = /<div\b|<\/div>/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    depth += tag[0] === "</div>" ? -1 : 1;
    if (depth === 0) return html.slice(0, start) + html.slice(tags.lastIndex);
  }
  return html;
}

/**
 * Each `{{KEY}}` in `template` replaced by its value, in one pass. A value is never read as a
 * `String.replace` pattern (`$&`) and never searched again (a CV line that contains `{{NAME}}`
 * stays as typed).
 */
function fill(template: string, values: ReadonlyMap<string, string>): string {
  return template
    .split(/(\{\{[A-Z_]+\}\})/)
    .map((part, i) => (i % 2 === 1 ? (values.get(part.slice(2, -2)) ?? part) : part))
    .join("");
}

/**
 * The résumé HTML for a verified draft. `template` defaults to `templates/cv-template.html`.
 * A section with nothing to show is cut out of the page, title and all.
 */
export function renderCvHtml(
  tailored: TailoredCv,
  cv: CV,
  profile: Profile,
  template?: string,
): string {
  const summary = str(tailored.summary?.text).trim();
  const skills = list(tailored.skills)
    .map((skill) => str(skill).trim())
    .filter(Boolean);
  const competencies = skills
    .slice(0, COMPETENCY_COUNT)
    .map((skill) => `<span class="competency-tag">${esc(skill)}</span>`)
    .join("");
  const experience = list(tailored.experience)
    .map((entry) => experienceBlock(entry, cv))
    .join("");
  const sections: [titleKey: string, heading: string, bodyKey: string, body: string][] = [
    ["SECTION_SUMMARY", "Professional Summary", "SUMMARY_TEXT", summary ? esc(summary) : ""],
    ["SECTION_COMPETENCIES", "Core Competencies", "COMPETENCIES", competencies],
    ["SECTION_EXPERIENCE", "Work Experience", "EXPERIENCE", experience],
    ["SECTION_PROJECTS", "Projects", "PROJECTS", list(cv.projects).map(projectBlock).join("")],
    [
      "SECTION_EDUCATION",
      "Education",
      "EDUCATION",
      list(cv.education).map(educationBlock).join(""),
    ],
    [
      "SECTION_CERTIFICATIONS",
      "Certifications",
      "CERTIFICATIONS",
      list(cv.certifications).map(certificationBlock).join(""),
    ],
    ["SECTION_SKILLS", "Skills", "SKILLS", skillsBlock(skills, cv)],
  ];

  let html = (template ?? defaultTemplate()).replace(
    /<div class="contact-row">[\s\S]*?<\/div>/,
    () => contactRow(profile),
  );
  for (const [titleKey, , , body] of sections) {
    if (body === "") html = removeSection(html, `{{${titleKey}}}`);
  }

  const values = new Map<string, string>([
    ["LANG", "en"],
    ["PAGE_WIDTH", PAGE_WIDTH[paperFormat(profile.location?.country)]],
    ["NAME", esc(profile.candidate?.full_name)],
  ]);
  for (const [titleKey, heading, bodyKey, body] of sections) {
    values.set(titleKey, heading);
    values.set(bodyKey, body);
  }
  return fill(html, values);
}
