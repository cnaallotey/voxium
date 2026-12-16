import { claimNotices, expiringIn, newestFacts, reminderKey, REMIND_DAYS, type Meter } from "./digest";
import type { Env } from "./env";
import type { RepoRow } from "./store";
import { emitEvent } from "./webhook-events";
import { expiringData, repoPage } from "./webhook-payloads";

/** Organizations a run looks at, at most. */
const BATCH = 10;

/**
 * Raise exception.expiring: once a day for each organization with an endpoint that wants it, one event a repository with
 * the exceptions and overrides that run out within a week and were not told yet. They are claimed once the event is
 * written down, as what an endpoint does not take is tried again on its own. Returns how many events were raised.
 */
export async function raiseExpiring(env: Env, now: Date, meter: Meter): Promise<number> {
  const db = meter.db;
  const today = now.toISOString().slice(0, 10);
  const until = new Date(now.getTime() + REMIND_DAYS * 86_400_000).toISOString().slice(0, 10);
  const orgs = (
    await db
      .prepare(
        `SELECT DISTINCT e.org_id FROM webhook_endpoints e WHERE e.active = 1 AND EXISTS (SELECT 1 FROM json_each(e.events) WHERE value = 'exception.expiring')
           AND NOT EXISTS (SELECT 1 FROM notify_sent s WHERE s.key = 'hook-reminded:' || e.org_id || ':' || ?) ORDER BY e.org_id LIMIT ?`,
      )
      .bind(today, BATCH)
      .all<{ org_id: number }>()
  ).results;
  let raised = 0;
  for (const { org_id } of orgs) {
    if (meter.left() < 20) break;
    const repos = (await db.prepare("SELECT id, full_name FROM repos WHERE org_id = ? AND status = 'active'").bind(org_id).all<Pick<RepoRow, "id" | "full_name">>()).results;
    const facts = await newestFacts(db, repos.map((r) => r.id));
    const due = repos.flatMap((r) => expiringIn(r, facts.get(r.id), today, until)).map((e) => ({ ...e, key: `hook-${reminderKey(e)}`.slice(0, 500) }));
    const told = new Set(
      due.length ? (await db.prepare("SELECT key FROM notify_sent WHERE key IN (SELECT value FROM json_each(?))").bind(JSON.stringify(due.map((e) => e.key))).all<{ key: string }>()).results.map((r) => r.key) : [],
    );
    for (const repo of repos) {
      const fresh = due.filter((e) => e.repo.id === repo.id && !told.has(e.key));
      if (!fresh.length) continue;
      // Each repository is a few queries; what is left is told on the next run, as the day is not claimed.
      if (meter.left() < 12) return raised;
      await emitEvent({ ...env, DB: db }, org_id, "exception.expiring", `${repo.id}:${fresh.map((e) => e.key).sort().join("\n")}`, expiringData({ host: "github", id: repo.id, name: repo.full_name }, fresh, repoPage(env.APP_URL, "github", repo.id)), now);
      await claimNotices(db, fresh.map((e) => e.key));
      raised++;
    }
    await claimNotices(db, [`hook-reminded:${org_id}:${today}`]);
  }
  return raised;
}
