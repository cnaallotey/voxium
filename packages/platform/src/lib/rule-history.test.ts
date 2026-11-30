import { describe, expect, it } from "vitest";
import { listRuleDecisions, ruleHistory } from "./rule-history";
import { saveDecision, type Decision } from "./store";
import { database } from "./test-db";

const d = (pr: number, kind: Decision["kind"], changes: string[], extra: Partial<Decision> = {}): Decision => ({
  github_repo_id: 1, pr_number: pr, kind, title: `#${pr}`, changes, reason: null, approved_by: null, merged_by: "boss", head_sha: "x", merged_at: `2026-0${pr}-01 10:00:00`, ...extra,
});
// Newest first, as the log is read.
const log = [
  d(5, "approved", ["Rule DEP01 now also leaves out module data"], { approved_by: "lead" }),
  d(4, "approved", ["Adds rule DEP010 [block]: another rule"]),
  d(3, "self_approved", ["Adds rule DEP01 [block]: UI never calls services."], { approved_by: "boss", reason: "Keeps the UI thin." }),
  d(2, "approved", ["Adds organization rule ORG-NO-LODASH from version 1 [block]: No lodash."]),
  d(1, "setup", ["Adds the architecture rules, with layers ui > services > data"]),
];

describe("where a rule came from", () => {
  it("finds the change that added it, by its whole id, and the newest change since", () => {
    const h = ruleHistory(log, "DEP01");
    expect(h.added?.pr_number).toBe(3);
    expect(h.changed?.pr_number).toBe(5);
    expect(ruleHistory(log, "DEP010").added?.pr_number).toBe(4);
    expect(ruleHistory(log, "DEP010").changed).toBeNull();
    expect(ruleHistory(log, "ORG-NO-LODASH").added?.pr_number).toBe(2);
  });

  it("names the setup for a rule there from the start, and nothing without a log", () => {
    expect(ruleHistory(log, "LAYER01")).toEqual({ added: log[4], changed: null });
    expect(ruleHistory([], "LAYER01")).toEqual({ added: null, changed: null });
    expect(ruleHistory(log, "DEP0.")).toEqual({ added: log[4], changed: null });
  });
});

describe("the decisions read for a rule", () => {
  it("reach its origin however many changes came after it", async () => {
    const { db } = database();
    const at = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 3_600_000).toISOString().replace("T", " ").slice(0, 19);
    await saveDecision(db, d(1, "setup", ["Adds the architecture rules"], { merged_at: at(1) }));
    await saveDecision(db, d(2, "approved", ["Adds rule DEP01 [block]: UI never calls services."], { approved_by: "lead", merged_at: at(2) }));
    // More later changes than one page of the log holds.
    for (let pr = 3; pr < 300; pr++) await saveDecision(db, d(pr, "approved", [`Adds rule R${pr} [block]: another`], { merged_at: at(pr) }));
    await saveDecision(db, d(300, "approved", ["Rule DEP01 now also leaves out module data"], { merged_at: at(300) }));
    const read = await listRuleDecisions(db, 1, ["DEP01", "LAYER01"]);
    expect(ruleHistory(read, "DEP01")).toMatchObject({ added: { pr_number: 2 }, changed: { pr_number: 300 } });
    expect(ruleHistory(read, "LAYER01")).toMatchObject({ added: { pr_number: 1, kind: "setup" }, changed: null });
    expect(read.map((x) => x.pr_number)).toEqual([300, 2, 1]);
    expect(await listRuleDecisions(db, 1, [])).toEqual([]);
  });
});
