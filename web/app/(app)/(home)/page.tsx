import { cookies } from "next/headers";
import { after } from "next/server";

import { Dashboard } from "@/components/dashboard";
import { judgeSampleJob, readDashboardData } from "@/lib/page-data";
import { SEEN_SCORE_COOKIE, seenScoreFrom } from "@/lib/seen-score";
import { signedInUser } from "@/lib/signed-in-user";
import { wakeWorker } from "@/lib/wake-worker";
import { WARM_UP_USER } from "@/lib/warm-up-user";
import { touchLastActive } from "../../../../src/lib/alerts";

/** The command center, with the user's jobs in it. The layout beside it lets only the onboarded in. */
export default async function Home() {
  const user = await signedInUser();
  if (!user) return null;

  if (user.id === WARM_UP_USER.id) judgeSampleJob();

  // Once the page is out, so they add no wait, and neither can fail the page.
  after(() => wakeWorker(user.id));
  after(() =>
    touchLastActive(user.id, new Date()).catch((err) => {
      console.error(
        `[alerts] could not record activity for user ${user.id}:`,
        err instanceof Error ? err.message : "unknown error",
      );
    }),
  );

  const [initial, stored] = await Promise.all([readDashboardData(user.id), cookies()]);
  const seenScore = seenScoreFrom(stored.get(SEEN_SCORE_COOKIE)?.value);
  return <Dashboard name={user.name} seenScore={seenScore} initial={initial} />;
}
