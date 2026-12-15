import { ARCH_FILE_PATH, describeInfraCheck, type Architecture, type Rule, type Snapshot } from "@voxium/core";
import { line } from "./ai";
import { mentions, words } from "./ask-facts";
import { DECISION_LABEL } from "./decisions";
import type { Decision, ProposalRow } from "./store";

/*
 * What an answer about the architecture may rest on: the rules, modules, layers and exceptions of the default branch,
 * the last map, the decision log and the change requests of one repository. Never code. Each source has a short id,
 * which is all the model may cite, and a link that only Voxium builds.
 */

export type SourceKind = "layers" | "module" | "rule" | "exception" | "decision" | "proposal";

export interface Source {
  /** L, M2, R3, X1 (places in the rules file), D12 (a pull request's number) or P4 (a change request's id). */
  id: string;
  kind: SourceKind;
  /** What its link says. */
  label: string;
  /** What the model is told of it. */
  text: string;
  /** People's names, which the page shows and the model is not sent. */
  people?: string;
  /** Worked out when asked for, since finding a line reads the rules file, and a page shows only a few sources. */
  href: () => string;
}

/** A change request without the change itself, which can be large and is not needed here. */
export type AskProposal = Pick<ProposalRow, "id" | "title" | "summary" | "rationale" | "status" | "decided_by" | "decided_reason" | "requester_login" | "created_at">;

/** What Voxium has on one repository, for questions about it. */
export interface Records {
  arch: Architecture;
  /** The text of the rules file and the commit it was read at, for links to its lines. */
  archText: string;
  sha: string;
  map: Snapshot | null;
  /** When the map was drawn, and whether all code could be read for it. */
  mapAt: string | null;
  mapComplete: boolean;
  decisions: Decision[];
  proposals: AskProposal[];
}

/** Where the links go: the repository's pages on Voxium and on its host. */
export interface Place {
  host: "github" | "gitlab" | "bitbucket";
  /** /repos/1, /gitlab/2 or /bitbucket/3. */
  base: string;
  /** The repository's page on its host. */
  web: string;
}

/** A line of the rules file on the host, at the commit it was read. */
function fileHref(place: Place, r: Pick<Records, "archText" | "sha">, pattern: RegExp | null): string {
  const found = pattern ? pattern.exec(r.archText) : null;
  const n = found ? r.archText.slice(0, found.index).split("\n").length : 0;
  const sha = encodeURIComponent(r.sha);
  if (place.host === "gitlab") return `${place.web}/-/blob/${sha}/${ARCH_FILE_PATH}${n ? `#L${n}` : ""}`;
  if (place.host === "bitbucket") return `${place.web}/src/${sha}/${ARCH_FILE_PATH}${n ? `#lines-${n}` : ""}`;
  return `${place.web}/blob/${sha}/${ARCH_FILE_PATH}${n ? `#L${n}` : ""}`;
}

/** The most characters one source sends. */
const MAX_TEXT = 3_000;
const literal = (s: string) => JSON.stringify(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const few = (items: string[], max: number) => `${items.slice(0, max).join(", ")}${items.length > max ? ` and ${items.length - max} more` : ""}`;

/** What a rule checks, from its own fields, next to the description a person wrote. */
function checks(r: Rule): string {
  switch (r.type) {
    case "layers":
      return "It checks the layer order: no module may import from one above it.";
    case "no_cycles":
      return "It checks that modules do not depend on each other in a cycle.";
    case "deny_dependency":
      return `It checks that ${r.from} does not import from ${r.to}.`;
    case "deny_external":
      return `It keeps these packages out of ${r.module === "*" ? `every module${r.except?.length ? ` except ${few(r.except, 10)}` : ""}` : r.module}: ${few(r.packages, 20)}.`;
    case "placement":
      return `Files matching ${r.files} belong in ${few(r.modules, 10)}.`;
    case "public_api":
      return `Other modules may import ${r.module} only through ${few(r.entries, 10)}.`;
    case "naming":
      return `File names matching ${r.files} in ${r.module === "*" ? "every module" : r.module} are written in ${r.style} style.`;
    case "max_file_lines":
      return `Source files stay under ${r.max} lines.`;
    case "advisory":
      return "It is a rule in words: an AI review comments on it, and it never stops a merge.";
    case "service_dependency":
      return `It says which of these services' folders may import each other: ${few(r.services.map((s) => s.name), 20)}.`;
    case "infra":
      return `It checks Terraform: ${few(r.checks.map(describeInfraCheck), 5)}.`;
    default:
      return "";
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const STATUS: Record<ProposalRow["status"], string> = { pending: "waiting for approval", pr_open: "approved, its pull request is open", merged: "merged", rejected: "rejected" };

/** Every source of a repository, the most recent decision and change request first. */
export function sourcesOf(r: Records, place: Place, today = new Date()): Source[] {
  const { arch, map } = r;
  const day = today.toISOString().slice(0, 10);
  const out: Source[] = [];
  const names = Object.keys(arch.modules);
  const outside = names.filter((n) => !arch.layers.includes(n));
  // On one line, however the names and reasons in it were written.
  const add = (s: Omit<Source, "href">, href: () => string) => out.push({ ...s, text: line(s.text, MAX_TEXT), href });

  if (arch.layers.length) {
    add(
      {
        id: "L",
        kind: "layers",
        label: "Layer order",
        text: `The layers, top to bottom: ${few(arch.layers, 80)}. A module may import from itself and from modules below it.${outside.length ? ` Modules in no layer: ${few(outside, 40)}.` : ""}`,
      },
      () => fileHref(place, r, /"layers"\s*:/),
    );
  }

  const mapped = new Map((map?.modules ?? []).map((m) => [m.name, m]));
  names.forEach((name, i) => {
    const def = arch.modules[name];
    const at = arch.layers.indexOf(name);
    const m = mapped.get(name);
    const uses = (map?.edges ?? []).filter((e) => e.from === name);
    const usedBy = (map?.edges ?? []).filter((e) => e.to === name);
    const parts = [`Module ${name}: code in ${few(def.paths, 8)}.`];
    if (def.description) parts.push(line(def.description, 400));
    parts.push(at === -1 ? "It is in no layer." : `It is layer ${at + 1} of ${arch.layers.length} from the top.`);
    if (m) parts.push(`${count(m.files, "file", "files")}, ${count(m.debt, "known issue", "known issues")}.`);
    if (uses.length) parts.push(`On the last map it imports ${few(uses.map((e) => `${e.to} (${e.imports}${e.violating ? `, ${e.violating} of them rule breaks` : ""})`), 12)}.`);
    if (usedBy.length) parts.push(`It is imported by ${few(usedBy.map((e) => e.from), 12)}.`);
    add({ id: `M${i + 1}`, kind: "module", label: name, text: parts.join(" "), ...(def.owners?.length ? { people: `Owners: ${few(def.owners, 10)}` } : {}) }, () =>
      m ? `${place.base}/diagram?module=${encodeURIComponent(name)}` : fileHref(place, r, new RegExp(`${literal(name)}\\s*:`)),
    );
  });

  const counts = new Map((map?.rules ?? []).map((x) => [x.id, x]));
  arch.rules.forEach((rule, i) => {
    const override = arch.overrides?.find((o) => o.rule === rule.id);
    const c = counts.get(rule.id);
    const parts = [`Rule ${rule.id} (${rule.severity === "block" ? "stops a merge" : "only warns"}): ${line(rule.description, 1000)}`, checks(rule), `Why: ${line(rule.rationale, 600)}`];
    if (rule.org) parts.push("It comes from the organization's rules.");
    if (override) {
      parts.push(
        `Here it is ${override.action === "disable" ? "switched off" : "softened to a warning"} until ${override.expires}${override.expires < day ? ", which has passed, so it applies again" : ""}. The reason given: ${line(override.reason, 500)}`,
      );
    }
    if (c) parts.push(`On the last map: ${count(c.new, "new break", "new breaks")}, ${count(c.baseline, "known issue", "known issues")}, ${c.excepted} under an exception, ${count(c.warn, "warning", "warnings")}.`);
    add({ id: `R${i + 1}`, kind: "rule", label: rule.id, text: parts.filter(Boolean).join(" ") }, () => fileHref(place, r, new RegExp(`"id"\\s*:\\s*${literal(rule.id)}`)));
  });

  arch.exceptions.forEach((e, i) => {
    const over = e.expires < day;
    add(
      {
        id: `X${i + 1}`,
        kind: "exception",
        label: `Exception to ${e.rule}`,
        text: `An exception to ${e.rule} for ${e.file}, until ${e.expires}${over ? " (it has run out, so the rule applies again)" : ""}. The reason given: ${line(e.reason, 500)}`,
        people: `Owner: ${e.owner}`,
      },
      () => fileHref(place, r, /"exceptions"\s*:/),
    );
  });

  for (const d of r.decisions) {
    add(
      {
        id: `D${d.pr_number}`,
        kind: "decision",
        label: `Decision in pull request #${d.pr_number}`,
        text: `Pull request #${d.pr_number} changed the rules, merged ${d.merged_at.slice(0, 10)} (${DECISION_LABEL[d.kind].toLowerCase()}): ${line(d.title, 200)}. What changed: ${line(d.changes.slice(0, 12).join("; "), 1200)}${d.changes.length > 12 ? ` and ${d.changes.length - 12} more` : ""}. The reason given: ${line(d.reason ?? "", 800) || "none"}`,
        people: [d.proposed_by && `Asked for by ${d.proposed_by}`, d.approved_by && `approved by ${d.approved_by}`, d.merged_by && `merged by ${d.merged_by}`].filter(Boolean).join(", "),
      },
      () => `${place.web}/pull/${d.pr_number}`,
    );
  }

  for (const p of r.proposals) {
    add(
      {
        id: `P${p.id}`,
        kind: "proposal",
        label: `Change request #${p.id}`,
        text: `Change request #${p.id}, made ${p.created_at.slice(0, 10)}, ${STATUS[p.status]}: ${line(p.title, 200)}. What should change: ${line(p.summary, 600)} Why: ${line(p.rationale, 800)}${p.decided_reason ? ` What was said when it was decided: ${line(p.decided_reason, 400)}` : ""}`,
        people: [`Asked for by ${p.requester_login}`, p.decided_by && `decided by ${p.decided_by}`].filter(Boolean).join(", "),
      },
      () => `${place.base}/proposals/${p.id}`,
    );
  }
  return out;
}

/** How many sources of each kind a question sends at most, and how many characters of them. */
export const BUDGET: Record<SourceKind, { most: number; chars: number }> = {
  layers: { most: 1, chars: 3_000 },
  module: { most: 40, chars: 9_000 },
  rule: { most: 30, chars: 9_000 },
  exception: { most: 12, chars: 3_000 },
  decision: { most: 10, chars: 8_000 },
  proposal: { most: 8, chars: 5_000 },
};
/** Of decisions and change requests that share no word with the question, only the newest few go along. */
const UNRELATED = 3;

// Words that say nothing about which source is meant.
const STOP = new Set(
  "a an and any are as at be been but by can could did do does else for from get go goes had has have here how i if in into is it its may me must my no not of on or our should so than that the their them then there they this those to was we were what when where which who why will with would you your code file files module modules layer layers rule rules repository repo import imports".split(" "),
);
/** Words are compared without their endings, so that "relaxed" finds "relax" and "queries" finds "query". */
const stem = (w: string) => (w.length < 5 ? w.replace(/s$/, "") : w.replace(/(?:ies|ied)$/, "y").replace(/(?:ing|ed|es|s)$/, "").replace(/e$/, ""));
const stems = (s: string) => new Set(words(s).split(" ").filter((w) => w && !STOP.has(w)).map(stem));

export interface Picked {
  sources: Source[];
  /** How many of each kind were left out. */
  left: Partial<Record<SourceKind, number>>;
}

/**
 * The sources that go with a question: those that share its words first, names it uses before all others, within a
 * budget for each kind, so that a large repository sends no more than a small one.
 */
export function pickSources(question: string, sources: Source[]): Picked {
  const asked = stems(question);
  const named = new Set(mentions(question, sources.filter((s) => s.kind === "module" || s.kind === "rule").map((s) => s.label)).map((m) => m.name));
  const namedWords = [...named].map((n) => ` ${words(n)} `);
  const numbers = new Set(question.match(/\d+/g) ?? []);
  const aboutExceptions = /\bexcept|\bexempt|\bwaive/i.test(question);
  const aboutHistory = /\bwhy\b|\bwhen\b|\bwho\b|relax|chang|decid|decision|approv|remov|loosen|histor|request|propos/i.test(question);

  const scored = sources.map((s, order) => {
    const text = ` ${words(`${s.label} ${s.text}`)} `;
    let score = 0;
    for (const w of new Set(text.trim().split(" ").map(stem))) if (asked.has(w)) score += 3;
    if ((s.kind === "module" || s.kind === "rule") && named.has(s.label)) score += 100;
    else if (namedWords.some((n) => text.includes(n))) score += 20;
    if ((s.kind === "decision" || s.kind === "proposal") && numbers.has(s.id.slice(1))) score += 50;
    if (score && s.kind === "exception" && aboutExceptions) score += 10;
    if (score && aboutHistory && (s.kind === "decision" || s.kind === "proposal")) score += 10;
    return { s, score, order };
  });

  const out: Source[] = [];
  const left: Picked["left"] = {};
  for (const kind of Object.keys(BUDGET) as SourceKind[]) {
    const { most, chars } = BUDGET[kind];
    const all = scored.filter((x) => x.s.kind === kind).sort((a, b) => b.score - a.score || a.order - b.order);
    let used = 0;
    let unrelated = 0;
    let n = 0;
    for (const { s, score } of all) {
      if (n >= most) break;
      if (!score && (kind === "decision" || kind === "proposal") && ++unrelated > UNRELATED) break;
      if (used + s.text.length > chars) continue;
      used += s.text.length;
      n++;
      out.push(s);
    }
    if (all.length > n) left[kind] = all.length - n;
  }
  return { sources: out, left };
}

/** A few questions that fit the repository, from its own modules, rules and decisions. */
export function exampleQuestions(r: Records): string[] {
  const { arch, map, decisions } = r;
  const short = (s: string) => s.length <= 40;
  const out: string[] = [];
  const names = Object.keys(arch.modules).filter(short);
  const top = arch.layers.filter(short);
  const broken = map?.edges.find((e) => e.violating > 0 && names.includes(e.from) && names.includes(e.to));
  if (broken) out.push(`May ${broken.from} import from ${broken.to}?`);
  else if (top.length > 1) out.push(`May ${top[top.length - 1]} import from ${top[0]}?`);
  // A rule that a merged change named after the setup, which is the one worth asking about.
  const changed = arch.rules.find((x) => short(x.id) && decisions.some((d) => d.kind !== "setup" && d.changes.some((c) => c.includes(x.id))));
  if (changed) out.push(`Why was ${changed.id} changed?`);
  const rule = arch.rules.find((x) => short(x.id) && x.id !== changed?.id);
  if (rule) out.push(`What does ${rule.id} protect?`);
  const busiest = [...(map?.modules ?? [])].filter((m) => names.includes(m.name)).sort((a, b) => b.files - a.files)[0]?.name ?? names[0];
  if (busiest) out.push(`What may ${busiest} import?`);
  if (arch.exceptions.length) out.push("Which exceptions run out next?");
  return out.slice(0, 4);
}
