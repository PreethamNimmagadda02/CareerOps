import { after } from "next/server";

import { KeptPage } from "@/components/kept-pages";
import { judgeSampleJob } from "@/lib/page-data";
import { signedInUser } from "@/lib/signed-in-user";
import { wakeWorker } from "@/lib/wake-worker";
import { WARM_UP_USER } from "@/lib/warm-up-user";
import { touchLastActive } from "../../../../src/lib/alerts";

/**
 * The command center's address. The command center itself, with the user's jobs in it, is in the
 * signed-in layout, where it stays while the profile is open. The layout beside this lets only the
 * onboarded in.
 */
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

  return <KeptPage path="/" />;
}
