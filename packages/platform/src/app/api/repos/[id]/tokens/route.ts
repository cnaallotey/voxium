import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { createToken, MAX_TOKEN_DAYS, MAX_TOKENS, revokeToken } from "@/lib/api-tokens";
import { getEnv } from "@/lib/env";
import { openRepo } from "@/lib/open-repo";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { needPlan } from "@/lib/billing";
import { THEME_COOKIE, themeOf, type Theme } from "@/lib/theme";

export const dynamic = "force-dynamic";

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The page that shows a new token, once. It is not cached and not in the address bar, so it is not in any history. */
function shown(token: string, repoName: string, back: string, expires: string, theme: Theme): Response {
  // The colour scheme the theme switch chose, or both so the device decides; light-dark() follows it.
  const scheme = theme === "system" ? "light dark" : theme;
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>New token · Voxium</title>
<meta name="color-scheme" content="${scheme}">
<style>:root{color-scheme:${scheme}}
body{font:15px/1.6 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 20px;color:light-dark(#0b0b0a,#f3f2ef);background:light-dark(#f6f5f2,#070707)}
code{display:block;padding:12px 14px;background:light-dark(#fff,#151515);border:1px solid light-dark(#ddd,#333);border-radius:10px;font:13px ui-monospace,monospace;word-break:break-all;user-select:all}
a{color:inherit}</style></head><body>
<h1>Your new token</h1>
<p>For <strong>${escape(repoName)}</strong>, to send what coding agents did with <code style="display:inline;padding:1px 6px">voxium report</code>. It runs out on ${escape(expires)}.</p>
<code>${escape(token)}</code>
<p><strong>Copy it now.</strong> Voxium keeps only a hash of it, so it cannot show it again. Store it as a secret, such as <code style="display:inline;padding:1px 6px">VOXIUM_TOKEN</code>.</p>
<p>It can only report agent sessions for this repository. It cannot read code, change rules or approve anything.</p>
<p><a href="${escape(back)}">Back to the repository</a></p>
</body></html>`;
  return new NextResponse(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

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
    return shown(made.token, repo.full_name, `/repos/${repo.id}/settings#tokens`, made.row.expires_at.slice(0, 10), themeOf(new RegExp(`(?:^|;\\s*)${THEME_COOKIE}=([^;]*)`).exec(req.headers.get("cookie") ?? "")?.[1]));
  }
  if (value("action") === "revoke") {
    const id = Number(value("token"));
    if (!Number.isInteger(id) || !(await revokeToken(env.DB, repo.id, id))) return back(page, "That token was not found.");
    await audit(env.DB, org.id, user.id, "token_revoked", `${repo.full_name}: token ${id}`);
    return back(page);
  }
  return back(page, "Unknown action.");
}
