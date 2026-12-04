import { ARCH_FILE_PATH, describeRuleChanges, findProtectedChanges } from "@voxium/core";
import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { claimCall, claudeCall, saveNote } from "@/lib/ai";
import { pullSubject, riskProposalSubject, riskReview, type RiskInput } from "@/lib/ai-review";
import { parseArch } from "@/lib/analysis";
import { needPlan } from "@/lib/billing";
import { getEnv } from "@/lib/env";
import { getBranchSha, getPull } from "@/lib/github";
import { proposalSubject, readImpact } from "@/lib/impact";
import { openRepo } from "@/lib/open-repo";
import { proposedArchitecture, rulesHash, storedChange } from "@/lib/proposals";
import { contractsInView, findRuleChanges, readProtected, readRules } from "@/lib/repo-job";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit, getProposal } from "@/lib/store";
import { affectedServices } from "@/lib/system-map";

export const dynamic = "force-dynamic";

/**
 * A risk review of a change to the rules (a pull request that changes them, or a pending change request), for an Owner
 * or Team Leader with write access as GitHub confirms now. What the change does is worked out again here, never taken
 * from the form, and what the model says is kept as a note for that version of the change. Never code is sent.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, q: Record<string, string> = {}, hash = "") => {
    const url = new URL(path, env.APP_URL);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    url.hash = hash;
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", { error: "That request did not come from Voxium." });
  const open = await openRepo((await params).id);
  if (!open) return back("/dashboard", { error: "Repository not found." });
  const { user, org, repo, role, level, token } = open;
  const fields = await readForm(req);
  const text = (k: string) => fields?.find(([n]) => n === k)?.[1] ?? "";
  const pullNumber = text("pull");
  const proposalId = text("proposal");
  if (!/^\d{1,10}$/.test(pullNumber || proposalId) || (pullNumber && proposalId)) return back(`/repos/${repo.id}`, { error: "Nothing to review." });
  const page = pullNumber ? `/repos/${repo.id}/pulls/${pullNumber}` : `/repos/${repo.id}/proposals/${proposalId}`;
  // The impact check a proposal's page showed, kept so that the page shows it again with the review.
  const impactId = /^\d{1,12}$/.test(text("impact")) ? text("impact") : "";
  const keep: Record<string, string> = impactId ? { impact: impactId } : {};
  if (!fields) return back(page, { error: "The form was too large or not sent from Voxium." });
  if (!env.ANTHROPIC_API_KEY) return back(page, { ...keep, error: "This Voxium has no AI key, so it cannot review changes." });

  try {
    if (level === "read" || !canManage(resolveRole(await githubStanding(token, org, user), role))) {
      return back(page, { ...keep, error: "Only an Owner or Team Leader with write access can ask for a risk review." });
    }
    const why = await needPlan(env, org.id, "team", "AI risk reviews");
    if (why) return back(page, { ...keep, error: why });

    let input: RiskInput;
    let subject: string;
    let version: string;
    if (pullNumber) {
      const pull = await getPull(token, repo.full_name, Number(pullNumber));
      if (!pull || pull.state !== "open") return back(page, { error: "Only an open pull request can be reviewed." });
      const commit = { repoId: repo.id, number: pull.number, headSha: pull.head.sha, baseRef: pull.base.ref };
      const rules = await readRules(token, { fullName: repo.full_name, ...commit });
      const changed = rules ? await findRuleChanges(token, repo.full_name, rules, pull.head.sha) : [];
      if (!rules || !changed.length) return back(page, { error: "This pull request does not change the rules." });
      const affected = await affectedServices(env.DB, org.id, user.id, rules.base[ARCH_FILE_PATH], changed);
      input = {
        kind: "pull",
        title: pull.title,
        reason: "",
        changes: describeRuleChanges(...contractsInView(rules), changed),
        services: affected.contracts.flatMap((c) => c.services.map((s) => (s.channel ? `${s.name} (over ${s.channel})` : s.name))),
      };
      subject = pullSubject(pull.number);
      version = pull.head.sha;
    } else {
      const proposal = await getProposal(env.DB, repo.id, Number(proposalId));
      const change = proposal && storedChange(proposal);
      if (!proposal || proposal.status !== "pending" || !change) return back(page, { error: "Only a pending change request with an exact change can be reviewed." });
      const before = await readProtected(token, repo.full_name, await getBranchSha(token, repo.full_name, repo.default_branch));
      const current = parseArch(before[ARCH_FILE_PATH]);
      const next = current && proposedArchitecture(current, change);
      const hash = await rulesHash(before[ARCH_FILE_PATH]);
      if (!next || (!!change.architecture && change.against !== hash)) return back(page, { error: "The rules changed since this request was made, so it cannot be reviewed." });
      const after = { ...before, [ARCH_FILE_PATH]: `${JSON.stringify(next, null, 2)}\n` };
      input = {
        kind: "proposal",
        title: proposal.title,
        reason: `${proposal.summary}\n${proposal.rationale}`,
        changes: describeRuleChanges(before, after, findProtectedChanges(before, before, after)),
        impact: impactId ? await readImpact(env.DB, impactId, repo.id, user.id, proposalSubject(proposal.id)) : null,
      };
      if (change.acceptDebt) input.changes.push("It also accepts the rule breaks the new rules would add on the main branch as known issues.");
      subject = riskProposalSubject(proposal.id);
      version = hash;
    }

    if (!(await claimCall(env.DB, org.id, user.id, "risk_review"))) {
      return back(page, { ...keep, error: "That is as many risk reviews as can be asked for today. Try again tomorrow." });
    }
    const result = await riskReview(input, claudeCall(env.ANTHROPIC_API_KEY, { timeoutMs: 60_000 }));
    await audit(env.DB, org.id, user.id, "ai_risk_review", `${repo.full_name} ${subject}`);
    if (!result.ok) return back(page, { ...keep, error: result.reason }, "risk");
    await saveNote(env.DB, repo.id, subject, version, result.note, user.id);
    return back(page, keep, "risk");
  } catch (err) {
    console.error("risk review failed", repo.full_name, (err as Error).message);
    return back(page, { ...keep, error: "The risk review could not be made. Try again." });
  }
}
