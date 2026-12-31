import { isDeepStrictEqual } from "node:util";

import { NextResponse } from "next/server";

import { db } from "../../../../../../src/lib/db";
import { getProfile, patchProfile } from "../../../../../../src/lib/profile-store";
import { getCV, patchCV } from "../../../../../../src/lib/cv-store";
import { cleanProfilePatch } from "../../../../../../src/lib/profile-validation";
import { cleanCountryCodes, homeCountries, workRights } from "../../../../../../src/lib/work-rights";
import { rejudgeAfterProfileSave } from "@/lib/eligibility-rejudge";
import { movedByResume } from "@/lib/home-location";
import { serverError } from "@/lib/server-error";
import { requireUserId, userStillExists } from "@/lib/session";
import { downloadResume } from "@/lib/storage";
import { extractResumeText, structureResume, UnreadableResumeError } from "@/lib/resume-extract";
import { hasCvEntries, mergeResume, readResumeMode } from "@/lib/resume-merge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Resume parsing + an LLM round-trip can take a while.
export const maxDuration = 120;

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch { return null; }
}

/** Whether two stored records say the same, whenever each was saved. */
function sameDetails(a: object | null, b: object | null): boolean {
  return isDeepStrictEqual({ ...a, updatedAt: null }, { ...b, updatedAt: null });
}

/**
 * POST /api/profile/resume/extract { mode?: "fill" | "replace" | "restart" }
 * Parses the user's stored résumé and puts what it says in their Profile / CV. By default that only
 * fills empty fields; `ResumeMode` says what the other two replace. `changed` in the answer says
 * whether anything did.
 */
export async function POST(req: Request) {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const mode = readResumeMode(await req.json().catch(() => null));
  if (!mode) return NextResponse.json({ error: "Unknown mode" }, { status: 400 });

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
        {
          error:
            "We couldn't find any text in this résumé. It may be scanned or made of images. Try a PDF with text you can select, or fill in your profile by hand.",
        },
        { status: 422 },
      );
    }

    // 2. Structure via LLM
    const extracted = await structureResume(text);

    // 3. Merge with whatever already exists, then persist
    const [currentProfile, currentCv] = await Promise.all([
      safe(() => getProfile(userId)),
      safe(() => getCV(userId)),
    ]);

    // Replacing a CV with a résumé that was misread would only empty it.
    if (mode !== "fill" && hasCvEntries(currentCv) && !hasCvEntries(extracted.cv)) {
      return NextResponse.json(
        { error: "We found no jobs, skills or education in this résumé, so nothing was replaced." },
        { status: 422 },
      );
    }
    // The résumé's address may be in another country than the one saved before.
    const before = movedByResume(currentProfile, extracted.profile, mode);
    const { profile: mergedProfile, cv: mergedCv } = mergeResume(
      { profile: before, cv: currentCv },
      extracted,
      mode,
    );
    // A résumé never narrows what the profile already grants, and never grants more than it says.
    // When it supplies countries and none are saved yet, read the profile about to be saved (what
    // they saved wins, and the résumé fills the blanks, its own list of countries aside):
    //  - the visa status is known (a green card holder in the US who is also an Indian citizen):
    //    save the résumé's countries with the ones the status reaches, so the US is kept;
    //  - it isn't known: save the résumé's countries only when one is where they live, as they are.
    //    Otherwise save none, so their rights stay unknown, and a posting that can't sponsor reads
    //    "check", not "ok", until they say what they hold.
    // A list they saved is never touched, nor are their answers country by country, even with no
    // country they can work in: `mergeResume` fills an empty list, so both are put back.
    const fromResume = cleanCountryCodes(extracted.profile?.location?.work_countries);
    const alreadySaved = cleanCountryCodes(before?.location?.work_countries);
    const answers = before?.location;
    let profileToSave = mergedProfile;
    if (Array.isArray(answers?.sponsor_countries)) {
      const { work_countries = [], sponsor_countries } = answers;
      const location = { ...(mergedProfile.location as Record<string, unknown>), work_countries, sponsor_countries };
      profileToSave = { ...mergedProfile, location };
    } else if (fromResume.length > 0 && alreadySaved.length === 0) {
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

    // The AI call above can outlast a delete of this account: nothing is left to save to then.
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
    const [profile, cv] = await Promise.all([
      safe(() => getProfile(userId)),
      safe(() => getCV(userId)),
    ]);

    // The résumé may have set the visa status or country: bring each job's stored
    // status in line. This never fails the request.
    await rejudgeAfterProfileSave(userId, profile, cv);

    const changed = !sameDetails(currentProfile, profile) || !sameDetails(currentCv, cv);
    return NextResponse.json({ profile, cv, changed, ok: true });
  } catch (err) {
    if (err instanceof UnreadableResumeError) {
      return NextResponse.json({ error: err.message }, { status: 422 });
    }
    return serverError(
      "[resume/extract] POST",
      err,
      "We couldn't read this résumé just now. Try again in a minute, or fill in your profile by hand.",
    );
  }
}
