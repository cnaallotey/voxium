import { githubStanding, resolveRole } from "./access";
import { currentUser } from "./auth";
import { getEnv, type Env } from "./env";
import { getInstallationToken } from "./github";
import { hasProof, personal } from "./session-access";
import { getSso, type SsoRow } from "./sso-store";
import { activeRole, getOrg, getRole, type OrgRow, type Role, type UserRow } from "./store";

/** An organization of Voxium's own, without a GitHub installation. */
export const isWorkspace = (org: Pick<OrgRow, "account_type">) => org.account_type === "Workspace";

export interface OwnedOrg {
  env: Env;
  user: UserRow;
  org: OrgRow;
  token: string;
}

/** The org, for someone GitHub confirms is its Owner right now. Null for everyone else, and when GitHub cannot say. */
export async function openOwnedOrg(id: string): Promise<OwnedOrg | null> {
  const env = getEnv();
  const user = await currentUser();
  const org = user && (await getOrg(env.DB, Number(id)));
  const stored = user && org ? await getRole(env.DB, user, org.id) : null;
  return user && org && stored ? confirmOwner(env, user, org, stored) : null;
}

async function confirmOwner(env: Env, user: UserRow, org: OrgRow, stored: Role): Promise<OwnedOrg | null> {
  // A workspace has no GitHub to ask: Voxium keeps its roles.
  if (isWorkspace(org)) return stored === "owner" ? { env, user, org, token: "" } : null;
  try {
    const token = await getInstallationToken({ appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY }, org.installation_id);
    return (await githubStanding(token, org, user)) === "owner" ? { env, user, org, token } : null;
  } catch (err) {
    console.error("owner check failed", org.account_login, err);
    return null;
  }
}

export interface SsoOrg extends OwnedOrg {
  sso: SsoRow | null;
  /** The organization requires its sign-on and this session has not gone through it: all it may do is stop requiring it. */
  locked: boolean;
}

/**
 * The org, for an Owner setting up its single sign-on: signed in their own way, never by the provider they would be
 * changing. It opens without the sign-on the organization requires too, so that a provider that fails never locks every
 * Owner out: `locked` then, and the caller allows nothing but to stop requiring it.
 */
export async function openSsoOrg(id: string | number): Promise<SsoOrg | null> {
  const env = getEnv();
  const user = personal(await currentUser());
  const org = user && (await getOrg(env.DB, Number(id)));
  const stored = user && org ? await activeRole(env.DB, user.id, org.id) : null;
  const open = user && org && stored ? await confirmOwner(env, user, org, stored) : null;
  if (!open) return null;
  const sso = await getSso(env.DB, open.org.id);
  return { ...open, sso, locked: sso?.required === 1 && !hasProof(open.user, open.org.id) };
}

export interface ManagedOrg extends OwnedOrg {
  role: "owner" | "team_leader";
}

/**
 * The org, for an Owner or Team Leader whose standing GitHub confirms right now: an Owner is an admin there, a Team
 * Leader a member with that role here. A Team Leader who left the organization is refused. Null for everyone else.
 */
export async function openManagedOrg(id: string): Promise<ManagedOrg | null> {
  const env = getEnv();
  const user = await currentUser();
  const org = user && (await getOrg(env.DB, Number(id)));
  const stored = user && org ? await getRole(env.DB, user, org.id) : null;
  if (!user || !org || !stored) return null;
  if (isWorkspace(org)) return stored === "owner" || stored === "team_leader" ? { env, user, org, token: "", role: stored } : null;
  try {
    const token = await getInstallationToken({ appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY }, org.installation_id);
    const role = resolveRole(await githubStanding(token, org, user), stored);
    return role === "owner" || role === "team_leader" ? { env, user, org, token, role } : null;
  } catch (err) {
    console.error("role check failed", org.account_login, err);
    return null;
  }
}

export interface MemberOrg extends OwnedOrg {
  /** The role GitHub confirms right now: an outside collaborator has none. */
  role: "owner" | "team_leader" | "member";
}

/**
 * The org, for someone GitHub confirms right now is one of its people: an Owner, or a member of the organization. An
 * outside collaborator of some of its repositories is refused, whatever the role on record says, as is everyone when
 * GitHub cannot say. What belongs to the whole organization rather than to one repository, such as its GitLab
 * projects, is shown only through this.
 */
export async function openMemberOrg(id: string | number): Promise<MemberOrg | null> {
  const env = getEnv();
  const user = await currentUser();
  const org = user && (await getOrg(env.DB, Number(id)));
  const stored = user && org ? await getRole(env.DB, user, org.id) : null;
  if (!user || !org || !stored) return null;
  // A workspace has no GitHub to ask and no outside collaborators: Voxium keeps its roles.
  if (isWorkspace(org)) return { env, user, org, token: "", role: stored };
  try {
    const token = await getInstallationToken({ appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY }, org.installation_id);
    const standing = await githubStanding(token, org, user);
    if (standing === "outside") return null;
    return { env, user, org, token, role: resolveRole(standing, stored) };
  } catch (err) {
    console.error("member check failed", org.account_login, err);
    return null;
  }
}
