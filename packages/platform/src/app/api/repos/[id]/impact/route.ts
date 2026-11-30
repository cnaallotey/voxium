import { ARCH_FILE_PATH, type Architecture } from "@voxium/core";
import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { parseArch } from "@/lib/analysis";
import { getEnv } from "@/lib/env";
import { getBranchSha, getFileAtRef } from "@/lib/github";
import { draftSubject, proposalSubject, runImpact } from "@/lib/impact";
import { openRepo } from "@/lib/open-repo";
import { proposedArchitecture, rulesHash, storedChange } from "@/lib/proposals";
import { readProtected } from "@/lib/repo-job";
import { checkDraftRule, decodeDraft } from "@/lib/rule-draft";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { getProposal } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Work out what a drafted rule or a pending proposal would fail on the default branch, for an Owner or Team Leader with
 * write access as GitHub confirms now. It reads the whole branch and counts against the hourly caps, so it is a form
 * sent from Voxium, never a link. The result is kept for an hour for whoever ran it, and the page it came from shows it.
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
  const proposalId = text("proposal");
  const draftParam = text("draft");
  if (proposalId && !/^\d{1,10}$/.test(proposalId)) return back(`/repos/${repo.id}/proposals`, { error: "No such proposal." });
  const page = proposalId ? `/repos/${repo.id}/proposals/${proposalId}` : `/repos/${repo.id}/proposals`;
  const keep: Record<string, string> = proposalId ? {} : { draft: draftParam };

  try {
    if (level === "read" || !canManage(resolveRole(await githubStanding(token, org, user), role))) {
      return back(page, { ...keep, error: "Only an Owner or Team Leader with write access can check what a change would fail." });
    }
    let arch: Architecture | null;
    let subject: string;
    if (proposalId) {
      const proposal = await getProposal(env.DB, repo.id, Number(proposalId));
      const change = proposal && storedChange(proposal);
      if (!proposal || proposal.status !== "pending" || !change) return back(page, { error: "Only a pending proposal can be checked." });
      const before = await readProtected(token, repo.full_name, await getBranchSha(token, repo.full_name, repo.default_branch));
      const current = parseArch(before[ARCH_FILE_PATH]);
      if (!current || (!!change.architecture && change.against !== (await rulesHash(before[ARCH_FILE_PATH])))) {
        return back(page, { error: "The rules changed since this proposal was made, so what it would fail cannot be worked out." });
      }
      arch = proposedArchitecture(current, change);
      subject = proposalSubject(proposal.id);
    } else {
      const current = parseArch(await getFileAtRef(token, repo.full_name, ARCH_FILE_PATH, await getBranchSha(token, repo.full_name, repo.default_branch)));
      const decoded = current && draftParam ? decodeDraft(draftParam) : null;
      const checked = current && decoded ? checkDraftRule(current, decoded.rule) : null;
      if (!current || !checked?.ok) return back(page, { error: "That draft does not fit the rules of the default branch." });
      arch = { ...current, rules: [...current.rules, checked.rule] };
      subject = await draftSubject(draftParam);
    }
    const run = await runImpact(env.DB, repo.id, user.id, token, repo.full_name, repo.default_branch, arch, subject);
    if (run.id === null) return back(page, { ...keep, error: run.reason });
    return back(page, { ...keep, impact: String(run.id) }, "impact");
  } catch (err) {
    console.error("impact check failed", repo.full_name, (err as Error).message);
    return back(page, { ...keep, error: "What it would fail could not be worked out. Try again." });
  }
}
