/** The profile page's tabs, in order. An id is also the link to its tab: `/profile#section-data`. */
export const SECTION_NAV: ReadonlyArray<{ id: string; label: string }> = [
  { id: "section-basics", label: "Basics" },
  { id: "section-career", label: "Career" },
  { id: "section-preferences", label: "Job preferences" },
  { id: "section-experience", label: "Experience" },
  { id: "section-skills", label: "Skills" },
  { id: "section-education", label: "Education" },
  { id: "section-projects", label: "Projects" },
  { id: "section-data", label: "Your data" },
];

/** Tabs that became part of another, so links to them saved before still open the right one. */
const MOVED = new Map([
  ["section-work", "section-preferences"],
  ["section-matching", "section-preferences"],
]);

/** The tab a link's hash ("#section-data") opens; null when it names none. */
export function sectionForHash(hash: string): string | null {
  const id = hash.replace(/^#/, "");
  const section = MOVED.get(id) ?? id;
  return SECTION_NAV.some((tab) => tab.id === section) ? section : null;
}
