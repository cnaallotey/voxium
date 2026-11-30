import { githubStanding } from "./access";
import type { Env } from "./env";
import { getInstallationToken, listUserInstallations, listUserRepos } from "./github";
import {
  audit,
  getOrg,
  getStoredRole,
  listMemberships,
  replaceRepoAccess,
  suspendMembership,
  syncMembership,
  upsertOrg,
  upsertRepos,
  type UserRow,
} from "./store";

/**
 * Bring a user's roles and repo access in line with GitHub, using their fresh sign in token.
 * Throws when GitHub cannot say which installations they have, so nobody signs in on stale access.
 *
 * Losing sight of an installation (suspended, no SSO session, GitHub trouble) takes away access but keeps the
 * role on record. Only GitHub saying that the person is not in the organization takes an assigned role away: in an
 * installation they see, or, for one they no longer see, asked with the installation's own token.
 */
export async function syncAccess(env: Env, user: UserRow, userToken: string): Promise<void> {
  const installations = (await listUserInstallations(userToken)).filter((i) => String(i.app_id) === String(env.GITHUB_APP_ID));

  const current = new Set<number>();
  for (const inst of installations) {
    const org = await upsertOrg(env.DB, {
      installation_id: inst.id,
      account_id: inst.account.id,
      account_login: inst.account.login,
      account_type: inst.account.type,
    });
    current.add(org.id);
    const stored = await getStoredRole(env.DB, user.id, org.id);
    try {
      if (inst.suspended_at) throw new Error("installation is suspended");
      const token = await getInstallationToken({ appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY }, inst.id);
      const standing = await githubStanding(token, org, user);
      const repos = await listUserRepos(userToken, inst.id);
      await upsertRepos(env.DB, org.id, repos);
      const role = await syncMembership(env.DB, user.id, org.id, standing);
      await replaceRepoAccess(env.DB, user.id, org.id, repos);
      if (stored !== role) await audit(env.DB, org.id, user.id, "role_changed", `${stored ?? "none"} to ${role}`);
      await audit(env.DB, org.id, user.id, "sign_in", role);
    } catch (err) {
      // One unreachable installation must not block the rest, but nothing from it may stay visible or usable.
      console.error("access sync failed", inst.id, err);
      await suspendMembership(env.DB, user.id, org.id, "error");
    }
  }

  for (const m of await listMemberships(env.DB, user.id)) {
    if (current.has(m.org_id)) continue;
    // A workspace's people are kept by Voxium, not by GitHub.
    const org = await getOrg(env.DB, m.org_id);
    if (!org || org.account_type === "Workspace") continue;
    if (m.state === "gone" && m.role === "member") continue;
    // Out of sight: ask GitHub with the app's own token whether they left the organization (then the role ends) or it is
    // only hidden from their sign in, as without an SSO session (then it is kept for when it returns).
    let left = false;
    try {
      const token = await getInstallationToken({ appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY }, org.installation_id);
      left = (await githubStanding(token, org, user)) === "outside";
    } catch (err) {
      console.error("membership check failed", org.installation_id, err);
    }
    await suspendMembership(env.DB, user.id, m.org_id, "gone", left);
    if (m.state !== "gone") await audit(env.DB, m.org_id, user.id, "access_removed", m.role);
    if (left && m.role !== "member") await audit(env.DB, m.org_id, user.id, "role_changed", `${m.role} to member`);
  }
}
