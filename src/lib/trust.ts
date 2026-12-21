// Pure listing-trust helpers. No imports: the web client imports this module too.

const TECH_NAMES: Array<[RegExp, string]> = [
  [/\bc\+\+/g, " cplusplus "],
  [/\bc#/g, " csharp "],
  [/\.net\b/g, " dotnet "],
];

const REQUISITION_IDS = [
  /\b(?:req(?:uisition)?|job|jr|r)(?:\s*(?:id|no|number))?\s*[#:.-]?\s*\d{3,}\b/gu, // R-12345, REQ-1234, Req #4567, JR123456, Job ID: 98765
  /#\s*\d{3,}\b/gu, // #10234
  /\b\d{5,}\b/gu, // bare 5+ digit ids (keeps years like 2027)
];

/** Normalises one job-title or location part so reposts compare equal. */
export function normaliseGroupPart(text: string): string {
  let s = text.normalize("NFKC").toLowerCase();
  for (const [pattern, replacement] of TECH_NAMES) {
    s = s.replace(pattern, replacement);
  }
  for (const pattern of REQUISITION_IDS) {
    s = s.replace(pattern, " ");
  }
  return s.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

/** Builds the repost group key, or "" when the normalised title is empty. */
export function groupKeyFor(job: { company: string; title: string; location: string }): string {
  const title = normaliseGroupPart(job.title);
  if (!title) return "";
  return `${job.company.trim()}|${title}|${normaliseGroupPart(job.location)}`;
}
