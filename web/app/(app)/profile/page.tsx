import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ProfileView, type AccountData } from "@/components/profile-view";
import { readAccountData } from "@/lib/account-data";
import { signedInUser } from "@/lib/signed-in-user";

export const metadata: Metadata = {
  title: "Profile",
};

export default async function ProfilePage() {
  const user = await signedInUser();
  if (!user) redirect("/api/auth/signout");
  return <ProfileView initial={(await readAccountData(user.id)) as AccountData} />;
}
