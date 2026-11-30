import type { D1Database } from "./d1";
import type { Decision } from "./store";

export interface RuleHistory {
  /** The merged change that added the rule, or the setup when the rule has been there from the start. */
  added: Decision | null;
  /** The newest merged change after that which changed it, when there is one. */
  changed: Decision | null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Where a rule came from, read from the decision log, newest first: the change that added it ("Adds rule X", or
 * "Adds organization rule X"), or the setup when no change did, and the newest later change that names it. The log
 * says in words what each merged change did, so a rule is found by its id as a whole word there.
 */
export function ruleHistory(decisions: Decision[], ruleId: string): RuleHistory {
  const id = escape(ruleId);
  const adds = new RegExp(`Adds (?:organization )?rule ${id}(?![\\w-])`);
  const names = new RegExp(`\\b[Rr]ule ${id}(?![\\w-])`);
  // Oldest first, so the first add counts and later changes follow it.
  const ordered = [...decisions].reverse();
  let added: Decision | null = null;
  let changed: Decision | null = null;
  for (const d of ordered) {
    if (!added && d.changes.some((c) => adds.test(c))) {
      added = d;
      continue;
    }
    if (added && d.changes.some((c) => names.test(c))) changed = d;
  }
  if (!added) {
    // There from the start: the setup, and any change that named it since.
    added = ordered.find((d) => d.kind === "setup") ?? null;
    for (const d of ordered) if (d !== added && d.changes.some((c) => names.test(c))) changed = d;
  }
  return { added, changed };
}

/**
 * The part of a repository's decision log that ruleHistory needs for some rules: every setup, and every merged change
 * whose words name one of the rule ids, newest first. Read for those rules rather than as the newest entries of the
 * log, so a rule added long ago is not named "not in the log" once enough later changes have pushed it out of a page.
 */
export async function listRuleDecisions(db: D1Database, githubRepoId: number, ruleIds: string[]): Promise<Decision[]> {
  if (!ruleIds.length) return [];
  const res = await db
    .prepare(
      `SELECT * FROM decisions d WHERE d.github_repo_id = ? AND (d.kind = 'setup' OR EXISTS (
         SELECT 1 FROM json_each(d.changes_json) c, json_each(?) r WHERE instr(c.value, r.value) > 0))
       ORDER BY d.merged_at DESC, d.id DESC LIMIT 2000`,
    )
    .bind(githubRepoId, JSON.stringify(ruleIds))
    .all<Omit<Decision, "changes"> & { changes_json: string }>();
  return res.results.map(({ changes_json, ...d }) => ({ ...d, changes: JSON.parse(changes_json) as string[] }));
}
