import { AuthCard } from "@/components/auth";
import { pendingSso } from "@/components/sso";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { pageMeta } from "@/lib/seo";
import { hasProof } from "@/lib/session-access";
import { ssoOrgsOf } from "@/lib/sso-store";

export const dynamic = "force-dynamic";
export const metadata = pageMeta({ title: "Single sign-on", description: "Sign in to Voxium with your company's account.", path: "/sso", image: "default", index: false });

/** Signing in with a company's own provider: by work email address, or, signed in already, by organization. */
export default async function Sso({ searchParams }: { searchParams: Promise<{ error?: string; email?: string }> }) {
  const { error, email } = await searchParams;
  const said = typeof error === "string" ? error : undefined;
  const user = await currentUser();
  if (!user) {
    return (
      <AuthCard title="Sign in with your company" lead="Enter your work email address. We will send you to your company's sign-in." error={said}>
        <form method="post" action="/api/auth/sso" className="mk-auth-form">
          <label>
            Work email
            <input type="email" name="email" required autoComplete="email" maxLength={254} defaultValue={typeof email === "string" ? email.slice(0, 254) : undefined} />
          </label>
          <button type="submit" className="mk-btn mk-btn-light">Continue</button>
        </form>
        <p className="mk-auth-foot">
          <a href="/signin">Sign in another way</a>
        </p>
      </AuthCard>
    );
  }
  const orgs = (await ssoOrgsOf(getEnv().DB, user.id)).map((o) => ({ id: o.org_id, name: o.account_login }));
  const next = await pendingSso();
  const open = [...orgs, ...(next && !orgs.some((o) => o.id === next.id) ? [next] : [])].filter((o) => !hasProof(user, o.id));
  return (
    <AuthCard
      title="Your company's sign-in"
      lead={open.length ? <>You are signed in as {user.login}.</> : <>You are signed in as {user.login}. There is nothing more to sign in to.</>}
      error={said}
    >
      {open.map((o) => (
        <form key={o.id} method="post" action="/api/auth/sso" className="mk-auth-form">
          <input type="hidden" name="org" value={o.id} />
          <button type="submit" className="mk-btn mk-btn-light">Sign in with {o.name}</button>
        </form>
      ))}
      <p className="mk-auth-foot">
        <a href="/dashboard">Go to your dashboard</a>
      </p>
    </AuthCard>
  );
}
