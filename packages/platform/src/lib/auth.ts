import { cookies } from "next/headers";
import { getEnv } from "./env";
import { readSessionToken, SESSION_COOKIE } from "./session";
import { getUser, type UserRow } from "./store";

export async function currentUser(): Promise<UserRow | null> {
  const env = getEnv();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(env.SESSION_SECRET, token);
  if (!session) return null;
  const user = await getUser(env.DB, session.uid);
  // A session from before the password changed no longer counts.
  return user && !user.suspended_at && (session.sv ?? 0) === (user.session_version ?? 0) ? user : null;
}
