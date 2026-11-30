import { AuthCard } from "@/components/auth";

import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";
export const metadata = pageMeta({ title: "Check your email", description: "Check your email to continue.", path: "/check-email", image: "default", index: false });

export default async function CheckEmail({ searchParams }: { searchParams: Promise<{ for?: string }> }) {
  const reset = (await searchParams).for === "reset";
  return (
    <AuthCard
      title="Check your email"
      lead={
        reset
          ? "If an account uses that address, we sent it a link to set a new password. It works once, within an hour."
          : "We sent a link to confirm your address. Open it in this browser to finish signing up: it works once, within 24 hours."
      }
    >
      <p className="mk-auth-foot">
        Nothing arrived? Look in your spam folder, or <a href={reset ? "/forgot" : "/signin"}>try again</a>.
      </p>
    </AuthCard>
  );
}
