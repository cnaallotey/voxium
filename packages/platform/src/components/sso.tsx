import { cookies } from "next/headers";
import { getEnv } from "@/lib/env";
import { hasProof, personal } from "@/lib/session-access";
import { SSO_NEXT } from "@/lib/sso";
import { getSso, ssoOrgsOf } from "@/lib/sso-store";
import { getOrg, type UserRow } from "@/lib/store";
import { Notice } from "./ui";

/** The button that goes to an organization's own provider, for someone signed in. */
export function SsoButton({ orgId, label, className }: { orgId: number; label: string; className?: string }) {
  return (
    <form method="post" action="/api/auth/sso" className="inline-form">
      <input type="hidden" name="org" value={orgId} />
      <button type="submit" className={className}>
        {label}
      </button>
    </form>
  );
}

/** The organization someone was connecting to when they had to sign in their own way first, if it still has its sign-on. */
export async function pendingSso(): Promise<{ id: number; name: string } | null> {
  let id: number;
  try {
    id = Number((await cookies()).get(SSO_NEXT)?.value);
  } catch {
    // No request to read a cookie from.
    return null;
  }
  if (!Number.isInteger(id) || id <= 0) return null;
  const db = getEnv().DB;
  const org = (await getSso(db, id))?.enabled ? await getOrg(db, id) : null;
  return org && { id: org.id, name: org.account_login };
}

/**
 * For the pages someone lands on after signing in: the organizations that stay shut until they go through its own
 * sign-on, and the one they were connecting to.
 */
export async function SsoNotices({ user }: { user: UserRow }) {
  if (!personal(user)) return null;
  const shut = (await ssoOrgsOf(getEnv().DB, user.id)).filter((o) => o.required && !hasProof(user, o.org_id));
  const next = await pendingSso();
  const connect = next && !hasProof(user, next.id) && !shut.some((o) => o.org_id === next.id) ? next : null;
  return (
    <>
      {shut.map((o) => (
        <Notice tone="warn" key={o.org_id}>
          <strong>{o.account_login}</strong> opens only after its own sign-in. <SsoButton orgId={o.org_id} label={`Sign in with ${o.account_login}`} />
          {o.role === "owner" && (
            <>
              {" "}
              <a href={`/orgs/${o.org_id}/sso`}>Does it not work?</a>
            </>
          )}
        </Notice>
      ))}
      {connect && (
        <Notice tone="info">
          Connect your company account at <strong>{connect.name}</strong>, so that it signs you in from now on.{" "}
          <SsoButton orgId={connect.id} label="Connect it" />
        </Notice>
      )}
    </>
  );
}
