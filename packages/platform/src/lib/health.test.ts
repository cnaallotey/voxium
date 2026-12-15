import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRow } from "./store";
import type { D1Database } from "./d1";
import { FORMULA_VERSION, healthOf, orgScore, topActions, WEIGHTS, type HealthFacts, type ReasonKey, type Score } from "./health";
import { database, type Sqlite } from "./test-db";

let db: D1Database;
let raw: Sqlite;
let me: UserRow | null = null;
/** What GitHub says now: the role in the organization and the permission in the repository, by login. */
let org: Record<string, "admin" | "member">;
let perms: Record<string, "read" | "write" | "admin">;

vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); },
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
}));
vi.mock("@/lib/auth", () => ({ currentUser: async () => me }));
vi.mock("@/lib/env", () => ({ getEnv: () => ({ DB: db, APP_URL: "https://vx.test", SESSION_SECRET: "s", GITHUB_APP_ID: "1", GITHUB_APP_PRIVATE_KEY: "k" }), waitUntil: () => {} }));
vi.mock("./github", async (original) => ({ ...(await original<typeof import("./github")>()), getInstallationToken: async () => "t" }));

const store = await import("./store");
const { factsOf, repoHealth, riseBefore, scoreHistory } = await import("./health-store");
const { badgeSvg, getBadge, turnBadgeOn } = await import("./health-badge");
const { GET: badgeGet } = await import("../app/api/badge/[token]/route");
const { POST: badgePost } = await import("../app/api/repos/[id]/badge/route");
const { default: OverviewPage } = await import("../app/(app)/orgs/[id]/overview/page");
const { default: RepoPage } = await import("../app/(app)/repos/[id]/page");
const { default: DriftPage } = await import("../app/(app)/repos/[id]/drift/page");
const { default: SettingsPage } = await import("../app/(app)/repos/[id]/settings/page");

const NOW = new Date();
const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
const clean: HealthFacts = { files: 200, modules: 8, fresh: 0, known: 0, warnings: 0, cycles: 0, opaque: 0, unread: 0, expired: 0, rise: null, rules: 4 };
const score = (f: Partial<HealthFacts>) => {
  const h = healthOf({ ...clean, ...f });
  if (!h.ok) throw new Error(h.why);
  return h;
};

describe("the health formula", () => {
  // Stored scores carry the version. If a number here has to change, raise FORMULA_VERSION in health.ts as well.
  it("is pinned: version 1 gives these scores", () => {
    expect(FORMULA_VERSION).toBe(1);
    const table: Array<[Partial<HealthFacts>, number]> = [
      [{}, 100],
      [{ known: 10 }, 91],
      [{ known: 60, cycles: 1, warnings: 20 }, 62],
      [{ fresh: 1 }, 92],
      [{ fresh: 6 }, 75],
      [{ files: 2000, fresh: 60 }, 75],
      [{ known: 40, expired: 2, rise: 8 }, 63],
      [{ files: 100, modules: 5, fresh: 100, known: 100, cycles: 2, warnings: 40, opaque: 10, expired: 2, rise: 30 }, 0],
      [{ files: 8, modules: 3, fresh: 1 }, 80],
    ];
    expect(table.map(([f]) => score(f).score)).toEqual(table.map(([, s]) => s));
  });

  it("takes off whole points that add up, each reason within its most, and never goes below 0", () => {
    const some = score({ fresh: 3, known: 40, cycles: 1, warnings: 12, opaque: 4, unread: 2, expired: 1, rise: 5 });
    expect(some.reasons.map((r) => r.key).sort()).toEqual(Object.keys(WEIGHTS).sort());
    expect(100 - some.reasons.reduce((n, r) => n + r.lost, 0)).toBe(some.score);
    expect(some.reasons.map((r) => r.lost)).toEqual([...some.reasons.map((r) => r.lost)].sort((a, b) => b - a));
    const worst = score({ fresh: 1e6, known: 1e6, cycles: 1e6, warnings: 1e6, opaque: 1e6, expired: 1e6, rise: 1e6 });
    expect(worst.score).toBe(0);
    for (const r of worst.reasons) expect(r.lost).toBeLessThanOrEqual(WEIGHTS[r.key].most);
  });

  it("counts problems against the size of the code, and gives 100 only when there are none", () => {
    expect(score({ files: 400, known: 40, fresh: 4 }).score).toBe(score({ files: 8000, known: 800, fresh: 80 }).score);
    expect(score({ files: 50_000, known: 1 }).score).toBe(99);
    // An expired exception stops every pull request, however large the code is.
    expect(score({ files: 50_000, expired: 1 }).score).toBe(score({ files: 60, expired: 1 }).score);
  });

  it("never rises when there is more of a problem, and falling issues cost nothing", () => {
    for (const key of Object.keys(WEIGHTS) as ReasonKey[]) {
      let last = 101;
      for (const n of [0, 1, 2, 5, 10, 20]) {
        const s = score({ [key]: n }).score;
        expect(s).toBeLessThanOrEqual(last);
        last = s;
      }
      expect(last).toBeLessThan(100);
    }
    expect(score({ rise: -20 }).score).toBe(100);
  });

  it("gives no number without enough to go on", () => {
    const why = (f: Partial<HealthFacts>) => {
      const h = healthOf({ ...clean, ...f });
      return h.ok ? h.score : h.why;
    };
    expect(why({ files: 0 })).toBe("no_code");
    expect(why({ rules: 0 })).toBe("no_rules");
    expect(why({ unread: null })).toBe("unreadable");
    expect(why({ unread: 21 })).toBe("unreadable");
    expect(why({ unread: 20 })).toBeTypeOf("number");
  });

  it("names the actions that raise the score most, and never the rise itself", () => {
    const s = score({ fresh: 6, known: 60, cycles: 1, rise: 50 });
    expect(topActions(s).map((a) => a.key)).toEqual(["fresh", "known"]);
    expect(topActions(s)[0].gain).toBe(score({ known: 60, cycles: 1, rise: 50 }).score - s.score);
    expect(topActions(score({}))).toEqual([]);
  });

  it("makes an organization's score from the repositories that have one, by size", () => {
    expect(orgScore([])).toBeNull();
    expect(orgScore([{ files: 10, score: null, before: 50 }])).toBeNull();
    expect(orgScore([{ files: 900, score: 60, before: null }, { files: 100, score: 100, before: null }, { files: 0, score: null, before: null }])).toEqual({ score: 64, scored: 2, change: null });
    // The change compares only the repositories that had a score then too.
    expect(orgScore([{ files: 100, score: 80, before: 70 }, { files: 100, score: 20, before: null }])).toEqual({ score: 50, scored: 2, change: 10 });
    // 100 is only for all of them at 100.
    expect(orgScore([{ files: 99_999, score: 100, before: null }, { files: 50, score: 99, before: null }])!.score).toBe(99);
  });
});

const rules = (over: Record<string, Partial<{ new: number; baseline: number; warn: number }>> = {}) =>
  ["layers", "no_cycles", "no_opaque_imports"].map((type) => ({ id: type, type, severity: "block", new: 0, baseline: 0, excepted: 0, warn: 0, ...over[type] }));
const snap = (over: object = {}) => ({
  modules: [], edges: [], rules: rules(), exceptions: [], overrides: [], truncated: false, orgVersion: null,
  totals: { files: 200, modules: 8, new: 0, baseline: 0, excepted: 0, warn: 0, edges: 0 },
  ...over,
});
let commit = 0;
const save = (repo: number, days: number, row: object = {}, data: object | null = snap()) =>
  store.saveSnapshot(db, { repo_id: repo, commit_sha: `c${++commit}`, complete: 1, new_count: 0, baseline_count: 0, excepted_count: 0, warn_count: 0, snapshot_json: JSON.stringify(data), created_at: at(days), ...row });
const one = async (repo = 1) => (await repoHealth(db, [repo], NOW)).get(repo)!;

const users: Record<string, UserRow> = {};
const as = (login: string) => void (me = users[login]);

beforeEach(() => {
  ({ db, raw } = database());
  raw.exec("INSERT INTO orgs (id, installation_id, account_id, account_login, account_type) VALUES (1, 3, 9, 'o', 'Organization'), (2, 4, 10, 'p', 'Organization')");
  for (const [id, name] of [[1, "o/one"], [2, "o/two"], [3, "o/hidden"]] as const) {
    raw.prepare("INSERT INTO repos (id, org_id, github_repo_id, full_name, default_branch, is_private, status) VALUES (?, 1, ?, ?, 'main', 1, 'active')").run(id, 500 + id, name);
  }
  for (const [i, [login, role]] of ([["boss", "owner"], ["lead", "team_leader"], ["dev", "member"]] as const).entries()) {
    raw.prepare("INSERT INTO users (id, github_id, login) VALUES (?, ?, ?)").run(i + 1, 100 + i, login);
    raw.prepare("INSERT INTO memberships (user_id, org_id, role, state) VALUES (?, 1, ?, 'active')").run(i + 1, role);
    for (const r of [1, 2]) raw.prepare("INSERT INTO repo_access (user_id, repo_id, level) VALUES (?, ?, 'write')").run(i + 1, r);
    users[login] = raw.prepare("SELECT * FROM users WHERE id = ?").all(i + 1)[0] as UserRow;
  }
  org = { boss: "admin", lead: "member", dev: "member" };
  perms = { boss: "admin", lead: "write", dev: "write" };
  vi.stubGlobal("fetch", async (url: string) => {
    const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status });
    const login = /(?:memberships|collaborators)\/(\w+)/.exec(String(url))?.[1] ?? "";
    const user = { id: users[login]?.github_id };
    if (url.includes("/memberships/")) return org[login] ? json({ state: "active", role: org[login], user }) : json({}, 404);
    if (url.includes("/collaborators/")) return perms[login] ? json({ permission: perms[login], user }) : json({}, 404);
    return json({}, 500);
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the health of stored checks", () => {
  it("counts each violation once, cycles and opaque imports under their own names", () => {
    const s = snap({ rules: rules({ layers: { new: 2, baseline: 5 }, no_cycles: { new: 1, baseline: 1 }, no_opaque_imports: { warn: 3 } }) });
    expect(factsOf(s as never, { new: 3, baseline: 6, warn: 4, unread: 0, rise: null }, "2026-01-01")).toMatchObject({ fresh: 2, known: 5, warnings: 1, cycles: 2, opaque: 3, rules: 3 });
  });

  it("says why there is none: not set up, no check, a failed one, unread code, no rules", async () => {
    const why = async () => {
      const { health } = await one();
      return health.ok ? health.score : health.why;
    };
    expect(await why()).toBe("no_check");
    raw.exec("UPDATE repos SET status = 'connected' WHERE id = 1");
    expect(await why()).toBe("not_set_up");
    raw.exec("UPDATE repos SET status = 'active' WHERE id = 1");
    await save(1, 10);
    expect(await why()).toBe(100);
    // The newest check is the last word, also when it says less than the one before.
    await save(1, 9, { complete: 0 });
    expect(await why()).toBe("unreadable");
    await save(1, 8, { complete: 0, unchecked_count: 2 });
    expect(await why()).toBe(96);
    await save(1, 7, { complete: 0 }, null);
    expect(await why()).toBe("failed");
    await save(1, 6, {}, snap({ rules: [{ ...rules()[0], type: "advisory" }] }));
    expect(await why()).toBe("no_rules");
  });

  it("hides the number while the last run never ended, and shows it again after one that did", async () => {
    await save(1, 3);
    expect(await store.claimSnapshotRun(db, 1, at(1), at(2))).toBe(true);
    expect((await one()).health).toEqual({ ok: false, why: "failed" });
    // Another run starting does not make the failure look new.
    expect(await store.claimSnapshotRun(db, 1, at(0), at(0))).toBe(true);
    expect((await one()).health).toEqual({ ok: false, why: "failed" });
    await store.finishSnapshotRun(db, 1);
    expect((await one()).health.ok).toBe(true);
  });

  it("lets a later run of the same commit replace one that could not read the code, and no other", async () => {
    await save(1, 3, { commit_sha: "same", complete: 0 }, null);
    await save(1, 2, { commit_sha: "same", baseline_count: 4 });
    await save(1, 1, { commit_sha: "same", baseline_count: 9 });
    expect(raw.prepare("SELECT complete, baseline_count FROM snapshots").all()).toEqual([{ complete: 1, baseline_count: 4 }]);
  });

  it("notices an exception that ran out since the check", async () => {
    const exception = (days: number) => ({ rule: "L", file: "x", owner: "o", expires: at(days).slice(0, 10), expired: false });
    await save(1, 5, {}, snap({ exceptions: [exception(1), exception(-5)] }));
    const { health } = await one();
    expect((health as Score).reasons).toEqual([{ key: "expired", count: 1, lost: 8 }]);
  });

  it("measures the rise against about four weeks before, or the oldest check a week old", async () => {
    expect(await riseBefore(db, 1, NOW, 5)).toBeNull();
    await save(1, 3, { baseline_count: 50 });
    expect(await riseBefore(db, 1, NOW, 5)).toBeNull();
    await save(1, 10, { baseline_count: 4 });
    await save(1, 20, { baseline_count: 3 });
    expect(await riseBefore(db, 1, NOW, 5)).toBe(2);
    await save(1, 40, { baseline_count: 1, new_count: 1 });
    await save(1, 60, { baseline_count: 30 });
    expect(await riseBefore(db, 1, NOW, 5)).toBe(3);
  });

  it("compares with the score that stood a week ago, never with one of another formula", async () => {
    await save(1, 9, { score: 70, score_version: FORMULA_VERSION });
    await save(1, 1, { score: 100, score_version: FORMULA_VERSION });
    expect(await one()).toMatchObject({ before: 70, change: 30 });
    await save(2, 9, { score: 70, score_version: FORMULA_VERSION + 1 });
    await save(2, 1);
    expect(await one(2)).toMatchObject({ before: null, change: null });
  });

  it("draws only scores of one formula, a value a day", () => {
    const row = (days: number, score: number | null, score_version: number | null = FORMULA_VERSION) => ({ created_at: at(days), score, score_version });
    expect(scoreHistory([row(3, 50)], NOW)).toBeNull();
    const h = scoreHistory([row(9, 10, FORMULA_VERSION - 1), row(3, 50), row(2, null, null), row(1, 60)], NOW)!;
    expect(h).toMatchObject({ values: [50, 50, 60, 60], older: true });
    expect(h.days).toHaveLength(4);
  });
});

const html = async (page: Promise<JSX.Element>) => renderToStaticMarkup(await page);
const props = (id: number) => ({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) }) as never;

describe("the score on the pages", () => {
  it("shows the score, its reasons, its change and what to do, on the repository and its Trend page", async () => {
    await save(1, 9, { score: 80, score_version: 1 });
    await save(1, 1, { new_count: 1, baseline_count: 10, score: 83, score_version: 1 }, snap({ rules: rules({ layers: { new: 1, baseline: 10 } }) }));
    as("lead");
    for (const page of [RepoPage, DriftPage]) {
      const out = await html(page(props(1)));
      expect(out).toContain("<strong>83</strong>");
      expect(out).toContain("Up 3 over a week");
      expect(out).toContain("10 known issues");
      expect(out).toContain('href="/repos/1/drift#paydown"');
    }
    expect(await html(DriftPage(props(1)))).toContain("The health score went from 80 to 83");
    // Paydown is not a Member's to start.
    as("dev");
    expect(await html(RepoPage(props(1)))).not.toContain("#paydown");
  });

  it("says why there is no score rather than showing one", async () => {
    as("dev");
    const out = await html(RepoPage(props(1)));
    expect(out).toContain("has not been analysed yet");
    expect(out).not.toContain("out of 100");
  });

  it("ranks the repositories the person can open, and makes the organization's score of those alone", async () => {
    await save(1, 1);
    await save(2, 1, { new_count: 12 });
    await save(3, 1, { new_count: 5000 });
    as("dev");
    const out = await html(OverviewPage(props(1)));
    expect(out.indexOf("o/two")).toBeLessThan(out.indexOf("o/one"));
    expect(out).not.toContain("o/hidden");
    // 66 and 100, of the same size.
    expect(out).toContain('<div class="value">83</div>');
    expect(out).toContain("from 2 of the 2 repositories you can open");
  });
});

describe("the README badge", () => {
  const press = async (action: string, opts: { repo?: number; origin?: string } = {}) => {
    const url = `https://vx.test/api/repos/${opts.repo ?? 1}/badge`;
    const req = Object.assign(new Request(url, { method: "POST", headers: { origin: opts.origin ?? "https://vx.test", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ action }) }), { nextUrl: new URL(url) });
    const res = await badgePost(req as never, { params: Promise.resolve({ id: String(opts.repo ?? 1) }) });
    return new URL(res.headers.get("location")!);
  };
  const show = async (token: string) => {
    const res = await badgeGet(new Request("https://vx.test/x"), { params: Promise.resolve({ token }) });
    return { status: res.status, headers: [...res.headers], body: await res.text() };
  };
  const audits = () => (raw.prepare("SELECT action FROM audit_log ORDER BY id").all() as Array<{ action: string }>).map((a) => a.action);

  it("is off until an Owner or Team Leader with write access turns it on", async () => {
    as("dev");
    expect((await press("on")).searchParams.get("error")).toMatch(/Only an Owner, or a Team Leader/);
    as("lead");
    perms.lead = "read";
    expect((await press("on")).searchParams.get("error")).toMatch(/with write access/);
    perms.lead = "write";
    // On record a Team Leader, but GitHub says they left the organization.
    delete org.lead;
    expect((await press("on")).searchParams.get("error")).toMatch(/Only an Owner/);
    org.lead = "member";
    expect((await press("on", { origin: "https://evil.test" })).pathname).toBe("/dashboard");
    // A Team Leader of other repositories is a Member here.
    raw.exec("UPDATE memberships SET repo_scope = 1 WHERE user_id = 2");
    raw.exec("INSERT INTO leader_repos (org_id, user_id, repo_id) VALUES (1, 2, 2)");
    expect((await press("on")).searchParams.get("error")).toMatch(/Only an Owner/);
    expect(await getBadge(db, 1)).toBeNull();
    expect((await press("on", { repo: 2 })).searchParams.get("error")).toBeNull();
    expect(await getBadge(db, 2)).not.toBeNull();
    as("boss");
    expect((await press("on")).searchParams.get("error")).toBeNull();
    expect((await getBadge(db, 1))!.token).toMatch(/^[\w-]{32}$/);
    expect(audits()).toEqual(["score_badge_on", "score_badge_on"]);
  });

  it("shows the score and nothing else of the repository", async () => {
    await save(1, 1, { new_count: 6 });
    await turnBadgeOn(db, 1, 1, 1);
    const { status, body, headers } = await show(`${(await getBadge(db, 1))!.token}.svg`);
    expect(status).toBe(200);
    expect(body).toContain("75/100");
    expect(body + JSON.stringify(headers)).not.toMatch(/o\/one|main|c\d+\b|rule/);
    expect(Object.fromEntries(headers)).toMatchObject({ "content-type": "image/svg+xml; charset=utf-8", "x-content-type-options": "nosniff", "x-robots-tag": "noindex" });
    // Nothing is made up when there is no score.
    await save(1, 0, { complete: 0 }, null);
    expect((await show(`${(await getBadge(db, 1))!.token}.svg`)).body).toContain("no score yet");
  });

  it("answers a revoked, a replaced, an unknown and a malformed address the same way", async () => {
    await save(1, 1);
    as("boss");
    await press("on");
    const first = (await getBadge(db, 1))!.token;
    // Turning it on again keeps the address; asking for a new one replaces it.
    await press("on");
    expect((await getBadge(db, 1))!.token).toBe(first);
    await press("renew");
    const second = (await getBadge(db, 1))!.token;
    expect(second).not.toBe(first);
    const unknown = await show(`${"A".repeat(32)}.svg`);
    expect(unknown.status).toBe(404);
    expect(await show(`${first}.svg`)).toEqual(unknown);
    expect((await show(`${second}.svg`)).status).toBe(200);
    await press("off");
    expect(await getBadge(db, 1)).toBeNull();
    expect(await show(`${second}.svg`)).toEqual(unknown);
    expect(await show("1.svg")).toEqual(unknown);
    expect(await show(second)).toEqual(unknown);
    expect(audits()).toEqual(["score_badge_on", "score_badge_renewed", "score_badge_off"]);
    // Turned on again, the old addresses stay dead.
    await press("on");
    expect(await show(`${second}.svg`)).toEqual(unknown);
  });

  it("stops when the repository moves to another organization or is removed", async () => {
    await save(1, 1);
    await turnBadgeOn(db, 1, 1, 1);
    const { token } = (await getBadge(db, 1))!;
    raw.exec("UPDATE repos SET org_id = 2 WHERE id = 1");
    expect(await getBadge(db, 1)).toBeNull();
    expect((await show(`${token}.svg`)).status).toBe(404);
    raw.exec("UPDATE repos SET org_id = 1 WHERE id = 1");
    expect((await show(`${token}.svg`)).status).toBe(200);
    await store.removeRepos(db, [501]);
    expect((await show(`${token}.svg`)).status).toBe(404);
  });

  it("gives its address only to those who may turn it off", async () => {
    await turnBadgeOn(db, 1, 1, 1);
    const { token } = (await getBadge(db, 1))!;
    as("lead");
    expect(await html(SettingsPage(props(1)))).toContain(`![Architecture health](https://vx.test/api/badge/${token}.svg)`);
    as("dev");
    const out = await html(SettingsPage(props(1)));
    expect(out).toContain("Health score badge");
    expect(out).not.toContain(token);
  });

  it("is an SVG without scripts or links", () => {
    for (const h of [null, healthOf(clean), healthOf({ ...clean, files: 0 })]) expect(badgeSvg(h)).not.toMatch(/<script|href|<image|<style/);
  });
});
