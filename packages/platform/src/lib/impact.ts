import type { Architecture } from "@voxium/core";
import { prepareChange, readBranch, type ChangePlan } from "./change-pr";
import { sha256 } from "./accounts";
import type { D1Database } from "./d1";

/** How many impact checks one person, and one repository, may run in an hour. Each downloads the default branch. */
export const MAX_IMPACT_PER_USER = 20;
export const MAX_IMPACT_PER_REPO = 60;
/** The most violations listed. The count is always whole. */
export const IMPACT_LISTED = 50;

export type Impact =
  | { ok: true; sha: string; plan: Pick<ChangePlan, "newViolations" | "preexisting" | "expired"> }
  | { ok: false; reason: string };

/**
 * What a change to the rules would fail on the default branch now, as the pull request for it would say: the violations
 * that fail under the new rules and not under the current ones, and those that fail under both. newArch null checks the
 * rules as they are. Reads the code in memory, as every check does, and keeps none of it.
 */
export async function previewImpact(token: string, fullName: string, branch: string, newArch: Architecture | null): Promise<Impact> {
  const read = await readBranch(token, fullName, branch, newArch);
  if (!read) return { ok: false, reason: `${fullName} is too large to read completely, so its impact cannot be worked out here.` };
  let plan: ChangePlan;
  try {
    plan = prepareChange(read.files, read.treePaths, read.protectedFiles, newArch, false);
  } catch (err) {
    return { ok: false, reason: (err as Error).message.slice(0, 300) };
  }
  if (plan.unchecked.length) {
    return { ok: false, reason: `Some code on ${branch} could not be read (${plan.unchecked.slice(0, 3).join(", ")}${plan.unchecked.length > 3 ? ", …" : ""}), so what it would fail cannot be known.` };
  }
  return { ok: true, sha: read.sha, plan: { newViolations: plan.newViolations, preexisting: plan.preexisting, expired: plan.expired } };
}

/** What an impact check is about, as its page asks for its result: a draft (by a hash of it) or a proposal. */
export const draftSubject = async (draft: string) => `draft:${await sha256(draft)}`;
export const proposalSubject = (id: number) => `proposal:${id}`;

/** How long the result of a check stays readable, for whoever ran it. */
const KEEP = "-1 hour";

/** What the page shows of a check: counts, and the first violations named. Kept for an hour for whoever ran it. */
export type ImpactView =
  | { ok: true; sha: string; newCount: number; byRule: Array<[string, number]>; listed: Array<{ id: string; ruleId: string; file: string; message: string }>; preexisting: number; expired: number }
  | { ok: false; reason: string };

export function impactView(impact: Impact): ImpactView {
  if (!impact.ok) return { ok: false, reason: impact.reason.slice(0, 600) };
  const { newViolations, preexisting, expired } = impact.plan;
  const byRule = new Map<string, number>();
  for (const v of newViolations) byRule.set(v.ruleId, (byRule.get(v.ruleId) ?? 0) + 1);
  return {
    ok: true,
    sha: impact.sha,
    newCount: newViolations.length,
    byRule: [...byRule],
    listed: newViolations.slice(0, IMPACT_LISTED).map((v) => ({ id: v.id, ruleId: v.ruleId, file: v.file.slice(0, 500), message: v.message.slice(0, 500) })),
    preexisting: preexisting.length,
    expired,
  };
}

/** Take one impact check within the person's and the repository's hourly caps: its id, or null. */
export async function claimImpact(db: D1Database, repoId: number, userId: number, subject: string | null = null): Promise<number | null> {
  // What older checks found is not kept past the hour.
  await db.prepare(`UPDATE impact_runs SET result_json = NULL WHERE result_json IS NOT NULL AND created_at <= datetime('now', '${KEEP}')`).run();
  const row = await db
    .prepare(
      `INSERT INTO impact_runs (repo_id, user_id, subject) SELECT ?, ?, ?
       WHERE (SELECT COUNT(*) FROM impact_runs WHERE user_id = ? AND created_at > datetime('now', '-1 hour')) < ?
         AND (SELECT COUNT(*) FROM impact_runs WHERE repo_id = ? AND created_at > datetime('now', '-1 hour')) < ?
       RETURNING id`,
    )
    .bind(repoId, userId, subject, userId, MAX_IMPACT_PER_USER, repoId, MAX_IMPACT_PER_REPO)
    .first<{ id: number }>();
  return row?.id ?? null;
}

/**
 * Run an impact check if the caps allow it, and keep what it found for its page to show: the id of the run, or null
 * with the reason when the caps are reached. subject says what was checked (a draft or a proposal).
 */
export async function runImpact(
  db: D1Database,
  repoId: number,
  userId: number,
  token: string,
  fullName: string,
  branch: string,
  newArch: Architecture | null,
  subject: string,
): Promise<{ id: number; view: ImpactView } | { id: null; reason: string }> {
  const id = await claimImpact(db, repoId, userId, subject);
  if (id === null) return { id: null, reason: "That is as many impact checks as can be run for now. Try again in an hour." };
  let view: ImpactView;
  try {
    view = impactView(await previewImpact(token, fullName, branch, newArch));
  } catch (err) {
    console.error("impact check failed", fullName, (err as Error).message);
    view = { ok: false, reason: "What it would fail could not be worked out. Try again." };
  }
  await db.prepare("UPDATE impact_runs SET result_json = ? WHERE id = ?").bind(JSON.stringify(view), id).run();
  return { id, view };
}

/** The result of a check, for the person who ran it, about this subject, within the hour. Null otherwise. */
export async function readImpact(db: D1Database, id: string | undefined, repoId: number, userId: number, subject: string): Promise<ImpactView | null> {
  if (typeof id !== "string" || !/^\d{1,12}$/.test(id)) return null;
  const row = await db
    .prepare(`SELECT result_json FROM impact_runs WHERE id = ? AND repo_id = ? AND user_id = ? AND subject = ? AND created_at > datetime('now', '${KEEP}')`)
    .bind(Number(id), repoId, userId, subject)
    .first<{ result_json: string | null }>();
  if (!row?.result_json) return null;
  try {
    return JSON.parse(row.result_json) as ImpactView;
  } catch {
    return null;
  }
}
