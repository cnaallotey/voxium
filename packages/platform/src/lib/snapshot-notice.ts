import type { Env } from "./env";
import { notifyOrg, slackLink, slackText } from "./notify";

/**
 * New violations got onto a main branch past a check: say so once, when there are more than the last time. For a GitHub
 * repository and a Bitbucket one alike; `page` is where its history is shown.
 */
export async function noticeNewViolations(env: Env, orgId: number, at: { name: string; branch: string; sha: string; page: string }, count: number, before: number): Promise<void> {
  if (count <= before) return;
  await notifyOrg(
    env,
    orgId,
    "violation",
    `${count} new violation${count === 1 ? "" : "s"} on ${slackText(`${at.name} ${at.branch}`)} at ${at.sha.slice(0, 7)}, which a check did not stop. ${slackLink(`${env.APP_URL}${at.page}`, "See the drift history")}`,
  );
}
