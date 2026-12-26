import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { requireUserId } from "@/lib/session";
import { hasCompletedOnboarding } from "@/lib/onboarding";
import { Dashboard } from "@/components/dashboard";

/**
 * The command center — reachable once the user has finished onboarding ONCE.
 *
 * The gate is a persisted, one-way marker (`User.onboardedAt`), NOT the live
 * pipeline state. Onboarding and normal usage are fully separate: after the
 * flow is done we never route back into it, so running fresh scans/evaluates
 * from the dashboard (which transiently leaves roles unevaluated) can't bounce
 * the user back. This runs server-side before render, so the gate can't be
 * bypassed by refreshing, deep-linking, or client-side navigation.
 */
export default async function Home() {
  const userId = await requireUserId();
  // The middleware already sends visitors without a session to /login, so null here means the
  // session names a deleted account, and /login would bounce back. Auth.js's sign-out page clears it.
  if (!userId) redirect("/api/auth/signout");

  if (!(await hasCompletedOnboarding(userId))) redirect("/onboarding");

  // The greeting's name comes with the page, so it never pops in after the heading.
  const firstName = (await auth())?.user?.name?.trim().split(/\s+/)[0] || null;

  return <Dashboard firstName={firstName} />;
}
