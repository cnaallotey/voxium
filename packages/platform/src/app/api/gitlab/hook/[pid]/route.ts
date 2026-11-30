import { NextResponse, type NextRequest } from "next/server";
import { getEnv, waitUntil } from "@/lib/env";
import { runGitlabMrCheck, runGitlabPush } from "@/lib/gitlab-job";
import { getGitlabProject, hookSecretMatches, recordGitlabApproval, removeGitlabApproval } from "@/lib/gitlab-store";

export const dynamic = "force-dynamic";

const MAX_BODY = 2 * 1024 * 1024;

interface MrHook {
  object_kind: "merge_request";
  user?: { id?: number; username?: string };
  project?: { id?: number };
  object_attributes?: { iid?: number; action?: string; oldrev?: string; last_commit?: { id?: string } };
  /** What an update changed: a new target branch means other rules. */
  changes?: { target_branch?: unknown };
}
interface PushHook {
  object_kind: "push";
  project_id?: number;
  ref?: string;
}

/**
 * A connected GitLab project's webhook. GitLab sends the secret Voxium gave it as X-Gitlab-Token; anything else is
 * answered as if there were nothing here. The work runs after the answer, as GitLab expects one within seconds.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ pid: string }> }) {
  const env = getEnv();
  const nothing = () => new NextResponse(null, { status: 404 });
  const id = (await params).pid;
  if (!/^\d{1,10}$/.test(id)) return nothing();
  const project = await getGitlabProject(env.DB, Number(id));
  if (!project || !(await hookSecretMatches(project, req.headers.get("x-gitlab-token")))) return nothing();
  const text = await req.text();
  if (text.length > MAX_BODY) return new NextResponse(null, { status: 413 });
  let body: MrHook | PushHook;
  try {
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  if (body.object_kind === "merge_request") {
    const a = body.object_attributes ?? {};
    // An event about another project, with this one's secret, changes nothing.
    if (body.project?.id !== project.project_id || !Number.isInteger(a.iid)) return NextResponse.json({ ok: true });
    const iid = a.iid!;
    const user = body.user;
    if ((a.action === "approved" || a.action === "approval") && user?.id && user.username && a.last_commit?.id) {
      // Counted for the commit the merge request had when it was approved, and only once a check confirms the approver.
      await recordGitlabApproval(env.DB, { gl_project_id: project.id, mr_iid: iid, head_sha: a.last_commit.id, user_id: user.id, username: user.username });
    } else if ((a.action === "unapproved" || a.action === "unapproval") && user?.id) {
      await removeGitlabApproval(env.DB, project.id, iid, user.id);
    } else if (!(a.action === "open" || a.action === "reopen" || (a.action === "update" && (a.oldrev || body.changes?.target_branch)))) {
      return NextResponse.json({ ok: true });
    }
    waitUntil(runGitlabMrCheck(env, project, { iid }).catch((err) => console.error("voxium gitlab check failed", project.path, (err as Error).message)));
    return NextResponse.json({ ok: true });
  }

  if (body.object_kind === "push") {
    // Any branch: the default branch may have been changed on GitLab since it was saved, so the job asks first.
    if (body.project_id === project.project_id && typeof body.ref === "string" && body.ref.startsWith("refs/heads/")) {
      waitUntil(runGitlabPush(env, project, body.ref).catch((err) => console.error("voxium gitlab snapshot failed", project.path, (err as Error).message)));
    }
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ ok: true });
}
