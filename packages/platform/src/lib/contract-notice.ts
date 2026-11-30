import { contractPathOf, contractsOf, isContractLabel } from "@voxium/core";
import type { Env } from "./env";
import { claimNotice, notifyOrg, slackLink, slackText } from "./notify";

/**
 * Tell the organization's Slack that a change breaking a contract was approved, or merged: which contracts, in which
 * repository, and which services the base rules name as using them. Each notice is sent once. Never throws.
 */
export async function noticeContractBreak(
  env: Env,
  at: { orgId: number; repoId: number; fullName: string; number: number; headSha: string },
  labels: readonly string[],
  baseArch: string | null | undefined,
  kind: "approved" | "merged",
  by: string | null,
): Promise<void> {
  try {
    const paths = labels.filter(isContractLabel).map(contractPathOf);
    if (!paths.length) return;
    if (!(await claimNotice(env.DB, `contract-${kind}:${at.repoId}:${at.number}:${at.headSha}`))) return;
    const defs = contractsOf(baseArch);
    const users = [...new Set(paths.flatMap((p) => (defs.find((d) => d.path === p)?.consumers ?? []).map((c) => (typeof c === "string" ? c : c.service))))];
    const what = paths.map((p) => slackText(p)).join(", ");
    const who = users.length ? `It can break ${slackText(users.slice(0, 10).join(", "))}${users.length > 10 ? ` and ${users.length - 10} more` : ""}.` : "No service is listed as using it.";
    const link = slackLink(`${env.APP_URL}/repos/${at.repoId}/pulls/${at.number}`, `${at.fullName} #${at.number}`);
    const verb = kind === "approved" ? `approved${by ? ` by ${slackText(by)}` : ""}` : `merged${by ? ` by ${slackText(by)}` : ""}`;
    await notifyOrg(env, at.orgId, "contract", `A breaking change to ${what} in ${link} was ${verb}. ${who}`);
  } catch (err) {
    console.error("contract notice failed", at.fullName, at.number, (err as Error).message);
  }
}
