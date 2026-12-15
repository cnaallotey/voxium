import type { NextRequest } from "next/server";
import { passwordHash, passwordProblem, setPassword, signInMethods, unlinkIdentity, verifyPassword, withinLimit } from "@/lib/accounts";
import { toPage } from "@/lib/auth-routes";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { fromThisSite } from "@/lib/same-origin";
import { ONLY_SSO, personal } from "@/lib/session-access";
import { readForm } from "@/lib/setup";
import { signedIn } from "@/lib/start-session";
import { unlinkSso } from "@/lib/sso-store";
import { audit, getUser } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Your ways of signing in: set or change the password, or unlink GitLab or Google, never the last way in. */
export async function POST(req: NextRequest) {
  const env = getEnv();
  const page = "/settings";
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, page, { error: "That request did not come from Voxium." });
  const user = await currentUser();
  if (!user) return toPage(env, "/signin");
  if (!personal(user)) return toPage(env, page, { error: ONLY_SSO });
  const fields = await readForm(req);
  const text = (k: string) => fields?.find(([n]) => n === k)?.[1] ?? "";
  const action = text("action");

  if (action === "password") {
    const had = await passwordHash(env.DB, user.id);
    if (had) {
      if (!(await withinLimit(env.DB, `password-change:${user.id}`, 10, 15))) return toPage(env, page, { error: "Too many attempts. Wait 15 minutes." });
      if (!(await verifyPassword(text("current"), had))) return toPage(env, page, { error: "Your current password is not right." });
    } else if (user.email_verified !== 1) {
      return toPage(env, page, { error: "A password needs a verified email address on the account." });
    }
    const problem = passwordProblem(text("password"), user.email);
    if (problem) return toPage(env, page, { error: problem });
    await setPassword(env.DB, user.id, text("password"));
    // Every other session ends; this one goes on with the new version.
    return signedIn(env, (await getUser(env.DB, user.id))!, `${page}#signin`, user.access);
  }
  if (action === "unlink") {
    const provider = text("provider");
    if (provider !== "gitlab" && provider !== "google") return toPage(env, page, { error: "That cannot be unlinked here." });
    const methods = await signInMethods(env.DB, user);
    if (methods.filter((m) => m !== provider).length === 0) return toPage(env, page, { error: "That is your only way to sign in. Add another first." });
    await unlinkIdentity(env.DB, user.id, provider);
    return toPage(env, `${page}#signin`);
  }
  if (action === "unlink_sso") {
    const org = Number(text("org"));
    if (Number.isInteger(org) && (await unlinkSso(env.DB, org, user.id))) await audit(env.DB, org, user.id, "sso_unlinked");
    return toPage(env, `${page}#signin`);
  }
  return toPage(env, page, { error: "Unknown action." });
}
