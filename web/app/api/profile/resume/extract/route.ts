import { NextResponse } from "next/server";

import { db } from "../../../../../../src/lib/db";
import { getProfile, patchProfile } from "../../../../../../src/lib/profile-store";
import { getCV, patchCV } from "../../../../../../src/lib/cv-store";
import { cleanProfilePatch } from "../../../../../../src/lib/profile-validation";
import { cleanCountryCodes, homeCountries, workRights } from "../../../../../../src/lib/work-rights";
import { rejudgeAfterProfileSave } from "@/lib/eligibility-rejudge";
import { requireUserId, userStillExists } from "@/lib/session";
import { downloadResume } from "@/lib/storage";
import { extractResumeText, fillEmpty, structureResume } from "@/lib/resume-extract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Resume parsing + an LLM round-trip can take a while.
export const maxDuration = 120;

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch { return null; }
}

/**
 * POST /api/profile/resume/extract
 * Parses the user's stored résumé and fills in any empty Profile / CV fields.
 * Never overwrites data the user already entered.
 */
export async function POST() {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { resumeKey: true },
    });
    if (!user?.resumeKey) {
      return NextResponse.json({ error: "No résumé uploaded yet" }, { status: 404 });
    }

    // 1. Download + extract text
    const file = await downloadResume(user.resumeKey);
    if (!file) {
      return NextResponse.json({ error: "Résumé file not found in storage" }, { status: 404 });
    }
    const ext = user.resumeKey.split(".").pop() ?? "pdf";
    const text = await extractResumeText(file.buffer, ext);
    if (text.trim().length < 30) {
      return NextResponse.json(
        { error: "Could not read meaningful text from the résumé (is it a scanned image?)." },
        { status: 422 },
      );
    }

    // 2. Structure via LLM
    const extracted = await structureResume(text);

    // 3. Fill-empty merge with whatever already exists, then persist
    const [currentProfile, currentCv] = await Promise.all([
      safe(() => getProfile(userId)),
      safe(() => getCV(userId)),
    ]);

    const mergedProfile = fillEmpty(currentProfile ?? {}, extracted.profile) as Record<string, unknown>;
    // A résumé never narrows what the profile already grants, and never grants more than it says.
    // When it supplies countries and none are saved yet, read the profile about to be saved (what
    // they saved wins, and the résumé fills the blanks, its own list of countries aside):
    //  - the visa status is known (a green card holder in the US who is also an Indian citizen):
    //    save the résumé's countries with the ones the status reaches, so the US is kept;
    //  - it isn't known: save the résumé's countries only when one is where they live, as they are.
    //    Otherwise save none, so their rights stay unknown, and a posting that can't sponsor reads
    //    "check", not "ok", until they say what they hold.
    // A list they saved is never touched.
    const fromResume = cleanCountryCodes(extracted.profile?.location?.work_countries);
    const alreadySaved = cleanCountryCodes(currentProfile?.location?.work_countries);
    let profileToSave = mergedProfile;
    if (fromResume.length > 0 && alreadySaved.length === 0) {
      const location = { ...(mergedProfile.location as Record<string, unknown> | undefined) };
      delete location.work_countries;
      const rights = workRights({ ...mergedProfile, location } as unknown as Parameters<typeof workRights>[0]);
      const home = homeCountries(typeof location.country === "string" ? location.country : "");
      const countries = rights.known
        ? [...new Set([...fromResume, ...rights.countries])].sort()
        : fromResume.some((code) => home.includes(code))
          ? fromResume
          : null;
      if (countries) location.work_countries = countries;
      profileToSave = { ...mergedProfile, location };
    }
    const mergedCv = fillEmpty(currentCv ?? {}, extracted.cv);

    // The AI call above can outlast a delete of this account, and the update commands below
    // would create PROFILE#<id> and CV#<id> again with nothing to delete them.
    if (!(await userStillExists(userId))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await Promise.all([
      patchProfile(
        userId,
        cleanProfilePatch(profileToSave) as Parameters<typeof patchProfile>[1],
      ),
      patchCV(userId, mergedCv as Parameters<typeof patchCV>[1]),
    ]);

    // 4. Return fresh data so the UI can refresh
    // The profile read must see the write just made, or the re-judge below would use the old one.
    const [profile, cv] = await Promise.all([
      safe(() => getProfile(userId, { consistent: true })),
      safe(() => getCV(userId)),
    ]);

    // The résumé may have set the visa status or country: bring each job's stored
    // status in line. This never fails the request.
    await rejudgeAfterProfileSave(userId, profile, cv);

    return NextResponse.json({ profile, cv, ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
