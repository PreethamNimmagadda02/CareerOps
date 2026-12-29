/**
 * Each user's CV, in Postgres (`UserCv`): one JSON record per user, deleted with the user.
 */

import { db } from "./db.js";
import { fromRow, saveUserJson } from "./user-json.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ExperienceEntry {
  company: string;
  role: string;
  location: string;
  period: string;
  highlights: string[];
}

export interface SkillGroup {
  category: string;
  items: string[];
}

export interface EducationEntry {
  institution: string;
  degree: string;
  field: string;
  period: string;
  details: string;
}

export interface Certification {
  name: string;
  issuer: string;
  year: string;
}

export interface ProjectEntry {
  name: string;
  description: string;
  url: string;
  highlights: string[];
}

export interface LanguageEntry {
  language: string;
  proficiency: string;
}

export interface CV {
  summary: string;
  skills: SkillGroup[];
  experience: ExperienceEntry[];
  /** Degrees / schooling. Optional for backward compatibility with older records. */
  education?: EducationEntry[];
  /** Professional certifications and licenses. */
  certifications?: Certification[];
  /** Notable side / open-source / portfolio projects. */
  projects?: ProjectEntry[];
  /** Spoken / written languages with a proficiency label. */
  languages?: LanguageEntry[];
  updatedAt?: string;
}

// ─── Reading and saving ───────────────────────────────────────────────────────

/** The stored CV for a user. Returns null if they have none yet. */
export async function getCV(userId: string): Promise<CV | null> {
  return fromRow(await db.userCv.findUnique({ where: { userId } })) as CV | null;
}

/** Write the full CV for a user. Overwrites any existing record. */
export async function putCV(userId: string, cv: CV): Promise<void> {
  await saveUserJson("UserCv", userId, cv, "replace");
}

/** Set individual top-level sections of the CV and leave the others as they are. */
export async function patchCV(
  userId: string,
  fields: Partial<Omit<CV, "updatedAt">>,
): Promise<void> {
  await saveUserJson("UserCv", userId, fields, "merge");
}
