import { describe, expect, it } from "vitest";
import { agentReport, buildAgentReport, readAgentChecks, type CheckRow } from "./agent-report";
import { saveBitbucketCheck } from "./bitbucket-store";
import { saveGitlabCheck } from "./gitlab-store";
import { saveAnalysis } from "./store";
import { reportStory } from "../components/agent-report";
import { database } from "./test-db";

// A Saturday: the window's newest week starts on Monday 2026-12-07.
const NOW = new Date("2026-12-12T12:00:00Z");

let n = 0;
const check = (agent: string, at: string, rules: string[] = [], pr = ++n, repo = 1): CheckRow => ({
  repo_id: repo,
  pr_number: pr,
  agent,
  created_at: `${at} 10:00:00`,
  new_violations: rules.length,
  rules: JSON.stringify(rules),
});

describe("buildAgentReport", () => {
  it("has the twelve Mondays up to this week", () => {
    const r = buildAgentReport([], NOW);
    expect(r.weeks).toHaveLength(12);
    expect(r.weeks.at(-1)).toBe("2026-12-07");
    expect(r.weeks[0]).toBe("2026-09-21");
    expect(r.agents).toEqual([]);
    expect(r.totals).toEqual({ prs: 0, agentPrs: 0, agentBroke: 0, humanPrs: 0, humanBroke: 0 });
  });

  it("counts pull requests, not checks, and a pull request that broke a rule once as broken", () => {
    const r = buildAgentReport(
      [
        check("claude", "2026-12-01", ["LAYER01"], 1),
        check("claude", "2026-12-02", [], 1), // fixed by a later push: still broke a rule
        check("claude", "2026-12-03", [], 2),
        check("cursor", "2026-12-03", ["CYCLE01", "LAYER01"], 3),
        check("human", "2026-12-04", [], 4),
        check("human", "2026-12-04", ["LAYER01"], 5),
        check("bot", "2026-12-04", [], 6),
      ],
      NOW,
    );
    const claude = r.agents.find((a) => a.id === "claude")!;
    expect(claude).toMatchObject({ name: "Claude Code", prs: 2, broke: 1, rate: 0.5, rules: [{ id: "LAYER01", prs: 1 }] });
    expect(r.agents.find((a) => a.id === "cursor")).toMatchObject({ prs: 1, broke: 1, rate: 1 });
    expect(r.totals).toEqual({ prs: 6, agentPrs: 3, agentBroke: 2, humanPrs: 2, humanBroke: 1 });
    expect(r.rules).toEqual([{ id: "LAYER01", prs: 2 }, { id: "CYCLE01", prs: 1 }]);
    // Coding agents first, by pull requests, then bots, then people.
    expect(r.agents.map((a) => a.id)).toEqual(["claude", "cursor", "bot", "human"]);
  });

  it("counts each rule once a pull request, however many checks broke it", () => {
    const r = buildAgentReport([check("devin", "2026-12-01", ["LAYER01"], 9), check("devin", "2026-12-02", ["LAYER01", "SIZE01"], 9)], NOW);
    expect(r.agents[0].rules).toEqual([{ id: "LAYER01", prs: 1 }, { id: "SIZE01", prs: 1 }]);
  });

  it("puts a pull request in the week of its first check, as the agent of its newest", () => {
    const r = buildAgentReport([check("human", "2026-11-24", [], 7), check("copilot", "2026-12-08", ["LAYER01"], 7)], NOW);
    expect(r.agents.map((a) => a.id)).toEqual(["copilot"]);
    expect(r.weekly.copilot.at(-3)).toEqual({ prs: 1, broke: 1 }); // week of 2026-11-23
    expect(r.weekly.copilot.at(-1)).toEqual({ prs: 0, broke: 0 });
    expect(r.weekly.agents.at(-3)).toEqual({ prs: 1, broke: 1 });
  });

  it("leaves out checks before the window", () => {
    const r = buildAgentReport([check("claude", "2026-09-01", ["LAYER01"])], NOW);
    expect(r.totals.prs).toBe(0);
  });

  it("keeps the same number in different repositories apart", () => {
    const r = buildAgentReport([check("claude", "2026-12-01", [], 1, 1), check("claude", "2026-12-01", [], 1, 2)], NOW);
    expect(r.agents[0].prs).toBe(2);
  });

  it("says whether an agent gets better, from the newest four weeks against the four before", () => {
    const span = (agent: string, start: string, broke: number, of: number) =>
      Array.from({ length: of }, (_, i) => check(agent, start, i < broke ? ["LAYER01"] : []));
    const rows = [
      ...span("claude", "2026-10-20", 3, 4), // 75% before
      ...span("claude", "2026-11-20", 1, 4), // 25% recently
      ...span("cursor", "2026-10-20", 0, 4),
      ...span("cursor", "2026-11-20", 2, 4),
      ...span("codex", "2026-10-20", 1, 4),
      ...span("codex", "2026-11-20", 1, 4),
      ...span("devin", "2026-11-20", 1, 4), // nothing before
    ];
    const r = buildAgentReport(rows, NOW);
    const by = (id: string) => r.agents.find((a) => a.id === id)!;
    expect(by("claude")).toMatchObject({ direction: "better", before: 0.75, recent: 0.25 });
    expect(by("cursor").direction).toBe("worse");
    expect(by("codex").direction).toBe("steady");
    expect(by("devin")).toMatchObject({ direction: "unknown", before: null, recent: 0.25 });
  });

  it("survives rules it cannot read", () => {
    const r = buildAgentReport([{ ...check("claude", "2026-12-01"), rules: "not json", new_violations: 1 }, { ...check("claude", "2026-12-01"), rules: null }], NOW);
    expect(r.agents[0]).toMatchObject({ prs: 2, broke: 1, rules: [] });
  });
});

describe("readAgentChecks", () => {
  it("reads the agent and the rule ids of stored checks, and nothing without an agent", async () => {
    const { db, raw } = database();
    raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization')");
    raw.exec("INSERT INTO repos (id, org_id, github_repo_id, full_name, status) VALUES (1, 1, 77, 'o/a', 'active'), (2, 1, 78, 'o/b', 'active')");
    const v = (ruleId: string) => ({ id: `${ruleId}:x`, ruleId, severity: "block", file: "x.ts", line: 1, message: "m" });
    await saveAnalysis(db, {
      repo_id: 1, kind: "pr_check", commit_sha: "a", pr_number: 1, new_violations: 3,
      summary: { state: "failure", newViolations: [v("LAYER01"), v("LAYER01"), v("CYCLE01")] },
      agent: { agent: "claude", signal: "branch" },
    });
    await saveAnalysis(db, { repo_id: 2, kind: "pr_check", commit_sha: "b", pr_number: 2, summary: { state: "success", newViolations: [] }, agent: { agent: "human", signal: "none" } });
    await saveAnalysis(db, { repo_id: 1, kind: "pr_check", commit_sha: "c", pr_number: 3, summary: { state: "success" } }); // before agents were told
    await saveAnalysis(db, { repo_id: 1, kind: "inference", summary: {} });
    raw.exec("UPDATE analyses SET created_at = '2026-12-10 09:00:00'");

    const rows = await readAgentChecks(db, [1, 2], NOW);
    expect(rows).toHaveLength(2);
    const claude = rows.find((r) => r.agent === "claude")!;
    expect(JSON.parse(claude.rules!).sort()).toEqual(["CYCLE01", "LAYER01"]);
    expect(JSON.parse(rows.find((r) => r.agent === "human")!.rules!)).toEqual([]);
    expect(await readAgentChecks(db, [2], NOW)).toHaveLength(1);
    expect(await readAgentChecks(db, [], NOW)).toEqual([]);

    raw.exec("UPDATE analyses SET created_at = '2026-08-01 09:00:00' WHERE pr_number = 2");
    const report = await agentReport(db, [1, 2], NOW);
    expect(report.agents.map((a) => [a.id, a.prs, a.broke])).toEqual([["claude", 1, 1]]);
    expect(report.rules.map((r) => r.id)).toEqual(["CYCLE01", "LAYER01"]);
  });
});

describe("merge requests and Bitbucket pull requests", () => {
  it("count beside GitHub's, each host's numbers kept apart, only when asked for", async () => {
    const { db, raw } = database();
    raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization')");
    raw.exec("INSERT INTO repos (id, org_id, github_repo_id, full_name, status) VALUES (1, 1, 77, 'o/a', 'active')");
    raw.exec("INSERT INTO gitlab_projects (id, org_id, host, project_id, path, default_branch, token_enc, hook_secret_hash) VALUES (1, 1, 'https://gitlab.com', 7, 'g/a', 'main', 'x', 'y')");
    raw.exec("INSERT INTO bitbucket_repos (id, org_id, repo_uuid, workspace, full_name, default_branch, token_enc, hook_secret_enc) VALUES (1, 1, '{r}', 'ws', 'ws/a', 'main', 'x', 'y')");
    const summary = (rule?: string) => ({ state: rule ? "failure" : "success", newViolations: rule ? [{ id: `${rule}:x`, ruleId: rule, severity: "block", file: "x.ts", line: 1, message: "m" }] : [] });
    // The same repository id and the same number on every host.
    await saveAnalysis(db, { repo_id: 1, kind: "pr_check", commit_sha: "a", pr_number: 3, summary: summary(), agent: { agent: "claude", signal: "branch" } });
    const store = { head_sha: "h", target_branch: "main", state: "failure" as const, description: "d" };
    await saveGitlabCheck(db, { ...store, gl_project_id: 1, mr_iid: 3, summary_json: JSON.stringify(summary("LAYER01")), agent: { agent: "claude", signal: "commit" } });
    await saveBitbucketCheck(db, { ...store, bb_repo_id: 1, pr_id: 3, summary_json: JSON.stringify(summary("CYCLE01")), agent: { agent: "cursor", signal: "commit" } });
    // Stored before agents were told: left out.
    raw.exec("INSERT INTO gitlab_checks (gl_project_id, mr_iid, head_sha, target_branch, state, description, summary_json) VALUES (1, 4, 'h', 'main', 'success', 'd', '{}')");
    for (const t of ["analyses", "gitlab_checks", "bitbucket_checks"]) raw.exec(`UPDATE ${t} SET created_at = '2026-12-10 09:00:00'`);

    const all = await agentReport(db, [1], NOW, { gitlab: [1], bitbucket: [1] });
    expect(all.agents.map((a) => [a.id, a.prs, a.broke])).toEqual([["claude", 2, 1], ["cursor", 1, 1]]);
    expect(all.rules.map((x) => x.id)).toEqual(["CYCLE01", "LAYER01"]);
    expect((await agentReport(db, [1], NOW)).totals.prs).toBe(1);
    expect((await agentReport(db, [], NOW, { gitlab: [2], bitbucket: [2] })).totals.prs).toBe(0);
  });
});

describe("reportStory", () => {
  const many = (agent: string, broke: number, of: number) => Array.from({ length: of }, (_, i) => check(agent, "2026-12-01", i < broke ? ["LAYER01"] : []));
  it("names the agent that breaks rules most, among those with enough pull requests", () => {
    const r = buildAgentReport([...many("cursor", 2, 4), ...many("claude", 1, 4), ...many("devin", 1, 1)], NOW);
    expect(reportStory(r)).toBe("Cursor broke a rule in 50% of its pull requests, the most of any coding agent.");
  });
  it("says when no agent broke a rule, when there are too few, and nothing without agents", () => {
    expect(reportStory(buildAgentReport(many("claude", 0, 3), NOW))).toBe("No coding agent broke a rule in the last 12 weeks.");
    expect(reportStory(buildAgentReport(many("claude", 1, 2), NOW))).toBe("Claude Code opened 2 checked pull requests: too few to say yet.");
    expect(reportStory(buildAgentReport(many("human", 1, 5), NOW))).toBeNull();
  });
});
