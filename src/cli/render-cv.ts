#!/usr/bin/env node
/**
 * career-ops render-cv — make the PDF of an approved tailored résumé.
 *
 * The worker runs this for a queued `render-cv` job, with CAREER_OPS_TARGET set
 * to the application's id. It checks the approved draft against the CV once
 * more, fills the résumé template, prints it with headless Chromium on the
 * job's country's paper size (else the profile's) and stores it at
 * cv/<userId>/<applicationId>.pdf. The run itself lives in `runRenderCv`
 * (src/lib/tailor-run.ts); this CLI wires in the stores, the PDF maker and
 * object storage.
 *
 * Usage: career-ops-render-cv --application <id>   (or CAREER_OPS_TARGET=<id>)
 */
import "dotenv/config";

import { getCV } from "../lib/cv-store.js";
import { closeDb } from "../lib/db.js";
import { loadEnv } from "../lib/env.js";
import { log } from "../lib/logger.js";
import { uploadCvPdf } from "../lib/minio.js";
import { resolveOwnerUserId } from "../lib/owner.js";
import { generatePdf } from "../lib/pdf.js";
import { readTarget } from "../lib/pipeline-commands.js";
import { getProfile } from "../lib/profile-store.js";
import { runRenderCv } from "../lib/tailor-run.js";
import {
  getApplicationLocation,
  getTailoredResume,
  markTailorFailed,
  markTailorReady,
} from "../lib/tailored-resume-store.js";

async function main(): Promise<void> {
  loadEnv();

  const applicationId = readTarget(process.argv.slice(2), process.env);
  if (!applicationId) {
    log.error("❌ Needs an application id: --application <id> or CAREER_OPS_TARGET");
    process.exitCode = 1;
    return;
  }

  const userId = await resolveOwnerUserId();
  log.info(`🖨️  Making the résumé PDF for application ${applicationId}`);

  const outcome = await runRenderCv(userId, applicationId, {
    loadTailoredResume: getTailoredResume,
    // Consistent: a CV saved moments ago must be seen, or a stale draft could pass the check.
    loadCv: (u) => getCV(u, { consistent: true }),
    loadProfile: (u) => getProfile(u),
    loadJobLocation: getApplicationLocation,
    makePdf: (html, format) => generatePdf({ html, format }).then((result) => result.buffer),
    uploadPdf: uploadCvPdf,
    markReady: markTailorReady,
    markFailed: (u, a, error) => markTailorFailed(u, a, error, "rendering"),
    log: log.info,
  });

  if (outcome.ok) {
    log.info("✅ The PDF is ready to download.");
  } else {
    log.error(`❌ ${outcome.error}`);
    process.exitCode = 1;
  }
}

main()
  // Release DB connections so the process exits now (see closeDb).
  .then(closeDb)
  .catch((err: unknown) => {
    log.error(`❌ Fatal: ${(err as Error).message}`);
    process.exit(1);
  });
