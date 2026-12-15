import { NextResponse, type NextRequest } from "next/server";
import { b64urlEncode } from "@/lib/crypto";
import { BitbucketError, createHook, deleteHook, getRepository, isAccessToken, isRepoSlug, isWorkspaceSlug } from "@/lib/bitbucket";
import { bitbucketClient } from "@/lib/bitbucket-job";
import { ensurePushHook, runBitbucketSnapshot } from "@/lib/bitbucket-snapshot";
import { deleteBitbucketRepo, getBitbucketRepo, insertBitbucketRepo, listBitbucketRepos, setBitbucketAdvisory, setBitbucketHook } from "@/lib/bitbucket-store";
import { needPlan, privateBitbucketBlocked, PRIVATE_LIMIT_TEXT } from "@/lib/billing";
import { getEnv } from "@/lib/env";
import { sealText } from "@/lib/notify";
import { openManagedOrg } from "@/lib/open-org";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";

export const dynamic = "force-dynamic";

const MAX_REPOS = 50;

/**
 * Connect a Bitbucket Cloud repository to an organization, or change or remove one, for an Owner or Team Leader GitHub confirms
 * now. Connecting reads the repository with its access token, keeps the token encrypted, and creates the repository's
 * webhook with a secret only Voxium knows, kept encrypted too, since Bitbucket signs each delivery with it.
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
  if (!open) return back("/dashboard", "Only an Owner or Team Leader of the organization can connect Bitbucket repositories.");
  const { user, org } = open;
  const page = `/orgs/${org.id}/settings#bitbucket`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const text = (k: string) => (fields.find(([name]) => name === k)?.[1] ?? "").trim();
  const action = text("action");

  if (action === "connect") {
    const workspace = text("workspace");
    const slug = text("repository");
    if (!isWorkspaceSlug(workspace) || !isRepoSlug(slug)) return back(page, "Give the workspace and the repository as they appear in its address: bitbucket.org/workspace/repository.");
    const token = text("token");
    if (!isAccessToken(token)) return back(page, "That does not look like a Bitbucket access token.");
    if ((await listBitbucketRepos(env.DB, org.id)).length >= MAX_REPOS) return back(page, `An organization can connect ${MAX_REPOS} Bitbucket repositories.`);
    const c = { token, workspace, repo: slug, fullName: `${workspace}/${slug}` };
    let repo;
    try {
      repo = await getRepository(c);
    } catch (err) {
      const status = err instanceof BitbucketError ? err.status : 0;
      return back(page, status === 401 || status === 403 || status === 404 ? "Bitbucket did not show that repository to this token. Check the names and that the token belongs to the repository or its workspace." : "Bitbucket could not be reached. Try again.");
    }
    if (!repo.mainbranch?.name) return back(page, "The repository has no main branch yet.");
    if (await privateBitbucketBlocked(env, org.id, repo.is_private)) return back(page, PRIVATE_LIMIT_TEXT);
    const secret = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
    const id = await insertBitbucketRepo(env.DB, {
      org_id: org.id,
      workspace,
      repo_uuid: repo.uuid,
      full_name: repo.full_name,
      default_branch: repo.mainbranch.name,
      is_private: repo.is_private,
      token_enc: await sealText(env.SESSION_SECRET, token, "bitbucket"),
      hook_secret_enc: await sealText(env.SESSION_SECRET, secret, "bitbucket-hook"),
      connected_by: user.id,
    });
    if (id === null) return back(page, "That repository is connected already.");
    try {
      await setBitbucketHook(env.DB, id, await createHook({ ...c, repo: repo.uuid }, `${env.APP_URL}/api/bitbucket/hook/${id}`, secret));
    } catch (err) {
      await deleteBitbucketRepo(env.DB, id);
      const status = err instanceof BitbucketError ? err.status : 0;
      return back(page, status === 401 || status === 403 ? "The token cannot create the repository's webhook. Give it the Webhooks read and write scope." : "The webhook could not be created. Try again.");
    }
    await audit(env.DB, org.id, user.id, "bitbucket_connected", repo.full_name);
    return back(`/bitbucket/${id}`);
  }

  const target = Number(text("repo_id"));
  const repo = Number.isInteger(target) ? await getBitbucketRepo(env.DB, target) : null;
  if (!repo || repo.org_id !== org.id) return back(page, "That Bitbucket repository is not connected to this organization.");

  if (action === "disconnect") {
    try {
      if (repo.hook_uuid) await deleteHook(await bitbucketClient(env, repo), repo.hook_uuid);
    } catch (err) {
      // The token may have been revoked meanwhile; the webhook then fails without its repository here.
      console.error("bitbucket webhook not removed", repo.full_name, (err as Error).message);
    }
    await deleteBitbucketRepo(env.DB, repo.id);
    await audit(env.DB, org.id, user.id, "bitbucket_disconnected", repo.full_name);
    return back(page);
  }
  const repoPage = `/bitbucket/${repo.id}`;
  if (action === "advisory_on" || action === "advisory_off") {
    if (action === "advisory_on" && !repo.advisory_enabled) {
      const why = await needPlan(env, org.id, "team", "The advisory review");
      if (why) return back(repoPage, why);
    }
    await setBitbucketAdvisory(env.DB, repo.id, action === "advisory_on");
    await audit(env.DB, org.id, user.id, action === "advisory_on" ? "advisory_enabled" : "advisory_disabled", repo.full_name);
    return back(repoPage);
  }
  if (action === "analyse") {
    const reports = await ensurePushHook(env, repo);
    const outcome = await runBitbucketSnapshot(env, repo).catch((err) => {
      console.error("voxium bitbucket snapshot failed", repo.full_name, (err as Error).message);
      return "failed" as const;
    });
    if (outcome === "busy") return back(repoPage, "It was analysed less than a minute ago.");
    if (outcome === "not_set_up") return back(repoPage, "Voxium is not set up on the main branch.");
    if (outcome === "failed") return back(repoPage, "The main branch could not be analysed.");
    return back(repoPage, reports ? undefined : "The main branch was analysed, but the token could not change Voxium's webhook, so pushes are not reported. Give the token the Webhooks read and write scope, or connect the repository again.");
  }
  return back(page, "Unknown action.");
}
