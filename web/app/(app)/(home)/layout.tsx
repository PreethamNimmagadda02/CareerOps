import { redirect } from "next/navigation";

import { signedInUser } from "@/lib/signed-in-user";

/**
 * The gate to the command center: reachable once the user has finished onboarding ONCE.
 *
 * It is a persisted, one-way marker (`User.onboardedAt`), NOT the live pipeline state.
 * Onboarding and normal usage are fully separate: after the flow is done we never route back into
 * it, so running fresh scans/evaluates from the dashboard (which transiently leaves roles
 * unevaluated) can't bounce the user back.
 *
 * A layout, because `loading.tsx` beside it covers the page: a redirect from there would come
 * after the placeholder instead of in its place.
 */
export default async function HomeLayout({ children }: { children: React.ReactNode }) {
  const user = await signedInUser();
  // The middleware already sends visitors without a session to /login, so null here means the
  // session names a deleted account, and /login would bounce back. Auth.js's sign-out page clears it.
  if (!user) redirect("/api/auth/signout");
  if (!user.onboardedAt) redirect("/onboarding");
  return children;
}
