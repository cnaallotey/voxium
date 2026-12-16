/**
 * Approval of a change to the rules by the owners of the modules it touches (ownedChange in @voxium/core). Each part
 * needs a GitHub review approving this exact commit by one of that module's owners, as the base rules name them: a
 * login, or a team of the organization. GitHub is asked now whether the reviewer is still a member of the organization,
 * has write access, and is on the team, so someone who left cannot approve. GitLab has its own checks (gitlab-owners.ts).
 */
import { ownerIsLogin, ownerTeam, type OwnedPart } from "@voxium/core";
import { githubRepoLevel, githubStanding, type Account } from "./access";
import type { Approver } from "./approval";
import { gh } from "./github";

/** Whether someone is an active member of a team of the organization. */
async function onTeam(token: string, org: string, team: string, login: string): Promise<boolean> {
  const res = await gh(token, `/orgs/${encodeURIComponent(org)}/teams/${encodeURIComponent(team)}/memberships/${encodeURIComponent(login)}`);
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`could not read team membership: ${res.status}`);
  const m = (await res.json()) as { state?: string };
  return m.state === "active";
}

/** Whether an entry of a module's owners is this person. A team counts only when it is one of this organization. */
async function names(token: string, account: Account, entry: string, a: Approver): Promise<boolean> {
  if (ownerIsLogin(entry, a.login)) return true;
  const team = ownerTeam(entry);
  if (!team || account.account_type !== "Organization" || team[0].toLowerCase() !== account.account_login.toLowerCase()) return false;
  return onTeam(token, account.account_login, team[1], a.login);
}

/** Owners as the approval names them: "alice (owner of billing)". */
function describe(found: Array<{ module: string; by: Approver }>): string {
  const byLogin = new Map<string, string[]>();
  for (const f of found) byLogin.set(f.by.login, [...(byLogin.get(f.by.login) ?? []), f.module]);
  return [...byLogin].map(([login, modules]) => `${login} (owner of ${modules.join(", ")})`).join(", ");
}

/** What a code host answers about someone who approved, asked now. */
export interface OwnerChecks {
  /** Whether an entry of a module's owners is this person. */
  names(entry: string, a: Approver): Promise<boolean>;
  /** Whether they may still write to the repository. */
  may(a: Approver): Promise<boolean>;
}

/** The approval of the owners of every part, or null when a part has none. Asked of any host through `checks`. */
export async function approvalOfParts(approvals: Approver[], parts: OwnedPart[], checks: OwnerChecks): Promise<{ login: string; reason: string | null } | null> {
  const found: Array<{ module: string; by: Approver }> = [];
  for (const part of parts) {
    let by: Approver | null = null;
    for (const a of approvals) {
      let named = false;
      for (const entry of part.owners) if ((named = await checks.names(entry, a))) break;
      if (named && (await checks.may(a))) {
        by = a;
        break;
      }
    }
    if (!by) return null;
    found.push({ module: part.module, by });
  }
  if (!found.length) return null;
  const reasons = [...new Set(found.map((f) => f.by.reason).filter((r): r is string => !!r))];
  return { login: describe(found), reason: reasons.length ? reasons.join("\n\n") : null };
}

/**
 * The approval of the owners of every part on GitHub, or null when a part has none. approvals are the current GitHub
 * approvals of the commit (currentApprovals), which leave out the author and bots.
 */
export async function ownersApproval(
  token: string,
  account: Account,
  fullName: string,
  approvals: Approver[],
  parts: OwnedPart[],
): Promise<{ login: string; reason: string | null } | null> {
  const allowed = new Map<number, Promise<boolean>>();
  const may = (a: Approver) => {
    let p = allowed.get(a.id);
    if (!p) {
      p = (async () => {
        const user = { github_id: a.id, login: a.login };
        // In an organization, an owner must belong to it; anywhere, they must be able to write to the repository.
        if (account.account_type === "Organization" && (await githubStanding(token, account, user)) === "outside") return false;
        const level = await githubRepoLevel(token, fullName, user);
        return level === "write" || level === "admin";
      })();
      allowed.set(a.id, p);
    }
    return p;
  };
  return approvalOfParts(approvals, parts, { names: (entry, a) => names(token, account, entry, a), may });
}
