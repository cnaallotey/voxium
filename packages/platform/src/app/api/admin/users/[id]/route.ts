import type { NextRequest } from "next/server";
import { issueToken, markVerified } from "@/lib/accounts";
import { adminAudit, adminUser, currentAdmin, isAdmin, soleOwnerOf } from "@/lib/admin";
import { sendVerification, toPage } from "@/lib/auth-routes";
import { getEnv } from "@/lib/env";
import { sendMail } from "@/lib/mail";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { removeMember } from "@/lib/workspaces";

export const dynamic = "force-dynamic";

/**
 * What an admin does to an account: suspend it or lift that, end its sessions, send it a verification or reset link,
 * mark its address verified, take it out of a workspace, or delete it. Every action is in the admin log. An admin cannot
 * do the drastic ones to themselves or to another admin.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, "/admin", { error: "That request did not come from Voxium." });
  const ctx = await currentAdmin();
  if (!ctx) return toPage(env, "/dashboard");
  const { admin } = ctx;
  const id = Number((await params).id);
  const target = Number.isInteger(id) ? await adminUser(env.DB, id) : null;
  if (!target) return toPage(env, "/admin/users", { error: "No such account." });
  const page = `/admin/users/${target.id}`;
  const fields = await readForm(req);
  const text = (k: string) => (fields?.find(([n]) => n === k)?.[1] ?? "").trim();
  const action = text("action");
  const protectedTarget = target.id === admin.id || isAdmin(env, target);
  const done = async (what: string, detail?: string, to = page) => {
    await adminAudit(env.DB, admin, what, target.id, detail);
    return toPage(env, to, { done: what });
  };

  switch (action) {
    case "suspend": {
      if (protectedTarget) return toPage(env, page, { error: "An admin cannot suspend themselves or another admin." });
      const reason = text("reason").slice(0, 300);
      if (reason.length < 3) return toPage(env, page, { error: "Say why the account is suspended." });
      // Its sessions end too: a raised session version, on top of the suspension the session check reads.
      await env.DB.prepare("UPDATE users SET suspended_at = datetime('now'), suspended_reason = ?, session_version = session_version + 1 WHERE id = ?").bind(reason, target.id).run();
      return done("suspended", reason);
    }
    case "unsuspend":
      await env.DB.prepare("UPDATE users SET suspended_at = NULL, suspended_reason = NULL WHERE id = ?").bind(target.id).run();
      return done("unsuspended");
    case "signout":
      if (target.id === admin.id) return toPage(env, page, { error: "Sign yourself out from your account settings." });
      await env.DB.prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").bind(target.id).run();
      return done("signed_out");
    case "resend_verification":
      if (!target.email || target.email_verified === 1) return toPage(env, page, { error: "The account has no address waiting to be verified." });
      await sendVerification(env, target, target.email);
      return done("verification_sent", target.email);
    case "verify_email":
      if (!target.email) return toPage(env, page, { error: "The account has no email address." });
      await markVerified(env.DB, target.id, target.email);
      return done("email_verified", target.email);
    case "send_reset": {
      if (!target.email || target.email_verified !== 1) return toPage(env, page, { error: "A reset link needs a verified address." });
      const token = await issueToken(env.DB, { purpose: "reset", email: target.email, user_id: target.id });
      await sendMail(env, {
        to: target.email,
        subject: "Set a new Voxium password",
        text: `An operator of Voxium sent you a link to set a new password:\n\n${env.APP_URL}/reset?token=${token}\n\nIt works once, within an hour, and signs you out everywhere else.`,
      });
      return done("reset_sent", target.email);
    }
    case "remove_membership": {
      const org = Number(text("org"));
      const row = await env.DB.prepare("SELECT o.account_login, o.account_type, m.role FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? AND m.org_id = ?")
        .bind(target.id, org)
        .first<{ account_login: string; account_type: string; role: string }>();
      if (!row) return toPage(env, page, { error: "Not a member of that organization." });
      if (row.account_type !== "Workspace") return toPage(env, page, { error: "GitHub decides who is in a GitHub organization; remove them there." });
      if (row.role === "owner" && (await soleOwnerOf(env.DB, target.id)).includes(row.account_login)) return toPage(env, page, { error: "They are its only Owner. Make someone else Owner first." });
      if (!(await removeMember(env.DB, org, target.id))) return toPage(env, page, { error: "They could not be removed. Try again." });
      return done("membership_removed", row.account_login);
    }
    case "delete": {
      if (protectedTarget) return toPage(env, page, { error: "An admin cannot delete themselves or another admin." });
      const confirm = text("confirm").toLowerCase();
      if (!confirm || (confirm !== (target.email ?? "").toLowerCase() && confirm !== target.login.toLowerCase())) {
        return toPage(env, page, { error: "Type the account's email address or login to confirm." });
      }
      const sole = await soleOwnerOf(env.DB, target.id);
      if (sole.length) return toPage(env, page, { error: `They are the only Owner of ${sole.join(", ")}. Make someone else Owner first.` });
      await adminAudit(env.DB, admin, "deleted", target.id, `${target.email ?? ""} ${target.login}`.trim());
      await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(target.id).run();
      return toPage(env, "/admin/users", { done: "deleted" });
    }
    default:
      return toPage(env, page, { error: "Unknown action." });
  }
}
