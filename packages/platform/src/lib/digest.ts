import { githubRepoLevel } from "./access";
import type { D1Database, D1PreparedStatement } from "./d1";
import type { Env } from "./env";
import { getInstallationToken } from "./github";
import { changeText, NO_SCORE_TEXT, orgScore } from "./health";
import { orgPart, repoHealth, type RepoHealth } from "./health-store";
import { notifyOrg, slackLink, slackText } from "./notify";
import { mailAccess } from "./session-access";
import { listOrgsForUser, listReposForUser, type AccessLevel, type OrgRow, type RepoRow } from "./store";

/** Reminders go out this many days before an exception or override runs out. */
export const REMIND_DAYS = 7;
/** The digest lists what runs out within this many days. */
const DIGEST_DAYS = 14;

/**
 * What one run may spend. D1 allows about 1,000 queries an invocation, and a Worker a limited number of requests to
 * other hosts, so the run works in bounded batches: what it does not reach is left unclaimed, and the next run, an hour
 * later, carries on from there. Nothing is claimed before it was sent, so a run that fails loses nothing either.
 */
export const QUERY_BUDGET = 700;
export const GITHUB_BUDGET = 400;
/** People a run builds digests for at most, and repositories one digest lists at most. */
export const DIGEST_BATCH = 50;
export const DIGEST_REPOS = 50;
/** Organizations a run reminds at most. */
const REMIND_BATCH = 100;
/** Sent notices and markers are kept this long, then pruned by the daily run. */
export const NOTICE_DAYS = 60;

export interface DigestEmail {
  to: string;
  subject: string;
  text: string;
  /** Claimed with claimNotices once the email was sent, never before. */
  key: string;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/** Thrown when a run has spent what it may: the work in hand is left for the next run, unclaimed. */
export class BudgetSpent extends Error {}

export interface Meter {
  db: D1Database;
  used(): number;
  left(): number;
}

/** A database that counts its queries and refuses any past the limit. A batch counts each of its statements. */
export function metered(db: D1Database, limit = QUERY_BUDGET): Meter {
  let used = 0;
  const spend = (n = 1) => {
    if (used + n > limit) throw new BudgetSpent(`this run's ${limit} queries are spent`);
    used += n;
  };
  const inner = new WeakMap<D1PreparedStatement, D1PreparedStatement>();
  const wrap = (st: D1PreparedStatement): D1PreparedStatement => {
    const w: D1PreparedStatement = {
      bind: (...v) => wrap(st.bind(...v)),
      first: async <T,>() => (spend(), st.first<T>()),
      all: async <T,>() => (spend(), st.all<T>()),
      run: async () => (spend(), st.run()),
    };
    inner.set(w, st);
    return w;
  };
  return {
    db: {
      prepare: (sql) => wrap(db.prepare(sql)),
      batch: async (list) => (spend(list.length), db.batch(list.map((s) => inner.get(s) ?? s))),
    },
    used: () => used,
    left: () => limit - used,
  };
}

/** Which of these notices were sent already. */
async function sentAlready(db: D1Database, keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const rows = await db.prepare("SELECT key FROM notify_sent WHERE key IN (SELECT value FROM json_each(?))").bind(JSON.stringify(keys.map((k) => k.slice(0, 500)))).all<{ key: string }>();
  return new Set(rows.results.map((r) => r.key));
}

/** Record notices as sent, after they were. One query however many. */
export async function claimNotices(db: D1Database, keys: string[]): Promise<void> {
  if (!keys.length) return;
  await db
    .prepare("INSERT INTO notify_sent (key) SELECT value FROM json_each(?) WHERE true ON CONFLICT (key) DO NOTHING")
    .bind(JSON.stringify(keys.map((k) => k.slice(0, 500))))
    .run();
}

/** Drop notices and markers too old to matter: every key names a day or week long past by then. */
export async function pruneNotices(db: D1Database): Promise<void> {
  await db.prepare(`DELETE FROM notify_sent WHERE created_at < datetime('now', '-${NOTICE_DAYS} days')`).run();
}

export interface Facts {
  /** The newest complete snapshot's counts, or null when there is none. */
  counts: { fresh: number; debt: number } | null;
  exceptions: Array<{ rule: string; file?: string; expires: string }>;
  overrides: Array<{ rule: string; expires: string }>;
}

const list = <T,>(text: string | null): T[] => {
  try {
    const v = text ? JSON.parse(text) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

/**
 * For each repository, what its newest snapshots say: counts from the newest complete one, and what runs out from the
 * newest complete one or, without one, the newest at all. One query for any number of repositories, with the ids bound
 * as one JSON array, as D1 takes at most 100 bound parameters.
 */
export async function newestFacts(db: D1Database, repoIds: number[]): Promise<Map<number, Facts>> {
  const out = new Map<number, Facts>();
  if (!repoIds.length) return out;
  const rows = (
    await db
      .prepare(
        `SELECT repo_id, complete, new_count, baseline_count,
                json_extract(snapshot_json, '$.exceptions') AS exceptions, json_extract(snapshot_json, '$.overrides') AS overrides
         FROM (SELECT s.*, ROW_NUMBER() OVER (PARTITION BY s.repo_id, s.complete ORDER BY s.created_at DESC, s.id DESC) AS rn
               FROM snapshots s WHERE s.snapshot_json != 'null' AND s.repo_id IN (SELECT value FROM json_each(?)))
         WHERE rn = 1`,
      )
      .bind(JSON.stringify(repoIds))
      .all<{ repo_id: number; complete: number; new_count: number; baseline_count: number; exceptions: string | null; overrides: string | null }>()
  ).results;
  for (const id of repoIds) {
    const mine = rows.filter((r) => r.repo_id === id);
    const complete = mine.find((r) => r.complete === 1);
    const source = complete ?? mine[0];
    out.set(id, {
      counts: complete ? { fresh: complete.new_count, debt: complete.baseline_count } : null,
      exceptions: source ? list(source.exceptions) : [],
      overrides: source ? list(source.overrides) : [],
    });
  }
  return out;
}

export interface Expiring {
  repo: Pick<RepoRow, "id" | "full_name">;
  kind: "exception" | "override";
  rule: string;
  file?: string;
  expires: string;
}

export function expiringIn(repo: Pick<RepoRow, "id" | "full_name">, facts: Facts | undefined, today: string, until: string): Expiring[] {
  if (!facts) return [];
  return [
    ...facts.exceptions.filter((e) => typeof e.expires === "string" && e.expires >= today && e.expires <= until).map((e) => ({ repo, kind: "exception" as const, rule: String(e.rule), file: e.file, expires: e.expires })),
    ...facts.overrides.filter((o) => typeof o.expires === "string" && o.expires >= today && o.expires <= until).map((o) => ({ repo, kind: "override" as const, rule: String(o.rule), expires: o.expires })),
  ];
}

export const reminderKey = (e: Expiring) => `expiring:${e.repo.id}:${e.kind}:${e.rule}:${e.file ?? ""}:${e.expires}`;

/**
 * The reminders in Slack, Teams and Discord: each exception or override that runs out within a week, told once to the organization whose
 * repository has it, as one message an organization. A reminder counts as told only once a channel took the message; one
 * none took is tried again on the next run. An organization is looked at once a day. Returns how many messages
 * were sent.
 */
export async function sendReminders(env: Env, now = new Date(), meter: Meter = metered(env.DB)): Promise<number> {
  const db = meter.db;
  const today = day(now);
  const done = (orgId: number) => `reminded:${orgId}:${today}`;
  const orgs = await db
    .prepare(
      `SELECT n.org_id FROM org_notifications n WHERE (n.slack_url_enc IS NOT NULL OR n.teams_url_enc IS NOT NULL OR n.discord_url_enc IS NOT NULL) AND n.on_expiring = 1
       AND NOT EXISTS (SELECT 1 FROM notify_sent s WHERE s.key = 'reminded:' || n.org_id || ':' || ?) ORDER BY n.org_id LIMIT ?`,
    )
    .bind(today, REMIND_BATCH)
    .all<{ org_id: number }>();
  let sent = 0;
  for (const { org_id } of orgs.results) {
    // An organization costs about six queries; stop while there is room for the digests' share.
    if (meter.left() < 20) break;
    const repos = (await db.prepare("SELECT id, full_name FROM repos WHERE org_id = ? AND status = 'active'").bind(org_id).all<Pick<RepoRow, "id" | "full_name">>()).results;
    const facts = await newestFacts(db, repos.map((r) => r.id));
    const due = repos.flatMap((r) => expiringIn(r, facts.get(r.id), today, day(addDays(now, REMIND_DAYS))));
    const already = await sentAlready(db, due.map(reminderKey));
    const fresh = due.filter((e) => !already.has(reminderKey(e).slice(0, 500)));
    if (fresh.length) {
      const lines = fresh.slice(0, 20).map((e) => {
        const what = e.kind === "exception" ? `The exception to ${slackText(e.rule)} for ${slackText(e.file ?? "")}` : `The override of ${slackText(e.rule)}`;
        return `• ${what} in ${slackLink(`${env.APP_URL}/repos/${e.repo.id}`, e.repo.full_name)} runs out on ${e.expires}.`;
      });
      if (fresh.length > 20) lines.push(`• And ${fresh.length - 20} more.`);
      const text = [`Running out within ${REMIND_DAYS} days. From that day every pull request fails until each is renewed or removed:`, ...lines].join("\n");
      // Not posted: nothing is claimed, so the next run tries again.
      if (!(await notifyOrg({ ...env, DB: db }, org_id, "expiring", text))) continue;
      sent++;
      await claimNotices(db, fresh.map(reminderKey));
    }
    await claimNotices(db, [done(org_id)]);
  }
  return sent;
}

/** The ISO week of a day, as "2026-W48", for one digest a week. */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - start.getTime()) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export const digestKey = (userId: number, week: string) => `digest:${userId}:${week}`;
export const isDigestKey = (key: string) => /^digest:\d{1,12}:\d{4}-W\d{2}$/.test(key);

/**
 * GitHub, asked about each repository before it goes in a digest, as opening it would ask (openRepo): the access on
 * record may be days old. One installation token an organization a run, and a limit on requests. Anything GitHub does
 * not confirm, including an error, leaves the repository out.
 */
class GithubAccess {
  private tokens = new Map<number, Promise<string | null>>();
  private calls = 0;
  constructor(
    private env: Env,
    private limit: number,
  ) {}
  private spend() {
    if (this.calls + 1 > this.limit) throw new BudgetSpent(`this run's ${this.limit} GitHub requests are spent`);
    this.calls++;
  }
  left() {
    return this.limit - this.calls;
  }
  token(org: OrgRow): Promise<string | null> {
    let t = this.tokens.get(org.id);
    if (!t) {
      this.spend();
      t = getInstallationToken({ appId: this.env.GITHUB_APP_ID, privateKey: this.env.GITHUB_APP_PRIVATE_KEY }, org.installation_id).catch((err) => {
        console.error("digest access check failed", org.account_login, (err as Error).message);
        return null;
      });
      this.tokens.set(org.id, t);
    }
    return t;
  }
  async level(token: string, fullName: string, user: { github_id: number; login: string }): Promise<AccessLevel | null> {
    if (user.github_id <= 0) return null;
    this.spend();
    try {
      return await githubRepoLevel(token, fullName, user);
    } catch (err) {
      console.error("digest access check failed", fullName, (err as Error).message);
      return null;
    }
  }
}

interface Person {
  user_id: number;
  email: string;
  login: string;
  github_id: number;
}

/** A repository's health score and its change, or why there is none. Nothing for one that says "not analysed yet" anyway. */
function scoreWords(h: RepoHealth | undefined): string[] {
  if (!h) return [];
  if (h.health.ok) return [`health score ${h.health.score}${h.change === null ? "" : ` (${changeText(h.change)})`}`];
  return h.health.why === "no_check" ? [] : [`no health score: ${NO_SCORE_TEXT[h.health.why].replace(/^./, (c) => c.toLowerCase()).replace(/\.$/, "")}`];
}

async function sectionsFor(env: Env, db: D1Database, gh: GithubAccess, p: Person, now: Date): Promise<string[]> {
  const sections: string[] = [];
  // Nobody's session asks for this email: an organization that requires its own sign-on is left out, unless it goes to its domain.
  const who = { id: p.user_id, access: await mailAccess(db, p.email) };
  for (const org of await listOrgsForUser(db, who)) {
    // A workspace has no GitHub installation to confirm access with, and no repositories of its own.
    if (org.account_type === "Workspace") continue;
    const recorded = (await listReposForUser(db, who, org.id)).filter((r) => r.status === "active");
    if (!recorded.length) continue;
    const token = await gh.token(org);
    if (!token) continue;
    const repos: typeof recorded = [];
    for (const repo of recorded.slice(0, DIGEST_REPOS)) if (await gh.level(token, repo.full_name, p)) repos.push(repo);
    if (!repos.length) continue;
    const ids = repos.map((r) => r.id);
    const facts = await newestFacts(db, ids);
    const health = await repoHealth(db, ids, now);
    const waiting = new Map(
      (
        await db
          .prepare("SELECT repo_id, COUNT(*) AS n FROM proposals WHERE status = 'pending' AND repo_id IN (SELECT value FROM json_each(?)) GROUP BY repo_id")
          .bind(JSON.stringify(ids))
          .all<{ repo_id: number; n: number }>()
      ).results.map((r) => [r.repo_id, r.n]),
    );
    const lines: string[] = [];
    for (const repo of repos) {
      const f = facts.get(repo.id);
      const c = f?.counts;
      const n = waiting.get(repo.id) ?? 0;
      const expiring = expiringIn(repo, f, day(now), day(addDays(now, DIGEST_DAYS)));
      const items = [
        c ? `${c.fresh} new violation${c.fresh === 1 ? "" : "s"}, ${c.debt} accepted as debt` : "not analysed yet",
        ...scoreWords(health.get(repo.id)),
        ...(n ? [`${n} proposal${n === 1 ? "" : "s"} waiting`] : []),
        ...(expiring.length ? [`${expiring.length} exception${expiring.length === 1 ? "" : "s"} or override${expiring.length === 1 ? "" : "s"} running out by ${expiring.map((e) => e.expires).sort()[0]}`] : []),
      ];
      lines.push(`  ${repo.full_name}: ${items.join("; ")}`);
      lines.push(`    ${env.APP_URL}/repos/${repo.id}`);
    }
    if (recorded.length > DIGEST_REPOS) lines.push(`  More of your repositories are on Voxium: ${env.APP_URL}/orgs/${org.id}/overview`);
    // Made of the repositories above alone, so it says nothing of one this person cannot open.
    const overall = orgScore(repos.map((r) => orgPart(health.get(r.id))));
    const score = overall ? `, health score ${overall.score} out of 100${overall.change === null ? "" : ` (${changeText(overall.change)})`}` : "";
    sections.push(`${org.account_login}${score}\n${lines.join("\n")}`);
  }
  return sections;
}

/**
 * The weekly digests still due this week, a batch at a time: one a person who asked for it, to the account's own
 * verified address, never to a suspended account. For each repository they can still open, as GitHub confirms at that
 * moment, its health score, new violations and debt on the default branch, the proposals that wait, and what runs out within two
 * weeks. A digest is due from Monday (UTC) until it was sent: each comes back with a key that the caller claims with
 * claimNotices once the email was sent. Someone tried within the last 50 minutes, whose send may still be confirmed, is
 * not taken again yet, and those tried longest ago come last, so one address that always fails cannot hold up the rest.
 */
export async function buildDigests(env: Env, now = new Date(), meter: Meter = metered(env.DB), gh = new GithubAccess(env, GITHUB_BUDGET)): Promise<DigestEmail[]> {
  const db = meter.db;
  const week = isoWeek(now);
  const tried = (id: number) => `digest-try:${id}:${week}`;
  const people = (
    await db
      .prepare(
        `SELECT n.user_id, u.email, u.login, u.github_id FROM notify_emails n JOIN users u ON u.id = n.user_id
         LEFT JOIN notify_sent t ON t.key = 'digest-try:' || n.user_id || ':' || ?
         WHERE n.weekly = 1 AND u.suspended_at IS NULL AND u.email_verified = 1 AND u.email IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM notify_sent s WHERE s.key = 'digest:' || n.user_id || ':' || ?)
           AND (t.created_at IS NULL OR t.created_at < datetime('now', '-50 minutes'))
         ORDER BY t.created_at IS NOT NULL, t.created_at, n.user_id LIMIT ?`,
      )
      .bind(week, week, DIGEST_BATCH)
      .all<Person>()
  ).results;
  const out: DigestEmail[] = [];
  for (const p of people) {
    // About seven queries and a GitHub request a repository: start no one the run cannot finish.
    if (meter.left() < 40 || gh.left() < DIGEST_REPOS + 5) break;
    let sections: string[];
    try {
      sections = await sectionsFor(env, db, gh, p, now);
    } catch (err) {
      if (err instanceof BudgetSpent) break;
      console.error("digest failed", p.user_id, (err as Error).message);
      await db.prepare("INSERT INTO notify_sent (key) VALUES (?) ON CONFLICT (key) DO UPDATE SET created_at = datetime('now')").bind(tried(p.user_id)).run();
      continue;
    }
    // Nothing to tell this week: done, with nothing sent.
    if (!sections.length) {
      await claimNotices(db, [digestKey(p.user_id, week)]);
      continue;
    }
    await db.prepare("INSERT INTO notify_sent (key) VALUES (?) ON CONFLICT (key) DO UPDATE SET created_at = datetime('now')").bind(tried(p.user_id)).run();
    out.push({
      to: p.email,
      subject: `Voxium weekly: ${week}`,
      key: digestKey(p.user_id, week),
      text: [
        `Hello ${p.login},`,
        "",
        "Your repositories on Voxium this week:",
        "",
        sections.join("\n\n"),
        "",
        `Change or stop this email in your account settings: ${env.APP_URL}/settings#notifications`,
      ].join("\n"),
    });
  }
  return out;
}
