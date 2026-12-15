import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { createToken, MAX_TOKEN_DAYS, MAX_TOKENS, revokeToken } from "@/lib/api-tokens";
import { getEnv } from "@/lib/env";
import { openRepo } from "@/lib/open-repo";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { needPlan } from "@/lib/billing";
import { escapeHtml, shownOnce } from "@/lib/shown-once";

export const dynamic = "force-dynamic";

const CODE = 'style="display:inline;padding:1px 6px"';

/** Create or revoke the tokens of a repository. For an Owner or Team Leader with write access, confirmed with GitHub now. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const open = await openRepo((await params).id);
  if (!open) return back("/dashboard", "Repository not found.");
  const { user, org, repo, role, level, token } = open;
  const page = `/repos/${repo.id}/settings#tokens`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const value = (k: string) => fields.find(([name]) => name === k)?.[1] ?? "";
  try {
    if (!canManage(resolveRole(await githubStanding(token, org, user), role)) || level === "read") {
      return back(page, "Only an Owner or Team Leader with write access can manage the tokens of this repository.");
    }
  } catch {
    return back(page, "GitHub could not confirm your role. Try again.");
  }

  if (value("action") === "create") {
    const name = value("name").replace(/[\s\p{C}\p{Z}]+/gu, " ").trim();
    if (name.length < 2 || name.length > 60) return back(page, "Name the token in 2 to 60 characters, such as where it is used.");
    const days = Number(value("days"));
    if (![30, 90, 365].includes(days) || days > MAX_TOKEN_DAYS) return back(page, "Choose how long the token lives.");
    const mcp = value("mcp") === "on";
    const why = mcp ? await needPlan(env, org.id, "team", "The hosted MCP server") : null;
    if (why) return back(page, why);
    const made = await createToken(env.DB, { repo_id: repo.id, name, days, created_by: user.id, mcp });
    if (!made) return back(page, `This repository has ${MAX_TOKENS} tokens already. Revoke one first.`);
    await audit(env.DB, org.id, user.id, "token_created", `${repo.full_name}: ${name} (${made.row.prefix}…)${mcp ? ", with the hosted MCP server" : ""}`);
    return shownOnce(req, {
      title: "Your new token",
      secret: made.token,
      intro: `For <strong>${escapeHtml(repo.full_name)}</strong>, to send what coding agents did with <code ${CODE}>voxium report</code>. It runs out on ${escapeHtml(made.row.expires_at.slice(0, 10))}.`,
      keep: `Voxium keeps only a hash of it, so it cannot show it again. Store it as a secret, such as <code ${CODE}>VOXIUM_TOKEN</code>.`,
      scope: "It can only report agent sessions for this repository. It cannot read code, change rules or approve anything.",
      back: `/repos/${repo.id}/settings#tokens`,
      backLabel: "Back to the repository",
    });
  }
  if (value("action") === "revoke") {
    const id = Number(value("token"));
    if (!Number.isInteger(id) || !(await revokeToken(env.DB, repo.id, id))) return back(page, "That token was not found.");
    await audit(env.DB, org.id, user.id, "token_revoked", `${repo.full_name}: token ${id}`);
    return back(page);
  }
  return back(page, "Unknown action.");
}
