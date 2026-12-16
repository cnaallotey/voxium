/**
 * Approval of a change to the rules on a GitLab merge request: by a Maintainer of the project, or by the owners of every
 * module the change touches (ownedChange in @voxium/core), as owner-approval.ts does for GitHub. An owner entry is a
 * GitLab username, or a group (`@acme/payments`). Who approved comes from GitLab's webhook as an id; who that is, that
 * it is a person, and what access they have is asked from GitLab now. What GitLab does not answer plainly counts as no.
 */
import { ownerIsLogin, ownerTeam, type OwnedPart } from "@voxium/core";
import type { Approver } from "./approval";
import { accessLevel, getProject, humanUsername, inGroup, type GlClient } from "./gitlab";
import { approvalOfParts } from "./owner-approval";

/** GitLab's Maintainer access level: who may approve a change to the rules, as an Owner or Team Leader does on GitHub. */
export const MAINTAINER = 40;
/** GitLab's Developer access level, the lowest that can push to the project: what an owner of a module needs. */
export const DEVELOPER = 30;

const root = (path: string) => path.split("/")[0].toLowerCase();

/**
 * The approval that covers a change, or null. approvals are those recorded for this very commit. owned is what
 * ownedChange found from the rules of the base branch, or null when only a Maintainer may approve.
 */
export async function gitlabRulesApproval(
  c: GlClient,
  project: number,
  authorId: number,
  approvals: Array<{ user_id: number }>,
  owned: OwnedPart[] | null,
): Promise<{ login: string } | null> {
  const people: Approver[] = [];
  const levels = new Map<number, number>();
  for (const a of approvals) {
    if (a.user_id === authorId) continue;
    // Their name as GitLab has it now, never as the webhook gave it: names change hands, ids do not. A token or a
    // service account is a bot user that can hold a role, and an agent never approves a change to the rules.
    const login = await humanUsername(c, a.user_id);
    if (!login) continue;
    const level = await accessLevel(c, project, a.user_id);
    if (level >= MAINTAINER) return { login };
    levels.set(a.user_id, level);
    people.push({ id: a.user_id, login, reason: null });
  }
  if (!owned?.length || !people.some((p) => levels.get(p.id)! >= DEVELOPER)) return null;

  let home: Promise<string> | undefined;
  return approvalOfParts(people, owned, {
    may: async (a) => levels.get(a.id)! >= DEVELOPER,
    names: async (entry, a) => {
      if (ownerIsLogin(entry, a.login)) return true;
      if (!ownerTeam(entry)) return false;
      // Only a group under the project's own top-level group, as GitLab has the project now: anyone may make a group of
      // another name elsewhere and join it.
      home ??= getProject(c, project).then((p) => root(p.path_with_namespace));
      const group = entry.replace(/^@/, "");
      return root(group) === (await home) && inGroup(c, group, a.id);
    },
  });
}
