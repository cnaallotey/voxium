import type { Env } from "./env";
import { notifyOrg, slackLink, slackText } from "./notify";
import { emitEvent } from "./webhook-events";
import { newViolationsData, type RepoHost } from "./webhook-payloads";

/**
 * New violations got onto a main branch past a check: say so once, in the organization's channels and to its webhooks,
 * when there are more than the last time. For a GitHub repository and a Bitbucket one alike; `page` is where its history
 * is shown.
 */
export async function noticeNewViolations(
  env: Env,
  orgId: number,
  at: { host: RepoHost; id: number; name: string; branch: string; sha: string; page: string },
  found: { count: number; before: number; rules: Array<{ id: string; new: number }> },
): Promise<void> {
  const { count, before, rules } = found;
  if (count <= before) return;
  const url = `${env.APP_URL}${at.page}`;
  await notifyOrg(
    env,
    orgId,
    "violation",
    `${count} new violation${count === 1 ? "" : "s"} on ${slackText(`${at.name} ${at.branch}`)} at ${at.sha.slice(0, 7)}, which a check did not stop. ${slackLink(url, "See the drift history")}`,
  );
  await emitEvent(env, orgId, "violations.new", `${at.host}:${at.id}:${at.sha}`, newViolationsData({ host: at.host, id: at.id, name: at.name }, { branch: at.branch, commit: at.sha, count, before, rules }, url));
}
