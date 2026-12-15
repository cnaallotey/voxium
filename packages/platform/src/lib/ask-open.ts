import { ARCH_FILE_PATH } from "@voxium/core";
import { canManage } from "./access";
import { parseArch } from "./analysis";
import type { Seal } from "./ask";
import type { AskProposal, Place, Records } from "./ask-sources";
import { currentUser } from "./auth";
import { getBranchSha as bitbucketSha, getFile as bitbucketFile } from "./bitbucket";
import { bitbucketClient } from "./bitbucket-job";
import type { BitbucketRepoRow } from "./bitbucket-store";
import type { Env } from "./env";
import { getBranchSha, getFileAtRef } from "./github";
import { getBranchSha as gitlabSha, getFile as gitlabFile } from "./gitlab";
import { gitlabClient } from "./gitlab-job";
import type { GitlabProjectRow } from "./gitlab-store";
import { newestHostSnapshots } from "./host-snapshots";
import { openHostRepo } from "./open-host";
import { openRepo } from "./open-repo";
import { snapshotData } from "./snapshot-view";
import { listDecisions, newestSnapshots, type Decision, type SnapshotRow } from "./store";

/*
 * A repository someone asks about, on any of the three hosts, and what Voxium has on it. Opening it goes through the
 * checks of its other pages (open-repo.ts, open-host.ts): GitHub confirms the person right now, their session may open
 * the organization, and a suspended account opens nothing. Everything after that is read by the id of that one
 * repository, so nothing of another can be among the records.
 */

export type AskHost = Place["host"];
export const isAskHost = (h: string): h is AskHost => h === "github" || h === "gitlab" || h === "bitbucket";
/** The page of a repository's questions. */
export const askPath = (host: AskHost, id: number) => `/${host === "github" ? "repos" : host}/${id}/ask`;

export interface AskRepo {
  env: Env;
  orgId: number;
  userId: number;
  id: number;
  name: string;
  place: Place;
  /** May change the settings here, as its other pages decide it. */
  manager: boolean;
  /** The rules are on the main branch. */
  active: boolean;
  /** The rules file at the newest commit of the default branch. */
  rules: () => Promise<{ sha: string; text: string | null }>;
  snapshots: () => Promise<{ any: SnapshotRow | null; complete: SnapshotRow | null }>;
  /** Only for GitHub repositories: Voxium keeps none for the other hosts. */
  history: () => Promise<{ decisions: Decision[]; proposals: AskProposal[] }>;
}

/** The repository, for someone who may open it right now. Null for everyone else. */
export async function openAsk(host: AskHost, id: string): Promise<AskRepo | null> {
  if (!/^\d{1,10}$/.test(id)) return null;
  const user = await currentUser();
  if (!user) return null;
  if (host === "github") {
    const open = await openRepo(id);
    if (!open) return null;
    const { env, org, repo, role, level, token } = open;
    return {
      env,
      orgId: org.id,
      userId: user.id,
      id: repo.id,
      name: repo.full_name,
      place: { host, base: `/repos/${repo.id}`, web: `https://github.com/${repo.full_name}` },
      manager: canManage(role) && level !== "read",
      active: repo.status === "active",
      rules: async () => {
        const sha = await getBranchSha(token, repo.full_name, repo.default_branch);
        return { sha, text: await getFileAtRef(token, repo.full_name, ARCH_FILE_PATH, sha) };
      },
      snapshots: () => newestSnapshots(env.DB, repo.id),
      history: async () => ({
        decisions: await listDecisions(env.DB, repo.github_repo_id),
        proposals: (
          await env.DB.prepare(
            "SELECT id, title, summary, rationale, status, decided_by, decided_reason, requester_login, created_at FROM proposals WHERE repo_id = ? ORDER BY id DESC LIMIT 100",
          )
            .bind(repo.id)
            .all<AskProposal>()
        ).results,
      }),
    };
  }
  const open = await openHostRepo(host, id);
  if (!open) return null;
  const { env, org, row, name, web, manager } = open;
  return {
    env,
    orgId: org.id,
    userId: user.id,
    id: row.id,
    name,
    place: { host, base: `/${host}/${row.id}`, web },
    manager,
    active: true,
    rules: async () => {
      if (host === "gitlab") {
        const project = row as GitlabProjectRow;
        const c = await gitlabClient(env, project);
        const sha = await gitlabSha(c, project.project_id, project.default_branch);
        return { sha, text: await gitlabFile(c, project.project_id, ARCH_FILE_PATH, sha) };
      }
      const c = await bitbucketClient(env, row as BitbucketRepoRow);
      const sha = await bitbucketSha(c, row.default_branch);
      return { sha, text: await bitbucketFile(c, ARCH_FILE_PATH, sha) };
    },
    snapshots: () => newestHostSnapshots(env.DB, host, row.id),
    history: async () => ({ decisions: [], proposals: [] }),
  };
}

/** What Voxium has on the repository now, or null when its default branch has no rules, or rules with a mistake. */
export async function readRecords(open: AskRepo): Promise<Records | null> {
  const { sha, text } = await open.rules();
  const arch = parseArch(text);
  if (!arch || !text) return null;
  const newest = await open.snapshots();
  // As the Map page picks it.
  const row = newest.complete ?? newest.any;
  const map = snapshotData(row);
  return { arch, archText: text, sha, map, mapAt: map && row ? row.created_at : null, mapComplete: row?.complete === 1, ...(await open.history()) };
}

/** Whom and what an answer is sealed for. */
export const sealFor = (open: AskRepo, r: Pick<Records, "archText">): Seal => ({ userId: open.userId, repo: `${open.place.host}:${open.id}`, archText: r.archText });
