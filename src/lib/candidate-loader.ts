/**
 * candidate-loader.ts
 *
 * Postgres is the single source of truth for candidate CV and profile data. The user fills them
 * in on the dashboard.
 *
 * loadCandidateContext() — used by the evaluate CLI.
 *   Reads CV + Profile and serializes them to the string format
 *   that the prompts (prompt.ts) expect. Throws if either record is missing.
 */

import { getCV, type CV } from "./cv-store.js";
import { getProfile, type Profile } from "./profile-store.js";
import { countryName } from "./geo/countries.js";
import { log } from "./logger.js";
import { cleanLanguages, wantedTitles } from "./profile-validation.js";
import { oneLine } from "./text.js";
import { profileSalary } from "./user-locale.js";
import { cleanCountryCodes, workRights } from "./work-rights.js";
import { setupsOf } from "./work-setups.js";

export interface CandidateContext {
  cv: string;
  profileYml: string;
}

// ─── Public loader ────────────────────────────────────────────────────────────

/**
 * Load CV + Profile for a specific user and return them as
 * prompt-ready strings. Throws with an actionable message if either record
 * is not found.
 *
 * @param userId — the user whose CV + Profile to load
 */
export async function loadCandidateContext(userId: string): Promise<CandidateContext> {
  const [cvRecord, profileRecord] = await Promise.all([getCV(userId), getProfile(userId)]);

  if (!cvRecord || !profileRecord) {
    const missing = [!cvRecord && "CV", !profileRecord && "Profile"].filter(Boolean).join(" and ");
    throw new Error(
      `No ${missing} saved for this user. Fill them in on the dashboard's Profile page.`,
    );
  }

  log.info("📦 CV + Profile loaded");
  return {
    cv: cvToMarkdown(cvRecord, profileRecord.candidate.full_name),
    profileYml: profileToYaml(profileRecord),
  };
}

// ─── CV → Markdown ────────────────────────────────────────────────────────────

/** A CV record as Markdown, for the prompt. */
export function cvToMarkdown(cv: CV, candidateName?: string): string {
  const lines: string[] = [];

  if (candidateName) lines.push(`# ${candidateName}`, "");

  if (cv.summary) {
    lines.push("## Professional Summary", "", cv.summary, "");
    lines.push("---", "");
  }

  if (cv.skills?.length) {
    lines.push("## Skills", "");
    for (const group of cv.skills) lines.push(`* **${group.category}:** ${group.items.join(", ")}`);
    lines.push("", "---", "");
  }

  if (cv.experience?.length) {
    lines.push("## Experience", "");
    for (const exp of cv.experience) {
      lines.push(`### ${exp.company}`);
      lines.push(`**${exp.role}** | ${exp.location}`);
      lines.push(`*${exp.period}*`);
      for (const h of exp.highlights) lines.push(`* ${h}`);
      lines.push("");
    }
    lines.push("---", "");
  }

  if (cv.projects?.length) {
    lines.push("## Projects", "");
    for (const proj of cv.projects) {
      const heading = proj.url ? `### ${proj.name} (${proj.url})` : `### ${proj.name}`;
      lines.push(heading);
      if (proj.description) lines.push(proj.description);
      for (const h of proj.highlights ?? []) lines.push(`* ${h}`);
      lines.push("");
    }
    lines.push("---", "");
  }

  if (cv.education?.length) {
    lines.push("## Education", "");
    for (const edu of cv.education) {
      const degree = [edu.degree, edu.field].filter(Boolean).join(", ");
      lines.push(`### ${edu.institution}`);
      if (degree || edu.period) lines.push([degree, edu.period].filter(Boolean).join(" | "));
      if (edu.details) lines.push(edu.details);
      lines.push("");
    }
    lines.push("---", "");
  }

  if (cv.certifications?.length) {
    lines.push("## Certifications", "");
    for (const cert of cv.certifications) {
      const meta = [cert.issuer, cert.year].filter(Boolean).join(", ");
      lines.push(meta ? `* **${cert.name}** — ${meta}` : `* **${cert.name}**`);
    }
    lines.push("", "---", "");
  }

  if (cv.languages?.length) {
    lines.push("## Languages", "");
    const parts = cv.languages.map((l) =>
      l.proficiency ? `${l.language} (${l.proficiency})` : l.language,
    );
    lines.push(parts.join(", "));
    lines.push("", "---", "");
  }

  return lines.join("\n");
}

// ─── Profile → YAML ───────────────────────────────────────────────────────────

/** A name, its level in brackets, on one line and with no quote that would end the value early. */
function languageItem({ name, level }: { name: string; level?: string }): string {
  return oneLine(level ? `${name} (${level})` : name, 120).replaceAll('"', "'");
}

/** The candidate's languages, or no lines when the profile lists none. */
function languageLines(profile: Profile): string[] {
  const languages = cleanLanguages(profile.candidate.languages);
  if (languages.length === 0) return [];
  return [
    "  # Every language the candidate can work in. Where the CV differs, this list is right.",
    "  languages:",
    ...languages.map((language) => `    - "${languageItem(language)}"`),
  ];
}

/**
 * Where the candidate can work without a sponsor, as the eligibility check reads it
 * (`workRights`), or no lines when that isn't known or reaches no country (a work visa: the visa
 * status says so). A saved list comes from the user or from their résumé, so the comment doesn't
 * call it complete; one read from the visa status is a guess, and the comment says so. Once the
 * user has answered country by country, the lines give their answers: yes, no, and not said.
 */
function workRightsLines(profile: Profile): string[] {
  const rights = workRights(profile);
  if (rights.known && Array.isArray(profile.location.sponsor_countries)) {
    const list = (key: string, codes: readonly string[]) =>
      codes.length > 0 ? [`  ${key}:`, ...codes.map((code) => `    - "${countryName(code)}"`)] : [];
    const no = cleanCountryCodes(profile.location.sponsor_countries);
    return [
      "  # The candidate's own answers. Treat a country in none of these lists as needing a sponsor.",
      ...list("can_work_without_sponsor", rights.countries),
      ...list(
        "needs_sponsor_in",
        no.filter((code) => !rights.countries.includes(code)),
      ),
      ...list("has_not_said", rights.unsaid ?? []),
    ];
  }
  if (!rights.known || rights.countries.length === 0) return [];
  const saved = cleanCountryCodes(profile.location.work_countries).length > 0;
  return [
    saved
      ? "  # Countries the profile lists as open to the candidate without a visa sponsor. Treat other countries as needing one."
      : "  # A guess from the visa status, so countries may be missing. If they disagree, trust the visa status.",
    "  can_work_without_sponsor:",
    ...rights.countries.map((code) => `    - "${countryName(code)}"`),
  ];
}

/** A Profile record as YAML, for the prompt. */
export function profileToYaml(profile: Profile): string {
  const lines: string[] = [];

  lines.push("candidate:");
  const c = profile.candidate;
  lines.push(`  full_name: "${c.full_name}"`);
  lines.push(`  email: "${c.email}"`);
  lines.push(`  phone: "${c.phone}"`);
  lines.push(`  location: "${c.location}"`);
  lines.push(`  linkedin: "${c.linkedin}"`);
  lines.push(`  portfolio_url: "${c.portfolio_url}"`);
  lines.push(...languageLines(profile));
  lines.push("");

  lines.push("target_roles:");
  lines.push("  primary:");
  for (const r of wantedTitles(profile)) lines.push(`    - "${r}"`);
  lines.push("");

  lines.push("narrative:");
  const n = profile.narrative;
  lines.push(`  headline: "${n.headline}"`);
  lines.push(`  exit_story: "${n.exit_story}"`);
  lines.push("");

  lines.push("compensation:");
  // A damaged profile can hold no compensation at all.
  const comp = (profile.compensation as Profile["compensation"] | null | undefined) ?? {
    target_range: "",
    currency: "",
    location_flexibility: "",
  };
  // The structured salary as the app reads it, so a damaged or injected value never reaches the AI.
  const salary = profileSalary(profile);
  if (salary) {
    lines.push("  # The target salary is min_amount to max_amount.");
    if (salary.min !== undefined) lines.push(`  min_amount: ${salary.min}`);
    if (salary.max !== undefined) lines.push(`  max_amount: ${salary.max}`);
    if (salary.currency) lines.push(`  currency_code: "${salary.currency}"`);
    if (salary.period) lines.push(`  period: "${salary.period}"`);
  } else {
    lines.push(`  target_range: "${comp.target_range}"`);
  }
  lines.push(`  currency: "${comp.currency}"`);
  lines.push(`  location_flexibility: "${comp.location_flexibility}"`);
  lines.push("");

  lines.push("location:");
  const loc = profile.location;
  lines.push(`  country: "${loc.country}"`);
  lines.push(`  city: "${loc.city}"`);
  lines.push(`  timezone: "${loc.timezone}"`);
  lines.push(`  visa_status: "${loc.visa_status}"`);
  if (loc.onsite_availability) lines.push(`  onsite_availability: "${loc.onsite_availability}"`);
  const canWork = workRightsLines(profile);
  lines.push(...canWork);

  const m = profile.matching;
  if (m) {
    lines.push("");
    lines.push("matching:");
    const list = (key: string, values: string[] | undefined) => {
      if (!values?.length) return;
      lines.push(`  ${key}:`);
      for (const v of values) lines.push(`    - "${v}"`);
    };
    list("role_domains", m.role_domains);
    list("role_nouns", m.role_nouns);
    list("include_titles", m.include_titles);
    list("exclude_titles", m.exclude_titles);
    list("strong_titles", m.strong_titles);
    list("seniority_exclusions", m.seniority_exclusions);
    list("preferred_locations", m.preferred_locations);
    list("work_setups", setupsOf(m));
    // Saved before the profile asked where the user can work: `can_work_without_sponsor` replaces it.
    if (canWork.length === 0) list("eligible_locations", m.eligible_locations);
  }

  return lines.join("\n");
}
