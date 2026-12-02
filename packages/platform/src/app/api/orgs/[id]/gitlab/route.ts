import { NextResponse, type NextRequest } from "next/server";
import { b64urlEncode } from "@/lib/crypto";
import { hashToken } from "@/lib/api-tokens";
import { getEnv } from "@/lib/env";
import { createHook, deleteHook, getProject, gitlabBase, GitlabError, isProjectToken } from "@/lib/gitlab";
import { gitlabClient, runGitlabSnapshot } from "@/lib/gitlab-job";
import { deleteGitlabProject, getGitlabProject, insertGitlabProject, listGitlabProjects, setGitlabAdvisory, setGitlabHook } from "@/lib/gitlab-store";
import { sealText } from "@/lib/notify";
import { openManagedOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { needPlan, privateGitlabBlocked, PRIVATE_LIMIT_TEXT } from "@/lib/billing";

export const dynamic = "force-dynamic";

const MAX_PROJECTS = 50;

/**
 * Connect a GitLab project to an organization, or change or remove one, for an Owner or Team Leader GitHub confirms now.
 * Connecting reads the project with its access token, keeps the token encrypted, and creates the project's webhook with
 * a secret only Voxium knows. The token needs the Maintainer role and the api scope, which creating the webhook takes.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const open = await openManagedOrg((await params).id);
  if (!open) return back("/dashboard", "Only an Owner or Team Leader of the organization can connect GitLab projects.");
  const { user, org } = open;
  const page = `/orgs/${org.id}/settings#gitlab`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const text = (k: string) => (fields.find(([name]) => name === k)?.[1] ?? "").trim();
  const action = text("action");

  if (action === "connect") {
    const host = gitlabBase(text("host") || "https://gitlab.com");
    if (!host) return back(page, "The GitLab address has to be https on a public host name, such as https://gitlab.com.");
    const path = text("project").replace(/^\/+|\/+$/g, "");
    if (!/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+){1,20}$/.test(path)) return back(page, "Give the project's path, such as group/project.");
    const token = text("token");
    if (!isProjectToken(token)) return back(page, "That does not look like a GitLab access token.");
    if ((await listGitlabProjects(env.DB, org.id)).length >= MAX_PROJECTS) return back(page, `An organization can connect ${MAX_PROJECTS} GitLab projects.`);
    const c = { base: host, token };
    let project;
    try {
      project = await getProject(c, path);
    } catch (err) {
      const status = err instanceof GitlabError ? err.status : 0;
      return back(page, status === 401 || status === 403 || status === 404 ? "GitLab did not show that project to this token. Check the path and that the token belongs to the project." : "GitLab could not be reached. Check the address and try again.");
    }
    if (!project.default_branch) return back(page, "The project has no default branch yet.");
    const isPrivate = project.visibility !== "public";
    if (await privateGitlabBlocked(env, org.id, isPrivate)) return back(page, PRIVATE_LIMIT_TEXT);
    const secret = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
    const id = await insertGitlabProject(env.DB, {
      org_id: org.id,
      host,
      project_id: project.id,
      path: project.path_with_namespace,
      default_branch: project.default_branch,
      token_enc: await sealText(env.SESSION_SECRET, token, "gitlab"),
      hook_secret_hash: await hashToken(secret),
      connected_by: user.id,
      is_private: isPrivate,
    });
    if (id === null) return back(page, "That project is connected already.");
    try {
      await setGitlabHook(env.DB, id, await createHook(c, project.id, `${env.APP_URL}/api/gitlab/hook/${id}`, secret));
    } catch (err) {
      await deleteGitlabProject(env.DB, id);
      const status = err instanceof GitlabError ? err.status : 0;
      return back(page, status === 403 ? "The token cannot create the project's webhook. Give it the Maintainer role and the api scope." : "The webhook could not be created. Try again.");
    }
    await audit(env.DB, org.id, user.id, "gitlab_connected", `${host}/${project.path_with_namespace}`);
    return back(`/gitlab/${id}`);
  }

  const target = Number(text("project_id"));
  const project = Number.isInteger(target) ? await getGitlabProject(env.DB, target) : null;
  if (!project || project.org_id !== org.id) return back(page, "That GitLab project is not connected to this organization.");
  const projectPage = `/gitlab/${project.id}`;

  if (action === "disconnect") {
    try {
      if (project.hook_id) await deleteHook(await gitlabClient(env, project), project.project_id, project.hook_id);
    } catch (err) {
      // The token may have been revoked meanwhile; the webhook then fails without its project here.
      console.error("gitlab webhook not removed", project.path, (err as Error).message);
    }
    await deleteGitlabProject(env.DB, project.id);
    await audit(env.DB, org.id, user.id, "gitlab_disconnected", `${project.host}/${project.path}`);
    return back(page);
  }
  if (action === "advisory_on" || action === "advisory_off") {
    if (action === "advisory_on" && !project.advisory_enabled) {
      const why = await needPlan(env, org.id, "team", "The advisory review");
      if (why) return back(projectPage, why);
    }
    await setGitlabAdvisory(env.DB, project.id, action === "advisory_on");
    await audit(env.DB, org.id, user.id, action === "advisory_on" ? "advisory_enabled" : "advisory_disabled", `${project.host}/${project.path}`);
    return back(projectPage);
  }
  if (action === "analyse") {
    const outcome = await runGitlabSnapshot(env, project).catch(() => "failed" as const);
    return outcome === "saved" ? back(projectPage) : back(projectPage, outcome === "busy" ? "It was analysed less than a minute ago." : outcome === "not_set_up" ? "Voxium is not set up on the default branch." : "The default branch could not be analysed.");
  }
  return back(page, "Unknown action.");
}
