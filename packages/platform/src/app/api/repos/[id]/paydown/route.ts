import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { AI_MODEL, claimCall, claudeCall } from "@/lib/ai";
import { needPlan, reviewAllowance } from "@/lib/billing";
import { readBranch } from "@/lib/change-pr";
import { getEnv } from "@/lib/env";
import { createSetupPr } from "@/lib/github";
import { openRepo } from "@/lib/open-repo";
import { chooseDebt, PAYDOWN_BRANCH, paydownPrBody, planPaydown, readDebt } from "@/lib/paydown";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";

export const dynamic = "force-dynamic";

/** The most rules one form may name. */
const MAX_RULES = 50;

/**
 * Pay down known issues of the chosen rules with AI: Voxium reads the default branch, asks the model for fixes, keeps
 * those its own check confirms and opens one pull request on voxium/pay-down-debt, on top of the commit it read. For an
 * Owner or Team Leader with write access, confirmed with GitHub now, on the Team plan, within the daily caps. The code is
 * read in memory as every check reads it; the chosen files go to the model.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    url.hash = "paydown";
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const open = await openRepo((await params).id);
  if (!open) return back("/dashboard", "Repository not found.");
  const { user, org, repo, role, level, token } = open;
  const page = `/repos/${repo.id}/drift`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const rules = [...new Set(fields.filter(([k]) => k === "rule").map(([, v]) => v))].slice(0, MAX_RULES);
  if (!rules.length) return back(page, "Choose at least one rule whose known issues to pay down.");
  if (!env.ANTHROPIC_API_KEY) return back(page, "This Voxium has no AI key, so it cannot pay down debt.");
  try {
    if (level === "read" || !canManage(resolveRole(await githubStanding(token, org, user), role))) {
      return back(page, "Only an Owner or Team Leader with write access can pay down debt.");
    }
    const why = await needPlan(env, org.id, "team", "Paying down debt with AI");
    if (why) return back(page, why);
    const allowance = await reviewAllowance(env, org.id);
    if (!allowance.ok) return back(page, `Debt paydown counts as an AI review, and ${allowance.reason}`);
    const branch = await readBranch(token, repo.full_name, repo.default_branch);
    if (!branch) return back(page, `${repo.full_name} is too large to read completely.`);
    const ctx = readDebt(branch.files, branch.treePaths, branch.protectedFiles);
    if (!ctx.ok) return back(page, ctx.reason);
    const { chosen, skipped, more } = chooseDebt(ctx.value, rules);
    if (!chosen.length) return back(page, skipped ? "Those known issues are in files too large to send, or that a fix may not change." : "Those rules have no known issues on the default branch.");
    // Taken only once there is something to ask, so a form with nothing to do costs nothing.
    if (!(await claimCall(env.DB, org.id, user.id, "debt_paydown"))) return back(page, "That is as many debt paydowns as can be asked for today. Try again tomorrow.");
    const plan = await planPaydown(ctx.value, chosen, claudeCall(env.ANTHROPIC_API_KEY, { timeoutMs: 120_000, maxTokens: 32_000, effort: "medium" }));
    await audit(env.DB, org.id, user.id, "ai_debt_paydown", `${repo.full_name}: ${chosen.length} asked, ${plan.ok ? plan.value.paid.length : 0} paid`);
    if (!plan.ok) return back(page, plan.reason);
    const pr = await createSetupPr(token, repo.full_name, repo.default_branch, plan.value.files, {
      title: `Pay down ${plan.value.paid.length} known issue${plan.value.paid.length === 1 ? "" : "s"}`,
      body: paydownPrBody(plan.value, AI_MODEL, skipped, more),
      branch: PAYDOWN_BRANCH,
      baseSha: branch.sha,
    });
    await audit(env.DB, org.id, user.id, "ai_debt_paydown_pr", pr.url);
    return NextResponse.redirect(pr.url, 303);
  } catch (err) {
    console.error("debt paydown failed", repo.full_name, (err as Error).message);
    return back(page, "The debt could not be paid down this time. Try again.");
  }
}
