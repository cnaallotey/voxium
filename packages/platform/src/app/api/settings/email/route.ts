import type { NextRequest } from "next/server";
import { getUserByEmail, isEmail, normalEmail, passwordHash, verifyPassword, withinLimit } from "@/lib/accounts";
import { sendAddressChange, toPage } from "@/lib/auth-routes";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { fromThisSite } from "@/lib/same-origin";
import { ONLY_SSO, personal } from "@/lib/session-access";
import { readForm } from "@/lib/setup";

export const dynamic = "force-dynamic";

/**
 * Change your email address, or add one. The new address gets a link to confirm it; until then the old one stays. An
 * account with a password confirms it first. The answer is the same whether another account uses the address or not:
 * the link then does not take it.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  const page = "/settings";
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, page, { error: "That request did not come from Voxium." });
  const user = await currentUser();
  if (!user) return toPage(env, "/signin");
  if (!personal(user)) return toPage(env, page, { error: ONLY_SSO });
  const fields = await readForm(req);
  const text = (k: string) => fields?.find(([n]) => n === k)?.[1] ?? "";
  const email = normalEmail(text("email"));
  if (!isEmail(email)) return toPage(env, page, { error: "Enter a valid email address." });
  if (email === user.email && user.email_verified === 1) return toPage(env, page, { error: "That is your address already." });
  if (!(await withinLimit(env.DB, `email-change:${user.id}`, 5, 60))) return toPage(env, page, { error: "Too many changes. Try again in an hour." });
  const hash = await passwordHash(env.DB, user.id);
  if (hash && !(await verifyPassword(text("password"), hash))) return toPage(env, page, { error: "Your password is not right." });
  if (!(await getUserByEmail(env.DB, email))) await sendAddressChange(env, user, email);
  return toPage(env, `${page}#email`, { sent: email });
}
