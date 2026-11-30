import { ARCH_FILE_PATH } from "@voxium/core";
import { NextResponse, type NextRequest } from "next/server";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { parseArch } from "@/lib/analysis";
import { readBranch } from "@/lib/change-pr";
import { getEnv } from "@/lib/env";
import { fixPrBody, FIX_BRANCH, planImportFixes } from "@/lib/fix-imports";
import { createSetupPr } from "@/lib/github";
import { openRepo } from "@/lib/open-repo";
import { fromThisSite } from "@/lib/same-origin";
import { audit } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Open a pull request that points the imports skipping a module's entry at the entry, on the branch voxium/fix-imports,
 * on top of the commit it read. For an Owner or Team Leader with write access, confirmed with GitHub now. The code is
 * read in memory, as every check reads it; what changes is only in the pull request.
 */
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
  const page = `/repos/${repo.id}/drift#fix`;
  try {
    if (!canManage(resolveRole(await githubStanding(token, org, user), role)) || level === "read") {
      return back(page, "Only an Owner or Team Leader with write access can open this pull request.");
    }
    const branch = await readBranch(token, repo.full_name, repo.default_branch);
    if (!branch) return back(page, `${repo.full_name} is too large to read completely.`);
    const arch = parseArch(branch.protectedFiles[ARCH_FILE_PATH]);
    if (!arch) return back(page, "Voxium is not set up on the default branch, or its rules are invalid.");
    const plan = planImportFixes(branch.files, branch.treePaths, arch);
    if (plan.unchecked.length) return back(page, `Some code could not be read (${plan.unchecked.slice(0, 3).join(", ")}), so nothing was rewritten.`);
    if (!plan.fixed.length) return back(page, "No import can be pointed at an entry automatically.");
    const pr = await createSetupPr(token, repo.full_name, repo.default_branch, plan.files, {
      title: `Import through module entries (${plan.fixed.length})`,
      body: fixPrBody(plan),
      branch: FIX_BRANCH,
      baseSha: branch.sha,
    });
    await audit(env.DB, org.id, user.id, "fix_imports_pr", pr.url);
    return NextResponse.redirect(pr.url, 303);
  } catch (err) {
    console.error("fix imports pull request failed", repo.full_name, err);
    return back(page, "The pull request could not be opened. Try again.");
  }
}
