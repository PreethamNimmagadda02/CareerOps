import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { KeptPage } from "@/components/kept-pages";
import { ProfileView, type AccountData } from "@/components/profile-view";
import { readAccountData } from "@/lib/account-data";
import { signedInUser } from "@/lib/signed-in-user";

export const metadata: Metadata = {
  title: "Profile",
};

export default async function ProfilePage() {
  const user = await signedInUser();
  if (!user) redirect("/api/auth/signout");
  // Once the user is set up, the signed-in layout has the profile, and keeps it while the pipeline
  // is open. Until then the steps of setting up change it, so each visit reads it anew.
  if (user.onboardedAt) return <KeptPage path="/profile" />;
  return <ProfileView initial={(await readAccountData(user.id)) as AccountData} />;
}
