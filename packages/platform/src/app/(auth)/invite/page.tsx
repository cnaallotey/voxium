import { AuthCard } from "@/components/auth";
import { peekToken } from "@/lib/accounts";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { personal } from "@/lib/session-access";
import { getOrg } from "@/lib/store";

import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";
export const metadata = pageMeta({ title: "Invitation", description: "An invitation to a Voxium workspace.", path: "/invite", image: "default", index: false });

/** An invitation to a workspace: who it is for, and the button to accept it, signed in with that address. */
export default async function Invite({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const env = getEnv();
  const { token, error } = await searchParams;
  const t = typeof token === "string" ? await peekToken(env.DB, token, "invite") : null;
  const org = t?.org_id ? await getOrg(env.DB, t.org_id) : null;
  if (!t || !org) {
    return (
      <AuthCard title="Invitation" error="This invitation has run out, was taken back or was used already. Ask for a new one.">
        <p className="mk-auth-foot"><a href="/signin">Sign in</a></p>
      </AuthCard>
    );
  }
  const user = await currentUser();
  return (
    <AuthCard
      title={`Join ${org.account_login}`}
      lead={<>You are invited to this workspace on Voxium as {t.role?.replace("_", " ")}. The invitation is for {t.email}.</>}
      error={error}
    >
      {user ? (
        <>
          {user.email !== t.email || user.email_verified !== 1 ? (
            <p className="mk-auth-foot">
              You are signed in as {(personal(user) && user.email) || user.login}. To accept, sign out and sign in with {t.email}, or add that address in your{" "}
              <a href="/settings#email">account settings</a> and confirm it.
            </p>
          ) : null}
          <form method="post" action="/api/invites/accept" className="mk-auth-form">
            <input type="hidden" name="token" value={token} />
            <button type="submit" className="mk-btn mk-btn-light">Accept the invitation</button>
          </form>
        </>
      ) : (
        <div className="mk-auth-form">
          <a className="mk-btn mk-btn-light" href={`/api/invites/hold?to=signup&token=${encodeURIComponent(token!)}`}>
            Create an account with {t.email}
          </a>
          <a className="mk-btn mk-btn-dark" href={`/api/invites/hold?to=signin&token=${encodeURIComponent(token!)}`}>
            I have an account
          </a>
          <p className="mk-auth-foot">After you sign in, you come back here to accept.</p>
        </div>
      )}
    </AuthCard>
  );
}
