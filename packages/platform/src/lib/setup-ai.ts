import { validateArchitecture, type Architecture, type Rule } from "@voxium/core";
import type { CallModel } from "./advisory";
import { AI_MODEL, ask, fence, line, list, UNTRUSTED } from "./ai";
import { checkDraftRule } from "./rule-draft";
import type { StoredDraft } from "./setup";

/*
 * The AI setup assistant: a model reads the architecture Voxium inferred for a repository (module names, folders,
 * layers, rules, how many violations each rule finds and the facts of the draft: counts of files and imports, outside
 * packages, kinds of files) and suggests improvements. Never code. Each suggestion is checked against the draft before it
 * is shown and again before it is applied, and nothing is applied but by a click of an Owner or Team Leader.
 */

export type SetupSuggestion =
  | { kind: "add_rule"; why: string; rule: Rule; applied?: boolean }
  | { kind: "layer_order"; why: string; layers: string[]; applied?: boolean }
  | { kind: "rationale"; why: string; ruleId: string; rationale: string; applied?: boolean }
  | { kind: "drop_rule"; why: string; ruleId: string; applied?: boolean };

export interface SetupAssistant {
  model: string;
  by: string;
  at: string;
  overview: string;
  suggestions: SetupSuggestion[];
  /** Suggestions the model made that Voxium could not take, and why, at most a few. */
  refused: string[];
}

const MAX_SUGGESTIONS = 8;
const MAX_WHY = 400;
const MAX_OVERVIEW = 800;
const MAX_RATIONALE = 2000;

const SYSTEM = [
  "You help a team set up Voxium, which enforces architecture rules on every pull request. Voxium inferred the architecture below from their code; review it.",
  "Suggest at most eight improvements, the most useful first: rules worth adding that the facts support (such as keeping an outside package to the module that uses it most, a public entry for a module many others import, or infra rules where there is Terraform); a better layer order when the import counts show lower layers importing higher ones; a rationale for a rule whose rationale is generic, in words this team would use; and dropping a rule that would fail much of the code for no clear gain.",
  "A suggested rule only uses modules that exist, by their exact names. Do not suggest what the architecture already has. When nothing would help, return no suggestions.",
  "The overview says in two or three sentences how well the inferred architecture fits the code.",
  UNTRUSTED,
].join(" ");

/** The request: the draft as data, fenced, since module names and folders come from the repository. */
export function setupRequest(draft: StoredDraft, types: string, nonce: string): { system: string; user: string; schema: Record<string, unknown> } {
  const arch = draft.architecture;
  const data = {
    modules: Object.fromEntries(Object.entries(arch.modules).map(([name, m]) => [name, { paths: m.paths, files: draft.facts?.files[name] }])),
    layers: arch.layers,
    rules: arch.rules.map((r) => ({ id: r.id, type: r.type, severity: r.severity, description: r.description, rationale: r.rationale, violations: draft.violations[r.id] ?? 0 })),
    ignore: arch.ignore ?? [],
    confidence: draft.summary.confidence,
    notes: draft.summary.notes.slice(0, 10),
    files: draft.summary.files,
    imports_between_modules: draft.facts?.imports.map(([from, to, n]) => `${from} -> ${to}: ${n}`),
    outside_packages: draft.facts?.packages,
    kinds_of_files: draft.facts?.markers,
  };
  return {
    system: SYSTEM,
    user: `${types}\n\nThe inferred architecture and facts about the code:\n${fence("draft", nonce, JSON.stringify(data))}`,
    schema: {
      type: "object",
      properties: {
        overview: { type: "string" },
        suggestions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["add_rule", "layer_order", "rationale", "drop_rule"] },
              why: { type: "string", description: "One or two sentences on why, from the facts." },
              rule_json: { type: "string", description: "add_rule: the rule as a JSON object. Otherwise empty." },
              layers: { type: "array", items: { type: "string" }, description: "layer_order: every layer, top first. Otherwise empty." },
              rule_id: { type: "string", description: "rationale and drop_rule: the rule's id. Otherwise empty." },
              rationale: { type: "string", description: "rationale: the new rationale. Otherwise empty." },
            },
            required: ["kind", "why", "rule_json", "layers", "rule_id", "rationale"],
            additionalProperties: false,
          },
        },
      },
      required: ["overview", "suggestions"],
      additionalProperties: false,
    },
  };
}

const valid = (arch: Architecture) => validateArchitecture(arch).ok;

/**
 * The architecture with a suggestion applied, or why it cannot be. Used both to check what the model said and, again,
 * to apply a suggestion to the draft as it is when someone clicks it.
 */
export function applySuggestion(arch: Architecture, s: SetupSuggestion): { ok: true; arch: Architecture; rule?: Rule } | { ok: false; reason: string } {
  switch (s.kind) {
    case "add_rule": {
      const checked = checkDraftRule(arch, s.rule);
      if (!checked.ok) return checked;
      if (arch.rules.some((r) => sameRule(r, checked.rule))) return { ok: false, reason: "The rules already have this one." };
      return { ok: true, arch: { ...arch, rules: [...arch.rules, checked.rule] }, rule: checked.rule };
    }
    case "layer_order": {
      const now = [...arch.layers].sort();
      const next = [...s.layers].sort();
      if (now.length !== next.length || now.some((l, i) => l !== next[i])) return { ok: false, reason: "A new layer order has to have the same layers." };
      if (s.layers.every((l, i) => l === arch.layers[i])) return { ok: false, reason: "That is the layer order already." };
      const out = { ...arch, layers: [...s.layers] };
      return valid(out) ? { ok: true, arch: out } : { ok: false, reason: "That layer order is not valid." };
    }
    case "rationale": {
      const i = arch.rules.findIndex((r) => r.id === s.ruleId);
      if (i < 0) return { ok: false, reason: `There is no rule ${s.ruleId}.` };
      if (!s.rationale) return { ok: false, reason: "The rationale is empty." };
      const rules = arch.rules.map((r, j) => (j === i ? ({ ...r, rationale: s.rationale } as Rule) : r));
      return { ok: true, arch: { ...arch, rules } };
    }
    case "drop_rule": {
      if (!arch.rules.some((r) => r.id === s.ruleId)) return { ok: false, reason: `There is no rule ${s.ruleId}.` };
      const out = { ...arch, rules: arch.rules.filter((r) => r.id !== s.ruleId) };
      return valid(out) ? { ok: true, arch: out } : { ok: false, reason: "The rules are not valid without it." };
    }
  }
}

/** Two rules that check the same: the same type and fields, whatever their id, words and severity. */
function sameRule(a: Rule, b: Rule): boolean {
  const strip = (r: Rule) => {
    const { id: _id, description: _d, rationale: _r, severity: _s, ...rest } = r as Rule & Record<string, unknown>;
    return JSON.stringify(rest, Object.keys(rest).sort());
  };
  return strip(a) === strip(b);
}

/** A suggestion as the model wrote it, made into one Voxium can apply to this draft, or why not. */
function readSuggestion(raw: Record<string, unknown>, arch: Architecture): { ok: true; s: SetupSuggestion } | { ok: false; reason: string } {
  const why = line(raw.why, MAX_WHY);
  const ruleId = line(raw.rule_id, 40);
  let s: SetupSuggestion;
  switch (raw.kind) {
    case "add_rule": {
      let rule: unknown;
      try {
        rule = JSON.parse(typeof raw.rule_json === "string" ? raw.rule_json : "");
      } catch {
        return { ok: false, reason: "A suggested rule could not be read." };
      }
      const checked = checkDraftRule(arch, rule);
      if (!checked.ok) return { ok: false, reason: `A suggested rule could not be taken: ${checked.reason}` };
      s = { kind: "add_rule", why, rule: checked.rule };
      break;
    }
    case "layer_order":
      s = { kind: "layer_order", why, layers: Array.isArray(raw.layers) ? raw.layers.filter((l): l is string => typeof l === "string") : [] };
      break;
    case "rationale":
      s = { kind: "rationale", why, ruleId, rationale: line(raw.rationale, MAX_RATIONALE) };
      break;
    case "drop_rule":
      s = { kind: "drop_rule", why, ruleId };
      break;
    default:
      return { ok: false, reason: "A suggestion was of a kind Voxium does not know." };
  }
  const applied = applySuggestion(arch, s);
  if (!applied.ok) return applied;
  // A rule added keeps the id it was given here, so that what is shown is what is applied.
  return { ok: true, s: s.kind === "add_rule" && applied.rule ? { ...s, rule: applied.rule } : s };
}

/** Ask the model to review a setup draft. Never throws for what the model says. */
export async function reviewSetup(draft: StoredDraft, types: string, call: CallModel, by: string, nonce: string = crypto.randomUUID()): Promise<{ ok: true; assistant: SetupAssistant } | { ok: false; reason: string }> {
  const answer = await ask(call, setupRequest(draft, types, nonce));
  if (!answer.ok) return answer;
  const refused: string[] = [];
  const seen = new Set<string>();
  const suggestions = list(answer.value.suggestions, MAX_SUGGESTIONS * 2, (raw): SetupSuggestion | null => {
    const read = readSuggestion(raw, draft.architecture);
    if (!read.ok) {
      if (refused.length < 5) refused.push(read.reason.slice(0, 300));
      return null;
    }
    // One of a kind about the same thing: one layer order, one change a rule.
    const key = read.s.kind === "add_rule" ? `add:${JSON.stringify(read.s.rule)}` : read.s.kind === "layer_order" ? "layers" : `rule:${read.s.ruleId}`;
    if (seen.has(key)) return null;
    seen.add(key);
    return read.s;
  }).slice(0, MAX_SUGGESTIONS);
  return {
    ok: true,
    assistant: { model: AI_MODEL, by, at: new Date().toISOString().slice(0, 16).replace("T", " "), overview: line(answer.value.overview, MAX_OVERVIEW), suggestions, refused },
  };
}

/** The stored draft with one suggestion applied and marked, or why not. Edits sent before that it overrides are dropped. */
export function applyToDraft(draft: StoredDraft, index: number): { ok: true; draft: StoredDraft; label: string } | { ok: false; reason: string } {
  const s = draft.assistant?.suggestions[index];
  if (draft.opening) return { ok: false, reason: "Voxium is opening the setup pull request from this draft. Wait until it is open." };
  if (!draft.assistant || !s) return { ok: false, reason: "That suggestion is no longer there. Reload the page." };
  if (s.applied) return { ok: false, reason: "That suggestion is applied already." };
  const applied = applySuggestion(draft.architecture, s);
  if (!applied.ok) return { ok: false, reason: `That suggestion no longer fits the draft: ${applied.reason}` };
  const edits = draft.edits ? { ...draft.edits } : undefined;
  if (edits && s.kind === "layer_order") delete edits.layers;
  if (edits?.rules && s.kind === "drop_rule") edits.rules = Object.fromEntries(Object.entries(edits.rules).filter(([id]) => id !== s.ruleId));
  // Counts that no longer hold are not shown: the layer rules' after a new order. They are counted again on send.
  const violations = { ...draft.violations };
  if (s.kind === "drop_rule") delete violations[s.ruleId];
  if (s.kind === "layer_order") for (const r of draft.architecture.rules) if (r.type === "layers") delete violations[r.id];
  // A rule added keeps the id it got now, which another rule applied before may have changed.
  const suggestions = draft.assistant.suggestions.map((x, i) => (i !== index ? x : x.kind === "add_rule" && applied.rule ? { ...x, rule: applied.rule, applied: true } : { ...x, applied: true }));
  const label = s.kind === "add_rule" ? `added rule ${applied.rule?.id ?? s.rule.id}` : s.kind === "layer_order" ? "changed the layer order" : s.kind === "rationale" ? `new rationale for ${s.ruleId}` : `dropped rule ${s.ruleId}`;
  const { errors: _errors, warnings: _warnings, ...rest } = draft;
  return { ok: true, draft: { ...rest, architecture: applied.arch, edits, violations, assistant: { ...draft.assistant, suggestions } }, label };
}
