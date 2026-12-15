import { cookies } from "next/headers";
import { getEnv } from "./env";
import { readSessionToken, SESSION_COOKIE } from "./session";
import { standingProofs } from "./session-access";
import { getUser, type UserRow } from "./store";

/**
 * Whoever is signed in, with what their session may open (session-access.ts). A session made only by an organization's
 * provider ends when nothing it proved still holds. What changes the account itself asks personal() of this.
 */
export async function currentUser(): Promise<UserRow | null> {
  const env = getEnv();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(env.SESSION_SECRET, token);
  if (!session) return null;
  const user = await getUser(env.DB, session.uid);
  // A session from before the password changed no longer counts.
  if (!user || user.suspended_at || (session.sv ?? 0) !== (user.session_version ?? 0)) return null;
  const proofs = session.sso?.length ? await standingProofs(env.DB, user.id, session.sso) : [];
  if (session.only && !proofs.length) return null;
  return { ...user, access: { only: !!session.only, proofs, exp: session.exp } };
}
