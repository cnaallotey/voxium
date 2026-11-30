import { AuthCard } from "@/components/auth";
import { MIN_PASSWORD } from "@/lib/accounts";

import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";
export const metadata = pageMeta({ title: "Set a new password", description: "Set a new Voxium password.", path: "/reset", image: "default", index: false });

export default async function Reset({ searchParams }: { searchParams: Promise<{ token?: string; error?: string; for?: string }> }) {
  const { token, error, for: purpose } = await searchParams;
  // From a sign-up link opened in another browser than the one that signed up: the password is chosen here.
  const verifying = purpose === "verify";
  return (
    <AuthCard
      title={verifying ? "Choose your password" : "Set a new password"}
      lead={verifying ? "This link was opened in another browser than the one that signed up. Choose the password for this account to confirm your address. Any password set before stops working." : "This signs you out everywhere else."}
      error={error}
    >
      <form method="post" action="/api/auth/reset" className="mk-auth-form">
        <input type="hidden" name="token" value={typeof token === "string" ? token.slice(0, 100) : ""} />
        <label>
          <span>
            New password <span className="mk-auth-opt">(at least {MIN_PASSWORD} characters)</span>
          </span>
          <input type="password" name="password" required minLength={MIN_PASSWORD} maxLength={200} autoComplete="new-password" />
        </label>
        <button type="submit" className="mk-btn mk-btn-light">Set password</button>
      </form>
    </AuthCard>
  );
}
