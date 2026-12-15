import { NextResponse, type NextRequest } from "next/server";
import { MAX_TOKEN_DAYS } from "@/lib/api-tokens";
import { needPlan } from "@/lib/billing";
import { getEnv } from "@/lib/env";
import { openOwnedOrg } from "@/lib/open-org";
import { createOrgToken, MAX_ORG_TOKENS, MAX_TOKEN_REPOS, ownRepos, revokeOrgToken, type TokenRepo } from "@/lib/org-tokens";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { escapeHtml, shownOnce } from "@/lib/shown-once";
import { audit } from "@/lib/store";
import { parseRepoRef } from "@/lib/webhook-payloads";

export const dynamic = "force-dynamic";

/** An Owner, confirmed with GitHub now, makes or revokes a token of the public API. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const open = await openOwnedOrg((await params).id);
  if (!open) return back("/dashboard", "Only an Owner of the organization can manage its API tokens.");
  const { user, org } = open;
  const page = `/orgs/${org.id}/settings#api`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const value = (k: string) => fields.find(([name]) => name === k)?.[1] ?? "";

  if (value("action") === "create") {
    const name = value("name").replace(/[\s\p{C}\p{Z}]+/gu, " ").trim();
    if (name.length < 2 || name.length > 60) return back(page, "Name the token in 2 to 60 characters, such as where it is used.");
    const days = Number(value("days"));
    if (![30, 90, 365].includes(days) || days > MAX_TOKEN_DAYS) return back(page, "Choose how long the token lives.");
    const scope = value("scope");
    if (scope !== "all" && scope !== "chosen") return back(page, "Choose which repositories the token may read.");
    let repos: TokenRepo[] | null = null;
    if (scope === "chosen") {
      const asked = [...new Set(fields.filter(([k]) => k === "repo").map(([, v]) => v))];
      if (!asked.length || asked.length > MAX_TOKEN_REPOS) return back(page, `Choose 1 to ${MAX_TOKEN_REPOS} repositories, or all of them.`);
      const parsed = asked.map(parseRepoRef);
      repos = await ownRepos(env.DB, org.id, parsed.filter((r): r is TokenRepo => r !== null));
      if (repos.length !== asked.length) return back(page, "One of those repositories is not this organization's.");
    }
    const why = await needPlan(env, org.id, "team", "The API");
    if (why) return back(page, why);
    const made = await createOrgToken(env.DB, { org_id: org.id, name, days, created_by: user.id, repos });
    if (!made) return back(page, `This organization has ${MAX_ORG_TOKENS} tokens already. Revoke one first.`);
    const reach = repos ? `${repos.length} ${repos.length === 1 ? "repository" : "repositories"}` : "every repository";
    await audit(env.DB, org.id, user.id, "api_token_created", `${name} (${made.row.prefix}…) for ${reach}, until ${made.row.expires_at.slice(0, 10)}`);
    return shownOnce(req, {
      title: "Your new API token",
      secret: made.token,
      intro: `To read ${reach} of <strong>${escapeHtml(org.account_login)}</strong> through the API. It runs out on ${escapeHtml(made.row.expires_at.slice(0, 10))}.`,
      keep: "Voxium keeps only a hash of it, so it cannot show it again. Store it as a secret.",
      scope: 'It can only read. It cannot read code, change rules or approve anything. <a href="/docs/webhooks-api#api">How to use the API</a>',
      back: page,
      backLabel: "Back to the settings",
    });
  }
  if (value("action") === "revoke") {
    const id = Number(value("token"));
    const name = Number.isInteger(id) ? await revokeOrgToken(env.DB, org.id, id) : null;
    if (name === null) return back(page, "That token was not found.");
    await audit(env.DB, org.id, user.id, "api_token_revoked", name);
    return back(page);
  }
  return back(page, "Unknown action.");
}
