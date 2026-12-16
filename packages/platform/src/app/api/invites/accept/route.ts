import type { NextRequest } from "next/server";
import { normalEmail, peekToken, useToken } from "@/lib/accounts";
import { toPage } from "@/lib/auth-routes";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { fromThisSite } from "@/lib/same-origin";
import { hasProof, ONLY_SSO, personal } from "@/lib/session-access";
import { readForm } from "@/lib/setup";
import { audit, type Role } from "@/lib/store";
import { joinWorkspace } from "@/lib/workspaces";
import { INVITE_COOKIE } from "@/lib/start-session";

export const dynamic = "force-dynamic";

/** Accept an invitation, signed in with the very address it was sent to, verified. */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, "/dashboard", { error: "That request did not come from Voxium." });
  const user = await currentUser();
  const fields = await readForm(req);
  const token = fields?.find(([n]) => n === "token")?.[1] ?? "";
  if (!user) return toPage(env, "/signin", { next: `/invite?token=${token}` });
  const peek = await peekToken(env.DB, token, "invite");
  if (!peek?.org_id || !peek.role) return toPage(env, "/dashboard", { error: "That invitation has run out, was taken back or was used already." });
  // A company's provider may say who someone is to that company, never join them to another.
  if (!personal(user) && !hasProof(user, peek.org_id)) return toPage(env, `/invite`, { token, error: ONLY_SSO });
  if (user.email_verified !== 1 || normalEmail(user.email ?? "") !== peek.email) {
    return toPage(env, `/invite`, { token, error: `This invitation is for ${peek.email}. Sign in with that address, verified, to accept it.` });
  }
  const t = await useToken(env.DB, token, "invite");
  if (!t?.org_id) return toPage(env, "/dashboard", { error: "That invitation was used already." });
  await joinWorkspace(env.DB, t.org_id, user.id, t.role as Role);
  await audit(env.DB, t.org_id, user.id, "member_joined", t.role ?? "");
  const res = toPage(env, `/orgs/${t.org_id}/settings`);
  res.cookies.delete(INVITE_COOKIE);
  return res;
}
