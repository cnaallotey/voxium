import type { NextRequest } from "next/server";
import { isEmail, issueToken, normalEmail, withinLimit } from "@/lib/accounts";
import { toPage } from "@/lib/auth-routes";
import { getEnv } from "@/lib/env";
import { sendMail } from "@/lib/mail";
import { isWorkspace, openOwnedOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { isRole, MAX_MEMBERS, memberCount, removeMember, revokeInvites, setMemberRole } from "@/lib/workspaces";

export const dynamic = "force-dynamic";

/** An Owner of a workspace invites people by email, takes an invitation back, changes a member's role or removes them. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, "/dashboard", { error: "That request did not come from Voxium." });
  const open = await openOwnedOrg((await params).id);
  if (!open || !isWorkspace(open.org)) return toPage(env, "/dashboard", { error: "Only an Owner of the workspace can change its people." });
  const { user, org } = open;
  const page = `/orgs/${org.id}`;
  const fields = await readForm(req);
  if (!fields) return toPage(env, page, { error: "The form was too large." });
  const text = (k: string) => (fields.find(([n]) => n === k)?.[1] ?? "").trim();
  const action = text("action");
  const role = text("role");

  if (action === "invite") {
    const email = normalEmail(text("email"));
    if (!isEmail(email)) return toPage(env, page, { error: "Enter a valid email address." });
    if (!isRole(role)) return toPage(env, page, { error: "Choose a role." });
    if ((await memberCount(env.DB, org.id)) >= MAX_MEMBERS) return toPage(env, page, { error: `A workspace has at most ${MAX_MEMBERS} people.` });
    if (!(await withinLimit(env.DB, `invite:org:${org.id}`, 50, 60 * 24))) return toPage(env, page, { error: "That is as many invitations as can be sent today." });
    await revokeInvites(env.DB, org.id, email);
    const token = await issueToken(env.DB, { purpose: "invite", email, org_id: org.id, role, created_by: user.id });
    const sent = await sendMail(env, {
      to: email,
      subject: `Join ${org.account_login} on Voxium`,
      text: [
        `${user.name ?? user.login} invited you to the workspace ${org.account_login} on Voxium, as ${role.replace("_", " ")}.`,
        "",
        `${env.APP_URL}/invite?token=${token}`,
        "",
        "Sign in or sign up with this address to accept. The link works once, within 7 days.",
      ].join("\n"),
    });
    await audit(env.DB, org.id, user.id, "member_invited", `${email} as ${role}`);
    return sent ? toPage(env, page) : toPage(env, page, { error: "The invitation could not be emailed. Check the email settings of this Voxium." });
  }
  if (action === "revoke") {
    await revokeInvites(env.DB, org.id, normalEmail(text("email")));
    await audit(env.DB, org.id, user.id, "invite_revoked", normalEmail(text("email")));
    return toPage(env, page);
  }
  const target = Number(text("user"));
  if (!Number.isInteger(target)) return toPage(env, page, { error: "Unknown person." });
  if (action === "role") {
    if (!isRole(role)) return toPage(env, page, { error: "Choose a role." });
    if (!(await setMemberRole(env.DB, org.id, target, role))) return toPage(env, page, { error: "A workspace keeps at least one Owner." });
    await audit(env.DB, org.id, user.id, "role_changed", `user ${target} to ${role}`);
    return toPage(env, page);
  }
  if (action === "remove") {
    if (!(await removeMember(env.DB, org.id, target, target === user.id))) return toPage(env, page, { error: "A workspace keeps at least one Owner." });
    await audit(env.DB, org.id, user.id, "member_removed", `user ${target}`);
    return toPage(env, target === user.id ? "/dashboard" : page);
  }
  return toPage(env, page, { error: "Unknown action." });
}
