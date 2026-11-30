import { AuthCard } from "@/components/auth";
import { SignOutButton } from "@/components/sign-out";

import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";
export const metadata = pageMeta({ title: "Sign out", description: "Sign out of Voxium.", path: "/signout", image: "default", index: false });

export default async function SignOut({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <AuthCard title="Sign out" lead="This ends your session here and on every other device." error={error}>
      <SignOutButton className="mk-btn mk-btn-light" />
      <p className="mk-auth-foot">
        <a href="/dashboard">Stay signed in</a>
      </p>
    </AuthCard>
  );
}
