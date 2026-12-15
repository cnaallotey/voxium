import { githubRepoLevel } from "./access";
import { currentUser } from "./auth";
import { getEnv, type Env } from "./env";
import { getInstallationToken } from "./github";
import { roleInRepo } from "./leader-scope";
import { getOrg, getRepo, getRole, type AccessLevel, type OrgRow, type RepoRow, type Role, type UserRow } from "./store";

export interface OpenRepo {
  env: Env;
  user: UserRow;
  org: OrgRow;
  repo: RepoRow;
  /** Role on record, in this repository: a Team Leader who does not lead it is a Member. What it allows still has to be confirmed with GitHub. */
  role: Role;
  /** What GitHub says the person can do in the repo right now. */
  level: AccessLevel;
  token: string;
}

/** The repo, for someone GitHub lets open it right now. Null for everyone else, and when GitHub cannot say. */
export async function openRepo(id: string): Promise<OpenRepo | null> {
  const env = getEnv();
  const user = await currentUser();
  const repo = user && (await getRepo(env.DB, Number(id)));
  if (!user || !repo) return null;
  const org = await getOrg(env.DB, repo.org_id);
  // A Team Leader is a Member in repositories they do not lead.
  const role = org && (await roleInRepo(env.DB, await getRole(env.DB, user.id, org.id), org.id, user.id, repo.id));
  if (!org || !role) return null;
  try {
    const token = await getInstallationToken({ appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY }, org.installation_id);
    const level = await githubRepoLevel(token, repo.full_name, user);
    return level ? { env, user, org, repo, role, level, token } : null;
  } catch (err) {
    console.error("access check failed", repo.full_name, err);
    return null;
  }
}
