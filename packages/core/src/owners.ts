/**
 * Owners of modules. A module in voxium/architecture.json may name its owners, GitHub logins or teams of the
 * organization, or GitLab usernames or groups (`"owners": ["alice", "@acme/payments"]`). They may approve a change to
 * the rules that only touches their own part: the rules about their module alone, its description, and breaking changes
 * to the contracts it owns. Anything else, and any change to who owns what, still needs an Owner or Team Leader, or a
 * Maintainer on GitLab.
 *
 * Owners are read from the rules of the base branch, so a pull request cannot make its author an owner and then approve.
 */
import { contractPathOf, contractsOf, isContractLabel } from "./contracts.js";
import { ARCH_FILE_PATH, type ProtectedContents } from "./protect.js";
import { EVERY_MODULE, validateArchitecture } from "./schema.js";
export { MAX_OWNERS, OWNER, ownersErrors } from "./schema.js";
import type { Architecture, Rule } from "./types.js";

/** One part of a change, and who owns it. */
export interface OwnedPart {
  module: string;
  owners: string[];
}

/** Rules that are about the files of one module and nothing else. Changing one changes nothing for another module. */
const MODULE_RULES = new Set<Rule["type"]>(["naming", "public_api", "deny_external"]);

function parse(text: string | null | undefined): Architecture | null {
  if (typeof text !== "string") return null;
  try {
    const arch = JSON.parse(text) as Architecture;
    return validateArchitecture(arch).ok ? arch : null;
  } catch {
    return null;
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The module a rule is about alone, or null when it is about more, or is an organization rule. */
function moduleOf(rule: Rule): string | null {
  if (!MODULE_RULES.has(rule.type) || (rule as { org?: unknown }).org !== undefined) return null;
  const m = (rule as { module?: unknown }).module;
  if (typeof m !== "string" || m === EVERY_MODULE) return null;
  if (rule.type === "deny_external" && rule.except?.length) return null;
  return m;
}

/**
 * The modules whose owners, together, may approve a change to the rules, with their owners as the base rules name them.
 * Null when only an Owner or Team Leader may: a change to anything else than the parts of modules with owners.
 * `before` holds the base branch's protected files, `after` those of the pull request, and `changed` what
 * findRuleChanges found (file paths and contract labels).
 */
export function ownedChange(before: ProtectedContents, after: ProtectedContents, changed: string[]): OwnedPart[] | null {
  const base = parse(before[ARCH_FILE_PATH]);
  if (!base || !changed.length) return null;
  const touched = new Set<string>();
  for (const label of changed) {
    if (isContractLabel(label)) {
      // A breaking change to a contract: the module that serves it decides.
      const owner = contractsOf(before[ARCH_FILE_PATH]).find((c) => c.path === contractPathOf(label))?.owner;
      if (!owner) return null;
      touched.add(owner);
    } else if (label === ARCH_FILE_PATH) {
      const head = parse(after[ARCH_FILE_PATH]);
      if (!head) return null;
      const parts = archParts(base, head);
      if (!parts) return null;
      for (const m of parts) touched.add(m);
    } else return null;
  }
  if (!touched.size) return null;
  const out: OwnedPart[] = [];
  for (const module of [...touched].sort()) {
    const owners = Object.hasOwn(base.modules, module) ? base.modules[module].owners : undefined;
    if (!owners?.length) return null;
    out.push({ module, owners });
  }
  return out;
}

/** The modules a change to the architecture touches, or null when it touches anything else. */
function archParts(base: Architecture, head: Architecture): string[] | null {
  const touched = new Set<string>();
  const keys = new Set([...Object.keys(base), ...Object.keys(head)]);
  for (const k of keys) {
    if (k === "modules" || k === "rules") continue;
    if (!same((base as unknown as Record<string, unknown>)[k], (head as unknown as Record<string, unknown>)[k])) return null;
  }
  // The same modules in the same order, each with the same paths and owners. Only a description may change.
  if (!same(Object.keys(base.modules), Object.keys(head.modules))) return null;
  for (const name of Object.keys(base.modules)) {
    const { description: a, ...restA } = base.modules[name];
    const { description: b, ...restB } = head.modules[name];
    if (!same(restA, restB)) return null;
    if (a !== b) touched.add(name);
  }
  // Rules by id: each one added, removed or changed must be about one module alone, before and after.
  const was = new Map(base.rules.map((r) => [r.id, r]));
  const now = new Map(head.rules.map((r) => [r.id, r]));
  for (const id of new Set([...was.keys(), ...now.keys()])) {
    const a = was.get(id);
    const b = now.get(id);
    if (a && b && same(a, b)) continue;
    for (const r of [a, b]) {
      if (!r) continue;
      const m = moduleOf(r);
      if (m === null) return null;
      touched.add(m);
    }
  }
  return [...touched];
}

/** Whether an owner entry names a person by login, ignoring case and a leading "@". */
export function ownerIsLogin(entry: string, login: string): boolean {
  return !entry.includes("/") && entry.replace(/^@/, "").toLowerCase() === login.toLowerCase();
}

/** The team an owner entry names, as [organization, team slug], or null for a login. */
export function ownerTeam(entry: string): [string, string] | null {
  const m = /^@?([^/]+)\/(.+)$/.exec(entry);
  return m ? [m[1], m[2]] : null;
}
