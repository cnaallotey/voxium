import { beforeEach, describe, expect, it } from "vitest";
import { sealText } from "./notify";
import { database, type Sqlite } from "./test-db";
import { trackerClient, type Fetch } from "./ticket-clients";
import { recoverClaims, runRepoTickets, syncTickets, type TicketEnv } from "./ticket-job";
import { claimLink, deleteTracker, listLinks, reposToSync } from "./ticket-store";
import {
  actionComment,
  adf,
  completedState,
  debtSubject,
  debtTicket,
  doneTransition,
  jiraIssue,
  jiraSite,
  linearIssue,
  mdText,
  parseSubject,
  planDebt,
  planProposals,
  proposalSubject,
  proposalTicket,
  ticketRef,
  type LinkState,
  type ProposalInfo,
} from "./tickets";

const APP = "https://voxium.example";
const repo = { id: 7, fullName: "acme/shop", defaultBranch: "main" };
const proposal = (id: number, status: ProposalInfo["status"], more: Partial<ProposalInfo> = {}): ProposalInfo => ({
  id,
  title: `Change ${id}`,
  summary: "Let billing read users.",
  rationale: "Invoices need names.",
  status,
  pr_number: status === "pending" ? null : 40 + id,
  decided_by: "lead",
  decided_reason: null,
  ...more,
});
const link = (id: number, subject: string, state: LinkState["state"], last_count: number | null = null): LinkState => ({ id, subject, state, last_count });

describe("ticket subjects and references", () => {
  it("round-trip a rule and module, files in no module, and a proposal", () => {
    expect(parseSubject(debtSubject("LAYER01", "billing"))).toEqual({ kind: "debt", rule: "LAYER01", module: "billing" });
    expect(parseSubject(debtSubject("LAYER01", null))).toEqual({ kind: "debt", rule: "LAYER01", module: null });
    expect(parseSubject(debtSubject("R", 'a"]b'))).toEqual({ kind: "debt", rule: "R", module: 'a"]b' });
    expect(parseSubject(proposalSubject(12))).toEqual({ kind: "proposal", id: 12 });
    expect(parseSubject("proposal:x")).toBeNull();
    expect(parseSubject("debt:{")).toBeNull();
  });

  it("make a stable reference that fits a Jira label and says nothing of the subject", async () => {
    const ref = await ticketRef(7, debtSubject("LAYER01", "billing"));
    expect(ref).toMatch(/^voxium-7-[0-9a-f]{12}$/);
    expect(await ticketRef(7, debtSubject("LAYER01", "billing"))).toBe(ref);
    expect(await ticketRef(8, debtSubject("LAYER01", "billing"))).not.toBe(ref);
    expect(ref).not.toContain("billing");
  });
});

describe("ticket payloads", () => {
  it("build a Jira issue for debt, in Atlassian's document format, linking back to Voxium", () => {
    const d = debtTicket(APP, repo, { rule: "LAYER01", module: "billing", count: 3 }, "voxium-7-abc");
    const body = jiraIssue(d, "ARCH", "Task");
    expect(body.fields).toMatchObject({ project: { key: "ARCH" }, issuetype: { name: "Task" }, summary: "Architecture debt: LAYER01 in billing (acme/shop)" });
    expect(body.fields.labels).toEqual(["voxium", "architecture-debt", "voxium-7-abc"]);
    const text = JSON.stringify(body.fields.description);
    expect(text).toContain("3 known issues of the rule LAYER01 in billing");
    expect(body.fields.description.content).toContainEqual({ type: "paragraph", content: [{ type: "text", text: "The debt in Voxium", marks: [{ type: "link", attrs: { href: `${APP}/repos/7/drift` } }] }] });
    expect(text).toContain("Voxium reference: voxium-7-abc");
  });

  it("keep names from a repository as text: no control characters, and Markdown that cannot link or mention in Linear", () => {
    const d = debtTicket(APP, repo, { rule: "R1", module: "[x](https://evil.example) @all‮\u0007", count: 1 }, "voxium-7-abc");
    expect(d.title).not.toMatch(/[‮\u0007]/);
    const issue = linearIssue(d, "team-1");
    expect(issue.teamId).toBe("team-1");
    expect(issue.description).not.toContain("[x](https://evil.example)");
    expect(issue.description).toContain("\\[x\\]\\(https://evil.example\\) \\@all");
    expect(issue.description).toContain(`[The debt in Voxium](${APP}/repos/7/drift)`);
    expect(issue.description).toContain("Voxium reference: voxium-7-abc");
    expect(mdText("a_b*c")).toBe("a\\_b\\*c");
    // Files in no module are said in words, and one known issue is singular.
    expect(debtTicket(APP, repo, { rule: "R1", module: null, count: 1 }, "r").paragraphs[0]).toContain("1 known issue of the rule R1 in files outside the modules");
  });

  it("build a proposal ticket with its words, the approver, and links to the proposal and its pull request", () => {
    const d = proposalTicket(APP, repo, proposal(5, "pr_open"), "voxium-7-def");
    expect(d.title).toBe("Architecture change: Change 5 (acme/shop)");
    expect(d.paragraphs.join("\n")).toContain("approved by lead");
    expect(d.paragraphs).toContain("Why: Invoices need names.");
    expect(d.links).toEqual([
      { label: "Proposal #5 in Voxium", url: `${APP}/repos/7/proposals/5` },
      { label: "Pull request #45", url: "https://github.com/acme/shop/pull/45" },
    ]);
    expect(d.labels).toContain("architecture-change");
  });

  it("put text only in text nodes", () => {
    expect(adf(["<b>hi</b>", ""])).toEqual({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "<b>hi</b>" }] }] });
  });
});

describe("planning debt tickets", () => {
  const debt = [
    { rule: "L1", module: "billing", count: 2 },
    { rule: "L1", module: "users", count: 9 },
    { rule: "D1", module: null, count: 4 },
  ];

  it("make one ticket per group without one, the largest first, and only when asked", () => {
    expect(planDebt(debt, [], { create: false })).toEqual([]);
    const plan = planDebt(debt, [], { create: true });
    expect(plan.map((a) => a.kind === "create" && a.group.module)).toEqual(["users", null, "billing"]);
    expect(planDebt(debt, [], { create: true, max: 1 })).toHaveLength(1);
  });

  it("never make a second ticket, in whatever state the first is", () => {
    const links = [link(1, debtSubject("L1", "billing"), "open", 2), link(2, debtSubject("L1", "users"), "creating"), link(3, debtSubject("D1", null), "open", 4)];
    expect(planDebt(debt, links, { create: true })).toEqual([]);
  });

  it("comment when debt goes down, remember when it goes up, resolve when it is gone, and say when it comes back", () => {
    const links = [
      link(1, debtSubject("L1", "billing"), "open", 5),
      link(2, debtSubject("L1", "users"), "open", 3),
      link(3, debtSubject("OLD", "x"), "open", 1),
      link(4, debtSubject("D1", null), "resolved", 0),
      link(5, debtSubject("GONE", null), "resolved", 0),
    ];
    expect(planDebt(debt, links, { create: true })).toEqual([
      { kind: "count", linkId: 2, now: 9 },
      { kind: "reopen", linkId: 4, now: 4 },
      { kind: "progress", linkId: 1, before: 5, now: 2 },
      { kind: "resolve", linkId: 3, before: 1 },
    ]);
    expect(actionComment({ kind: "progress", linkId: 1, before: 5, now: 2 })).toBe("3 of 5 known issues paid down. 2 known issues left.");
    expect(actionComment({ kind: "resolve", linkId: 3, before: 1 })).toContain("Resolved by Voxium");
  });

  it("do nothing without a debt list, so no ticket is resolved on a guess", () => {
    expect(planDebt(undefined, [link(1, debtSubject("L1", "billing"), "open", 5)], { create: true })).toEqual([]);
    // An empty list is a real answer: everything is paid.
    expect(planDebt([], [link(1, debtSubject("L1", "billing"), "open", 5)], { create: true })).toEqual([{ kind: "resolve", linkId: 1, before: 5 }]);
  });
});

describe("planning proposal tickets", () => {
  it("make tickets only for approved proposals whose pull request is open, and resolve them when merged or turned down", () => {
    const ps = [proposal(1, "pending"), proposal(2, "pr_open"), proposal(3, "merged"), proposal(4, "rejected", { decided_reason: "Not now" }), proposal(5, "merged")];
    const links = [link(10, proposalSubject(3), "open"), link(11, proposalSubject(4), "open"), link(12, proposalSubject(5), "resolved")];
    const plan = planProposals(ps, links, { create: true });
    expect(plan).toEqual([
      { kind: "create", proposal: ps[1] },
      { kind: "resolve", linkId: 10, proposalId: 3, outcome: "merged", reason: null },
      { kind: "resolve", linkId: 11, proposalId: 4, outcome: "rejected", reason: "Not now" },
    ]);
    expect(actionComment(plan[2])).toBe("The change was turned down: Not now Resolved by Voxium.");
    expect(planProposals(ps, links, { create: false }).map((a) => a.kind)).toEqual(["resolve", "resolve"]);
  });
});

describe("tracker helpers", () => {
  it("accept only Jira Cloud sites, and find the way to done", () => {
    expect(jiraSite("acme.atlassian.net")).toBe("https://acme.atlassian.net");
    expect(jiraSite("https://Acme.atlassian.net/")).toBe("https://acme.atlassian.net");
    for (const bad of ["https://acme.atlassian.net.evil.com", "http://acme.atlassian.net", "https://evil.com/acme.atlassian.net", "https://a.b.atlassian.net", "https://127.0.0.1"]) expect(jiraSite(bad)).toBeNull();
    expect(doneTransition([{ id: "1", to: { statusCategory: { key: "indeterminate" } } }, { id: "31", to: { statusCategory: { key: "done" } } }])).toBe("31");
    expect(doneTransition([{ id: "1" }])).toBeNull();
    expect(completedState([{ id: "b", type: "completed", position: 2 }, { id: "a", type: "completed", position: 1 }, { id: "c", type: "started", position: 0 }])).toBe("a");
  });
});

/** A Jira site in memory, which records each request. */
function fakeJira(opts: { failCreate?: boolean; noDone?: boolean } = {}) {
  const issues = new Map<string, { key: string; labels: string[]; status: string; comments: string[] }>();
  const calls: string[] = [];
  let next = 100;
  const f: Fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url.pathname}`);
    expect(url.origin).toBe("https://acme.atlassian.net");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Basic ${btoa("bot@acme.test:jira-token-0123456789abcdef")}`);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    let m: RegExpExecArray | null;
    if (method === "POST" && url.pathname === "/rest/api/3/issue") {
      if (opts.failCreate) return json({}, 500);
      const id = String(next++);
      issues.set(id, { key: `ARCH-${id}`, labels: body.fields.labels, status: "To Do", comments: [] });
      return json({ id, key: `ARCH-${id}` }, 201);
    }
    if ((m = /^\/rest\/api\/3\/issue\/(\d+)\/comment$/.exec(url.pathname))) {
      issues.get(m[1])!.comments.push(JSON.stringify(body.body));
      return json({ id: "c" }, 201);
    }
    if ((m = /^\/rest\/api\/3\/issue\/(\d+)\/transitions$/.exec(url.pathname))) {
      if (method === "GET") return json({ transitions: opts.noDone ? [] : [{ id: "31", to: { statusCategory: { key: "done" } } }] });
      issues.get(m[1])!.status = "Done";
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/rest/api/3/search/jql") {
      const label = /labels = "([^"]+)"/.exec(body.jql)![1];
      const hit = [...issues].find(([, i]) => i.labels.includes(label));
      return json({ issues: hit ? [{ id: hit[0], key: hit[1].key }] : [] });
    }
    return json({}, 404);
  };
  return { f, issues, calls };
}

describe("making and following tickets", () => {
  let db: ReturnType<typeof database>["db"];
  let raw: Sqlite;
  let env: TicketEnv;
  const now = new Date("2026-12-12T10:00:00Z");

  const snapshot = (debt: unknown, complete = 1, sha = `c${Math.random()}`) =>
    raw
      .prepare("INSERT INTO snapshots (repo_id, commit_sha, complete, snapshot_json, created_at) VALUES (7, ?, ?, ?, datetime('now', ?))")
      .run(sha, complete, JSON.stringify({ modules: [], edges: [], rules: [], exceptions: [], totals: {}, overrides: [], truncated: false, ...(debt === undefined ? {} : { debt }) }), `+${raw.prepare("SELECT COUNT(*) AS n FROM snapshots").all().length} seconds`);

  beforeEach(async () => {
    ({ db, raw } = database());
    env = { DB: db, APP_URL: APP, SESSION_SECRET: "test-session-secret" };
    raw.exec("INSERT INTO users (id, github_id, login) VALUES (1, 11, 'owner')");
    raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'acme', 'Organization'), (2, 4, 'other', 'Organization')");
    raw.exec("INSERT INTO repos (id, org_id, github_repo_id, full_name, status) VALUES (7, 1, 77, 'acme/shop', 'active')");
    raw
      .prepare("INSERT INTO ticket_trackers (id, org_id, kind, site, account, display_name, token_enc, token_hint) VALUES (1, 1, 'jira', 'https://acme.atlassian.net', 'bot@acme.test', 'Voxium bot', ?, '…cdef')")
      .run(await sealText(env.SESSION_SECRET, "jira-token-0123456789abcdef", "jira"));
    raw.exec("INSERT INTO repo_ticket_targets (repo_id, tracker_id, project, project_key, project_name, issue_type) VALUES (7, 1, 'ARCH', 'ARCH', 'Architecture', 'Task')");
  });

  it("make one ticket per group and approved proposal, and none the second time", async () => {
    snapshot([
      { rule: "L1", module: "billing", count: 2 },
      { rule: "L1", module: "users", count: 5 },
    ]);
    raw.exec("INSERT INTO proposals (id, repo_id, source, source_key, requester_github_id, requester_login, title, summary, rationale, status, pr_number, decided_by) VALUES (3, 7, 'web', 'k3', 11, 'dev', 'Let billing read users', 's', 'r', 'pr_open', 9, 'owner'), (4, 7, 'web', 'k4', 11, 'dev', 'Pending', 's', 'r', 'pending', NULL, NULL)");
    const jira = fakeJira();
    const first = await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f });
    expect(first).toMatchObject({ created: 3, failed: 0, skipped: null, noDebt: false });
    expect(jira.issues.size).toBe(3);
    const links = await listLinks(db, 7);
    expect(links.map((l) => [l.subject, l.state, l.external_key, l.last_count])).toEqual([
      [debtSubject("L1", "users"), "open", "ARCH-100", 5],
      [debtSubject("L1", "billing"), "open", "ARCH-101", 2],
      [proposalSubject(3), "open", "ARCH-102", null],
    ]);
    expect(links[0].url).toBe("https://acme.atlassian.net/browse/ARCH-100");
    const again = await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f });
    expect(again.created).toBe(0);
    expect(jira.issues.size).toBe(3);
  });

  it("make one ticket when two runs meet", async () => {
    snapshot([{ rule: "L1", module: "billing", count: 2 }]);
    const jira = fakeJira();
    const runs = await Promise.all([1, 2, 3].map(() => runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f })));
    expect(runs.reduce((n, r) => n + r.created, 0)).toBe(1);
    expect(jira.issues.size).toBe(1);
  });

  it("give the claim back when the tracker fails, so a later run makes the ticket", async () => {
    snapshot([{ rule: "L1", module: "billing", count: 2 }]);
    expect(await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: fakeJira({ failCreate: true }).f })).toMatchObject({ created: 0, failed: 1 });
    expect(await listLinks(db, 7)).toEqual([]);
    const jira = fakeJira();
    expect((await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f })).created).toBe(1);
  });

  it("comment as debt is paid down, resolve the ticket when none is left, and touch nothing from an incomplete analysis", async () => {
    snapshot([{ rule: "L1", module: "billing", count: 5 }]);
    const jira = fakeJira();
    await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f });
    snapshot([{ rule: "L1", module: "billing", count: 2 }]);
    expect(await runRepoTickets(env, 7, { create: false, userId: null, now, fetch: jira.f })).toMatchObject({ commented: 1, resolved: 0 });
    expect(jira.issues.get("100")!.comments[0]).toContain("3 of 5 known issues paid down");
    // An analysis that could not read everything says nothing about what was paid.
    snapshot([], 0);
    expect(await runRepoTickets(env, 7, { create: false, userId: null, now, fetch: jira.f })).toMatchObject({ resolved: 0, noDebt: true });
    expect(jira.issues.get("100")!.status).toBe("To Do");
    // A snapshot from before debt was listed neither.
    snapshot(undefined);
    expect((await runRepoTickets(env, 7, { create: false, userId: null, now, fetch: jira.f })).resolved).toBe(0);
    snapshot([]);
    expect((await runRepoTickets(env, 7, { create: false, userId: null, now, fetch: jira.f })).resolved).toBe(1);
    expect(jira.issues.get("100")!.status).toBe("Done");
    expect((await listLinks(db, 7))[0]).toMatchObject({ state: "resolved", last_count: 0 });
    // Back again: said on the same ticket, never a new one.
    snapshot([{ rule: "L1", module: "billing", count: 1 }]);
    expect(await runRepoTickets(env, 7, { create: true, userId: null, now, fetch: jira.f })).toMatchObject({ created: 0, commented: 1 });
    expect(jira.issues.size).toBe(1);
  });

  it("resolve a proposal's ticket when its pull request is merged", async () => {
    raw.exec("INSERT INTO proposals (id, repo_id, source, source_key, requester_github_id, requester_login, title, summary, rationale, status, pr_number) VALUES (3, 7, 'web', 'k3', 11, 'dev', 'T', 's', 'r', 'pr_open', 9)");
    const jira = fakeJira();
    await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f });
    raw.exec("UPDATE proposals SET status = 'merged' WHERE id = 3");
    expect((await runRepoTickets(env, 7, { create: false, userId: null, now, fetch: jira.f })).resolved).toBe(1);
    expect(jira.issues.get("100")!.comments[0]).toContain("was merged");
  });

  it("make tickets on its own only where asked, and only for proposals since then", async () => {
    snapshot([{ rule: "L1", module: "billing", count: 2 }]);
    raw.exec("INSERT INTO proposals (id, repo_id, source, source_key, requester_github_id, requester_login, title, summary, rationale, status, pr_number, created_at) VALUES (3, 7, 'web', 'k3', 11, 'dev', 'Old', 's', 'r', 'pr_open', 9, '2026-01-01 00:00:00'), (4, 7, 'web', 'k4', 11, 'dev', 'New', 's', 'r', 'pr_open', 10, '2026-12-12 09:00:00')");
    const jira = fakeJira();
    expect(await reposToSync(db)).toEqual([]);
    expect((await syncTickets(env, now, jira.f)).created).toBe(0);
    raw.exec("UPDATE repo_ticket_targets SET auto_debt = 1, auto_proposals = 1, auto_since = '2026-12-01 00:00:00'");
    expect(await syncTickets(env, now, jira.f)).toMatchObject({ repos: 1, created: 2 });
    expect((await listLinks(db, 7)).map((l) => l.subject)).toEqual([debtSubject("L1", "billing"), proposalSubject(4)]);
  });

  it("find the ticket of a claim whose run died, or give the claim up", async () => {
    const jira = fakeJira();
    const subject = debtSubject("L1", "billing");
    const ref = await ticketRef(7, subject);
    // A run made the ticket and died before recording it.
    await trackerClient({ kind: "jira", site: "https://acme.atlassian.net", account: "bot@acme.test", token: "jira-token-0123456789abcdef" }, jira.f).create(
      debtTicket(APP, repo, { rule: "L1", module: "billing", count: 2 }, ref),
      { project: "ARCH", issueType: "Task" },
    );
    await claimLink(db, { repo_id: 7, subject, ref, tracker_id: 1, kind: "jira", created_by: null, now: "2026-12-12 09:00:00" });
    await claimLink(db, { repo_id: 7, subject: debtSubject("L1", "users"), ref: await ticketRef(7, debtSubject("L1", "users")), tracker_id: 1, kind: "jira", created_by: null, now: "2026-12-12 09:00:00" });
    // A recent claim is left to its run.
    await claimLink(db, { repo_id: 7, subject: proposalSubject(1), ref: "voxium-7-000000000000", tracker_id: 1, kind: "jira", created_by: null, now: "2026-12-12 09:50:00" });
    await recoverClaims(env, now, jira.f);
    expect((await listLinks(db, 7)).map((l) => [l.subject, l.state, l.external_key])).toEqual([
      [subject, "open", "ARCH-100"],
      [proposalSubject(1), "creating", null],
    ]);
  });

  it("make no second ticket after the tracker is disconnected and connected again", async () => {
    snapshot([{ rule: "L1", module: "billing", count: 2 }]);
    const jira = fakeJira();
    await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f });
    expect(await deleteTracker(db, 1, "jira")).toBe(true);
    // The destination goes with it; the ticket stays known, without its tracker.
    expect(raw.prepare("SELECT COUNT(*) AS n FROM repo_ticket_targets").all()).toEqual([{ n: 0 }]);
    expect((await listLinks(db, 7)).map((l) => [l.tracker_id, l.external_key])).toEqual([[null, "ARCH-100"]]);
    raw
      .prepare("INSERT INTO ticket_trackers (id, org_id, kind, site, account, display_name, token_enc, token_hint) VALUES (2, 1, 'jira', 'https://acme.atlassian.net', 'bot@acme.test', 'Voxium bot', ?, '…cdef')")
      .run(await sealText(env.SESSION_SECRET, "jira-token-0123456789abcdef", "jira"));
    raw.exec("INSERT INTO repo_ticket_targets (repo_id, tracker_id, project, project_key, project_name, issue_type) VALUES (7, 2, 'ARCH', 'ARCH', 'Architecture', 'Task')");
    expect(await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f })).toMatchObject({ created: 0, failed: 0 });
    expect(jira.issues.size).toBe(1);
  });

  it("never use another organization's tracker", async () => {
    raw.exec("UPDATE ticket_trackers SET org_id = 2");
    snapshot([{ rule: "L1", module: "billing", count: 2 }]);
    const jira = fakeJira();
    expect((await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f })).skipped).toBeTruthy();
    expect(jira.calls).toEqual([]);
  });

  it("stay within the requests a run may send", async () => {
    snapshot(Array.from({ length: 8 }, (_, i) => ({ rule: "L1", module: `m${i}`, count: i + 1 })));
    const jira = fakeJira();
    const run = await runRepoTickets(env, 7, { create: true, userId: 1, now, fetch: jira.f, maxRequests: 5 });
    expect(run).toMatchObject({ created: 3, more: true });
    expect(jira.calls.length).toBeLessThanOrEqual(5);
  });
});

describe("the Linear client", () => {
  it("sends the key as is to Linear's API only, and resolves through the team's completed state", async () => {
    const sent: Array<{ query: string; variables: Record<string, unknown> }> = [];
    const f: Fetch = async (input, init) => {
      expect(String(input)).toBe("https://api.linear.app/graphql");
      expect(new Headers(init?.headers).get("authorization")).toBe("lin_api_0123456789abcdefghij");
      const body = JSON.parse(String(init!.body));
      sent.push(body);
      const data = body.query.includes("issueCreate")
        ? { issueCreate: { success: true, issue: { id: "uuid-1", identifier: "ENG-1", url: "javascript:alert(1)" } } }
        : body.query.includes("states")
          ? { issue: { team: { states: { nodes: [{ id: "s-done", type: "completed", position: 3 }] } } } }
          : { commentCreate: { success: true }, issueUpdate: { success: true } };
      return new Response(JSON.stringify({ data }), { status: 200 });
    };
    const c = trackerClient({ kind: "linear", site: "https://linear.app/acme", account: null, token: "lin_api_0123456789abcdefghij" }, f);
    const made = await c.create(debtTicket(APP, repo, { rule: "L1", module: "m", count: 1 }, "voxium-7-abc"), { project: "team-1", issueType: null });
    // An address that is not Linear's is never shown as a link.
    expect(made).toEqual({ id: "uuid-1", key: "ENG-1", url: "https://linear.app/issue/ENG-1" });
    expect(sent[0].variables.input).toMatchObject({ teamId: "team-1" });
    expect(await c.resolve("uuid-1", "Done.")).toBe(true);
    expect(sent.at(-1)!.variables).toEqual({ id: "uuid-1", input: { stateId: "s-done" } });
    expect(c.requests()).toBe(4);
  });
});
