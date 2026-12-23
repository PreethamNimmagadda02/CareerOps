/**
 * Work permits and visas by name, and the words people use to say where they may work.
 * Pure and synchronous: web client components import this file. Only literal data exists at import.
 *
 * Written from memory, one entry only when the permit is certain. Anything unsure is left out:
 * a permit this table doesn't know reads as "unknown", which never blocks anyone.
 */

export interface WorkPermit {
  /** Names as people write them ("H-1B", "Green card", "Employment Pass"). */
  names: readonly string[];
  /** ISO alpha-2 code of the issuing country; null for a generic name ("work permit", "Blue Card", "ICT"). */
  country: string | null;
  /** "visa": tied to an employer or sponsor, so the holder still needs one; "residence": free to work in `country`. */
  kind: "visa" | "residence";
  /** Counts only next to "visa", "status" or "holder", or after "on" ("TN visa", not "Nashville, TN"). */
  needsVisaWord?: boolean;
}

export const WORK_PERMITS: readonly WorkPermit[] = [
  // United States
  { names: ["H-1B"], country: "US", kind: "visa" },
  { names: ["H-1B1"], country: "US", kind: "visa" },
  { names: ["H-2A", "H-2B"], country: "US", kind: "visa" },
  { names: ["L-1", "L-1A", "L-1B"], country: "US", kind: "visa" },
  { names: ["O-1", "O-1A", "O-1B"], country: "US", kind: "visa" },
  { names: ["E-1", "E-2"], country: "US", kind: "visa" },
  { names: ["E-3"], country: "US", kind: "visa" },
  { names: ["F-1"], country: "US", kind: "visa" },
  { names: ["J-1"], country: "US", kind: "visa" },
  { names: ["OPT", "Optional Practical Training"], country: "US", kind: "visa" },
  { names: ["CPT", "Curricular Practical Training"], country: "US", kind: "visa" },
  { names: ["TN"], country: "US", kind: "visa", needsVisaWord: true },
  { names: ["Green card", "Lawful Permanent Resident"], country: "US", kind: "residence" },
  // India
  { names: ["OCI", "Overseas Citizen of India"], country: "IN", kind: "residence" },
  // United Kingdom
  { names: ["Skilled Worker"], country: "GB", kind: "visa" },
  { names: ["Tier 2"], country: "GB", kind: "visa" },
  { names: ["Health and Care Worker"], country: "GB", kind: "visa" },
  {
    names: ["Indefinite Leave to Remain", "ILR", "Settled status"],
    country: "GB",
    kind: "residence",
  },
  // Ireland
  { names: ["Critical Skills Employment Permit"], country: "IE", kind: "visa" },
  { names: ["General Employment Permit"], country: "IE", kind: "visa" },
  { names: ["Stamp 4"], country: "IE", kind: "residence" },
  // Germany
  { names: ["Niederlassungserlaubnis"], country: "DE", kind: "residence" },
  // Australia
  { names: ["TSS", "Temporary Skill Shortage", "482"], country: "AU", kind: "visa" },
  { names: ["Skills in Demand"], country: "AU", kind: "visa", needsVisaWord: true },
  // New Zealand
  { names: ["AEWV", "Accredited Employer Work Visa"], country: "NZ", kind: "visa" },
  // Singapore
  { names: ["Employment Pass"], country: "SG", kind: "visa" },
  { names: ["S Pass"], country: "SG", kind: "visa" },
  // Saudi Arabia
  { names: ["iqama"], country: "SA", kind: "visa" },
  // Named by no country
  { names: ["Blue Card", "EU Blue Card"], country: null, kind: "visa" },
  { names: ["ICT", "Intra-Company Transfer"], country: null, kind: "visa" },
  { names: ["work permit"], country: null, kind: "visa" },
  { names: ["work visa"], country: null, kind: "visa" },
];

/** Folded words the visa-status readers look for. */
export const WORK_RIGHTS_WORDS: {
  /** "citizen of", "passport": says which country someone belongs to. */
  readonly citizenship: readonly string[];
  /** Permanent residence in a country. */
  readonly residence: readonly string[];
  /** The right to work is held, said outright. */
  readonly authorized: readonly string[];
  /** A visa or sponsor is needed. */
  readonly needsSponsor: readonly string[];
  /** "Abroad": the need is for jobs elsewhere. */
  readonly abroad: readonly string[];
  /** A status that isn't held yet, or no longer. */
  readonly notHeld: readonly string[];
} = {
  citizenship: ["citizen", "citizenship", "national", "nationality", "passport"],
  residence: [
    "permanent resident",
    "permanent residence",
    "permanent residency",
    "pr",
    "settled status",
    "indefinite leave to remain",
    "ilr",
  ],
  authorized: [
    "authorized to work",
    "authorised to work",
    "eligible to work",
    "right to work",
    "work authorization",
    "work authorisation",
  ],
  needsSponsor: [
    "sponsorship",
    "sponsor",
    "need visa",
    "needs visa",
    "visa required",
    "require visa",
    "requires visa",
  ],
  abroad: ["abroad", "outside", "elsewhere", "other countries", "overseas", "internationally"],
  notHeld: [
    "pending",
    "applied",
    "applying",
    "in process",
    "processing",
    "waiting",
    "formerly",
    "previously",
    "former",
    "expired",
  ],
};
