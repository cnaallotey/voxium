import { currentUser } from "./auth";
import { WEB } from "./bitbucket";
import { getBitbucketRepo, type BitbucketRepoRow } from "./bitbucket-store";
import { getEnv, type Env } from "./env";
import { getGitlabProject, type GitlabProjectRow } from "./gitlab-store";
import type { Host } from "./host-snapshots";
import { openMemberOrg } from "./open-org";
import type { OrgRow, Role } from "./store";

/** A connected GitLab project or Bitbucket repository, as the pages both share need it. */
export interface OpenHostRepo<T> {
  env: Env;
  org: OrgRow;
  role: Role;
  /** An Owner or Team Leader, who may change it here. */
  manager: boolean;
  row: T;
  name: string;
  /** Its page on GitLab or Bitbucket. */
  web: string;
}

/**
 * A GitLab project or Bitbucket repository, for someone GitHub confirms right now is one of the people of the
 * organization it is connected to: an outside collaborator of some of its repositories gets null, as does everyone when
 * GitHub cannot say.
 */
export async function openHostRepo(host: "gitlab", id: string): Promise<OpenHostRepo<GitlabProjectRow> | null>;
export async function openHostRepo(host: "bitbucket", id: string): Promise<OpenHostRepo<BitbucketRepoRow> | null>;
export async function openHostRepo(host: Host, id: string): Promise<OpenHostRepo<GitlabProjectRow | BitbucketRepoRow> | null>;
export async function openHostRepo(host: Host, id: string): Promise<OpenHostRepo<GitlabProjectRow | BitbucketRepoRow> | null> {
  if (!(await currentUser()) || !/^\d{1,10}$/.test(id)) return null;
  const env = getEnv();
  let row: GitlabProjectRow | BitbucketRepoRow | null;
  let name = "";
  let web = "";
  if (host === "gitlab") {
    const project = (row = await getGitlabProject(env.DB, Number(id)));
    if (project) [name, web] = [project.path, `${project.host}/${project.path}`];
  } else {
    const repo = (row = await getBitbucketRepo(env.DB, Number(id)));
    if (repo) [name, web] = [repo.full_name, `${WEB}/${repo.full_name}`];
  }
  const open = row && (await openMemberOrg(row.org_id));
  if (!row || !open) return null;
  return { env, org: open.org, role: open.role, manager: open.role === "owner" || open.role === "team_leader", row, name, web };
}
