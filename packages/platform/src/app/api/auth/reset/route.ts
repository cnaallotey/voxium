import type { NextRequest } from "next/server";
import { markVerified, normalEmail, passwordProblem, setPassword, useToken } from "@/lib/accounts";
import { toPage } from "@/lib/auth-routes";
import { getEnv } from "@/lib/env";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { homeFor, signedIn, INVITE_COOKIE } from "@/lib/start-session";
import { getUser } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Set a new password with a reset link. Every other session and reset link ends; the account's address is verified,
 * since the link reached it. The link must be for the address the account has now, and never changes it.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, "/forgot", { error: "That request did not come from Voxium." });
  const fields = await readForm(req);
  const text = (k: string) => fields?.find(([n]) => n === k)?.[1] ?? "";
  const token = text("token");
  const password = text("password");
  const problem = passwordProblem(password);
  if (problem) return toPage(env, "/reset", { token, error: problem });
  const t = await useToken(env.DB, token, "reset");
  if (!t?.user_id) return toPage(env, "/forgot", { error: "That link has run out or was used already. Ask for a new one." });
  const user = await getUser(env.DB, t.user_id);
  if (!user) return toPage(env, "/signin");
  // A link for an address the account no longer has does nothing, and a reset never changes the address.
  if (!user.email || normalEmail(t.email) !== user.email) return toPage(env, "/forgot", { error: "That link was sent to an address the account no longer has. Ask for a new one." });
  await setPassword(env.DB, user.id, password);
  if (user.email_verified !== 1) await markVerified(env.DB, user.id, user.email);
  return signedIn(env, (await getUser(env.DB, user.id))!, await homeFor(env.DB, user.id, req.cookies.get(INVITE_COOKIE)?.value));
}
