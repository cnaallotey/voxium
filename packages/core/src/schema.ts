import { CHANNELS, CONTRACT_KINDS, contractPathOk, MAX_CONSUMERS, MAX_CONTRACTS, plainLine, repoNameOk, serviceNameOk } from "./contracts.js";
import { DATA_KINDS, dataNameOk, MAX_DATA } from "./data.js";
import { INFRA_CHECK_KINDS, MAX_INFRA_CHECKS, MAX_INFRA_ENTRIES } from "./infra.js";
import { MAX_ORG_RULES, ORG_RULE_TYPES, overrideErrors } from "./org.js";
import type { Architecture } from "./types.js";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

const RULE_TYPES = ["layers", "no_cycles", "deny_dependency", "deny_external", "max_file_lines", "no_opaque_imports", "naming", "placement", "public_api", "advisory", "service_dependency", "data_ownership", "service_calls", "infra"];
/** Advisory rules are reviewed by a model, which may be wrong, so they can never block. */
const MAX_ADVISORY_TEXT = 1000;
export const NAMING_STYLES = ["kebab", "camel", "pascal", "snake"];
/** Means every module where a rule takes one, so no module may have it as its name. */
export const EVERY_MODULE = "*";
const MAX_GLOB = 512;
const MAX_LIST = 50;
const MAX_ENTRIES = 20;
/** Naming and placement rules each match every file against a glob, so their number bounds the time a check takes. */
export const MAX_FILE_RULES = 30;
const SUFFIX = /^[A-Za-z0-9_-]{1,40}$/;

export function validateArchitecture(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!input || typeof input !== "object") return { ok: false, errors: ["Architecture must be an object."] };
  const a = input as Partial<Architecture> & Record<string, unknown>;

  if (a.version !== 1) errors.push("version must be 1.");

  const modules = a.modules;
  const moduleNames = new Set<string>();
  if (!modules || typeof modules !== "object") {
    errors.push("modules must be an object.");
  } else {
    for (const [name, def] of Object.entries(modules)) {
      moduleNames.add(name);
      if (name === EVERY_MODULE) errors.push(`"${EVERY_MODULE}" cannot be the name of a module, because rules use it for every module.`);
      if (!def || !Array.isArray(def.paths) || def.paths.length === 0 || def.paths.some((p) => typeof p !== "string")) {
        errors.push(`module "${name}" needs a non empty paths array of strings.`);
      }
      if (def && typeof def === "object") errors.push(...ownersErrors(name, (def as { owners?: unknown }).owners));
    }
  }

  if (!Array.isArray(a.layers)) {
    errors.push("layers must be an array of module names.");
  } else {
    const seen = new Set<string>();
    for (const l of a.layers) {
      if (!moduleNames.has(l)) errors.push(`layer "${l}" is not a defined module.`);
      if (seen.has(l)) errors.push(`layer "${l}" is listed twice.`);
      seen.add(l);
    }
  }

  if (!Array.isArray(a.rules)) {
    errors.push("rules must be an array.");
  } else {
    const ids = new Set<string>();
    const apiModules = new Set<string>();
    const fileRules = a.rules.filter((r) => r && typeof r === "object" && (r.type === "naming" || r.type === "placement")).length;
    if (fileRules > MAX_FILE_RULES) errors.push(`at most ${MAX_FILE_RULES} naming and placement rules are allowed, there are ${fileRules}.`);
    for (const r of a.rules) {
      if (!r || typeof r !== "object") {
        errors.push("each rule must be an object.");
        continue;
      }
      const rule = r as Record<string, unknown>;
      const id = String(rule.id ?? "");
      if (!id) errors.push("every rule needs an id.");
      if (ids.has(id)) errors.push(`rule id "${id}" is duplicated.`);
      ids.add(id);
      if (!RULE_TYPES.includes(String(rule.type))) errors.push(`rule ${id} has unknown type "${String(rule.type)}".`);
      if (rule.severity !== "block" && rule.severity !== "warn") errors.push(`rule ${id} severity must be block or warn.`);
      if (rule.org !== undefined) errors.push(...orgMarkErrors(id, rule));
      if (rule.system !== undefined) errors.push(...systemMarkErrors(id, rule));
      if (rule.type === "advisory") {
        if (rule.severity !== "warn") errors.push(`rule ${id} is advisory, so its severity is warn: a model's review never blocks.`);
        if (typeof rule.description !== "string" || !rule.description.trim() || rule.description.length > MAX_ADVISORY_TEXT) {
          errors.push(`rule ${id} needs a description of at most ${MAX_ADVISORY_TEXT} characters, which is what the review checks.`);
        }
      }
      if (!rule.rationale || typeof rule.rationale !== "string") errors.push(`rule ${id} needs a rationale.`);
      if (rule.type === "deny_dependency") {
        for (const k of ["from", "to"]) {
          if (!moduleNames.has(String(rule[k]))) errors.push(`rule ${id} references unknown module "${String(rule[k])}".`);
        }
      }
      if (rule.type === "deny_external") {
        if (rule.module !== EVERY_MODULE && !moduleNames.has(String(rule.module))) errors.push(`rule ${id} references unknown module "${String(rule.module)}".`);
        if (!Array.isArray(rule.packages) || rule.packages.length === 0) errors.push(`rule ${id} needs a packages array.`);
        if (rule.except !== undefined) {
          if (rule.module !== EVERY_MODULE) errors.push(`rule ${id} may only have except when its module is "${EVERY_MODULE}".`);
          errors.push(...moduleListErrors(id, "except", rule.except, modules, false));
        }
      }
      if (rule.type === "max_file_lines" && typeof rule.max !== "number") errors.push(`rule ${id} needs a numeric max.`);
      if (rule.type === "service_dependency") errors.push(...serviceRuleErrors(id, rule));
      if (rule.type === "data_ownership") errors.push(...dataRuleErrors(id, rule));
      if (rule.type === "service_calls") errors.push(...callsRuleErrors(id, rule));
      if (rule.type === "infra") errors.push(...infraRuleErrors(id, rule));
      if (rule.type === "naming") {
        if (rule.module !== EVERY_MODULE && !isModule(modules, rule.module)) errors.push(`rule ${id} needs a module that exists, or "${EVERY_MODULE}".`);
        errors.push(...globErrors(id, "files", rule.files));
        if (!NAMING_STYLES.includes(rule.style as string)) errors.push(`rule ${id} style must be one of ${NAMING_STYLES.join(", ")}.`);
        if (rule.ignoreSuffixes !== undefined && (!stringList(rule.ignoreSuffixes, MAX_LIST, false) || !rule.ignoreSuffixes.every((x) => SUFFIX.test(x)))) {
          errors.push(`rule ${id} ignoreSuffixes must be up to ${MAX_LIST} endings of letters, digits, "-" and "_".`);
        } else if (rule.ignoreSuffixes !== undefined && new Set(rule.ignoreSuffixes).size < rule.ignoreSuffixes.length) {
          errors.push(`rule ${id} ignoreSuffixes names an ending twice.`);
        }
      }
      if (rule.type === "placement") {
        errors.push(...globErrors(id, "files", rule.files));
        errors.push(...moduleListErrors(id, "modules", rule.modules, modules, true));
      }
      if (rule.type === "public_api") {
        if (!isModule(modules, rule.module)) errors.push(`rule ${id} needs a module that exists.`);
        else if (apiModules.has(rule.module as string)) errors.push(`rule ${id} is a second public_api rule for its module. List all entries in one.`);
        else apiModules.add(rule.module as string);
        if (!stringList(rule.entries, MAX_ENTRIES, true) || rule.entries.some((g) => !g || g.length > MAX_GLOB)) {
          errors.push(`rule ${id} entries must be 1 to ${MAX_ENTRIES} globs of at most ${MAX_GLOB} characters.`);
        } else if (new Set(rule.entries).size < rule.entries.length) {
          errors.push(`rule ${id} entries names a glob twice.`);
        }
      }
    }
  }

  if (Array.isArray(a.rules)) {
    const marked = a.rules.filter((r) => r && typeof r === "object" && (r as Record<string, unknown>).org !== undefined).length;
    if (marked > MAX_ORG_RULES) errors.push(`at most ${MAX_ORG_RULES} rules can be organization rules, there are ${marked}.`);
  }
  errors.push(...overrideErrors(a.overrides, a.rules));
  if (a.meta !== undefined && (!a.meta || typeof a.meta !== "object" || Array.isArray(a.meta))) errors.push("meta must be an object.");
  else if (a.meta?.orgRules !== undefined) {
    const o = a.meta.orgRules as unknown as Record<string, unknown> | null;
    if (!o || typeof o !== "object" || typeof o.org !== "string" || !o.org || o.org.length > 100 || !Number.isInteger(o.version) || (o.version as number) < 1) {
      errors.push("meta.orgRules must name the organization and the version of its rule set.");
    }
  }
  if (a.meta && typeof a.meta === "object" && !Array.isArray(a.meta) && a.meta.system !== undefined && !metaSystemOk(a.meta.system)) {
    errors.push("meta.system must name the organization, the version of its system map and up to 20 services this repository is.");
  }

  if (!Array.isArray(a.exceptions)) {
    errors.push("exceptions must be an array (can be empty).");
  } else {
    for (const ex of a.exceptions) errors.push(...exceptionErrors(ex));
  }

  if (a.ignore !== undefined && (!Array.isArray(a.ignore) || a.ignore.some((g) => typeof g !== "string" || !g))) {
    errors.push("ignore must be an array of globs.");
  }

  if (a.aliases !== undefined) errors.push(...aliasErrors(a.aliases));
  if (a.contracts !== undefined) errors.push(...contractErrors(a.contracts, a.modules));

  return { ok: errors.length === 0, errors };
}

const onlyKeys = (o: Record<string, unknown>, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k));
const versionOnly = (v: unknown) =>
  !!v && typeof v === "object" && !Array.isArray(v) && onlyKeys(v as Record<string, unknown>, ["version"]) && Number.isInteger((v as { version?: unknown }).version) && ((v as { version: number }).version >= 1);

/** A consumer in words, or a service of the system map with its repository and channel. */
function consumerOk(c: unknown): boolean {
  if (typeof c === "string") return plainLine(c, 100);
  if (!c || typeof c !== "object" || Array.isArray(c)) return false;
  const o = c as Record<string, unknown>;
  return onlyKeys(o, ["service", "repo", "channel"]) && serviceNameOk(o.service) && (o.repo === undefined || repoNameOk(o.repo)) && (o.channel === undefined || CHANNELS.includes(o.channel as never));
}

/** meta.system.uses: up to 200 services, each with up to 10 client packages and the channels it is used over. */
function usesOk(v: unknown): boolean {
  if (!Array.isArray(v) || v.length > 200) return false;
  const seen = new Set<string>();
  return v.every((u) => {
    if (!u || typeof u !== "object" || Array.isArray(u)) return false;
    const o = u as Record<string, unknown>;
    if (!onlyKeys(o, ["service", "clients", "channels"]) || !serviceNameOk(o.service) || seen.has(o.service)) return false;
    seen.add(o.service);
    const clientsOk = o.clients === undefined || (Array.isArray(o.clients) && o.clients.length <= 10 && o.clients.every(clientPackageOk));
    const channelsOk = o.channels === undefined || (Array.isArray(o.channels) && o.channels.length <= 3 && o.channels.every((c) => CHANNELS.includes(c as never)));
    return clientsOk && channelsOk;
  });
}

/** meta.system.data: up to MAX_DATA tables, topics and buckets, each once, with the service that owns it and any readers. */
function dataListOk(v: unknown): boolean {
  if (!Array.isArray(v) || v.length > MAX_DATA) return false;
  const seen = new Set<string>();
  return v.every((d) => {
    if (!d || typeof d !== "object" || Array.isArray(d)) return false;
    const o = d as Record<string, unknown>;
    if (!onlyKeys(o, ["name", "kind", "owner", "readers"]) || !DATA_KINDS.includes(o.kind as never) || !dataNameOk(o.kind, o.name) || !serviceNameOk(o.owner)) return false;
    if (readersErrors("", o.readers, o.owner).length) return false;
    const key = `${o.kind}\0${o.name.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** meta.system: which organization's map, which version, and which of its services this repository is. */
function metaSystemOk(v: unknown): boolean {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    onlyKeys(o, ["org", "version", "services", "uses", "data"]) &&
    (o.uses === undefined || usesOk(o.uses)) &&
    (o.data === undefined || dataListOk(o.data)) &&
    plainLine(o.org, 100) &&
    Number.isInteger(o.version) &&
    (o.version as number) >= 1 &&
    Array.isArray(o.services) &&
    o.services.length <= 20 &&
    o.services.every(serviceNameOk) &&
    new Set(o.services).size === o.services.length
  );
}

function contractErrors(contracts: unknown, modules: unknown): string[] {
  if (!Array.isArray(contracts)) return ["contracts must be an array."];
  if (contracts.length > MAX_CONTRACTS) return [`at most ${MAX_CONTRACTS} contracts are allowed, there are ${contracts.length}.`];
  const errors: string[] = [];
  const seen = new Set<string>();
  contracts.forEach((c, i) => {
    const at = `contract ${i + 1}`;
    if (!c || typeof c !== "object" || Array.isArray(c)) return void errors.push(`${at} must be an object with a path.`);
    const def = c as Record<string, unknown>;
    if (!contractPathOk(def.path)) return void errors.push(`${at} needs a repo relative path of at most 300 characters, without "..".`);
    if (seen.has(def.path)) errors.push(`contract ${def.path} is listed twice.`);
    seen.add(def.path);
    if (def.kind !== undefined && !CONTRACT_KINDS.includes(def.kind as never)) errors.push(`contract ${def.path} kind must be one of ${CONTRACT_KINDS.join(", ")}.`);
    if (def.owner !== undefined && !isModule(modules, def.owner)) errors.push(`contract ${def.path} owner must be a module.`);
    if (def.consumers !== undefined && (!Array.isArray(def.consumers) || def.consumers.length > MAX_CONSUMERS || !def.consumers.every(consumerOk))) {
      errors.push(`contract ${def.path} consumers must be up to ${MAX_CONSUMERS} names of at most 100 characters, or services with their repository and channel.`);
    }
    if (def.system !== undefined && !versionOnly(def.system)) errors.push(`contract ${def.path} system must be the version of the system map it came from.`);
  });
  return errors;
}

/**
 * A rule marked as an organization rule: only types that mean the same in every repo, with an id that says so, and the
 * version of the set it came from. An override can turn such a rule off, so the mark is never taken lightly.
 */
function orgMarkErrors(id: string, rule: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const org = rule.org as Record<string, unknown> | null;
  if (!org || typeof org !== "object" || Array.isArray(org) || Object.keys(org).some((k) => k !== "version") || !Number.isInteger(org.version) || (org.version as number) < 1) {
    errors.push(`rule ${id} org must be { "version": n } with the version of the organization's rule set.`);
  }
  if (!/^ORG-[A-Za-z0-9_-]{1,60}$/.test(id)) errors.push(`rule ${id} is marked as an organization rule, whose ids start with "ORG-".`);
  if (!(ORG_RULE_TYPES as readonly string[]).includes(String(rule.type))) errors.push(`rule ${id} is a ${String(rule.type)} rule, which cannot be an organization rule.`);
  if ((rule.type === "deny_external" || rule.type === "naming") && rule.module !== EVERY_MODULE) errors.push(`rule ${id} is an organization rule, so it applies to every module ("${EVERY_MODULE}").`);
  return errors;
}

/** The id of the rule the system map gives a repository for calls through client packages. */
export const SYSTEM_RULE_ID = "SYS-CALLS";
/** The id of the rule the system map gives a repository that holds several services. */
export const SERVICES_RULE_ID = "SYS-SERVICES";
/** The id of the rule the system map gives a repository about which service writes each table. */
export const DATA_RULE_ID = "SYS-DATA";
/** The id of the rule the system map gives a repository about calls by URL, address, variable or manifest link. */
export const URLS_RULE_ID = "SYS-URLS";
const MAX_RULE_SERVICES = 20;

/** A service_dependency rule: 2 to 20 services, each with its folders, and the pairs that may import each other. */
function serviceRuleErrors(id: string, rule: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const services = rule.services;
  if (!Array.isArray(services) || services.length < 2 || services.length > MAX_RULE_SERVICES) return [`rule ${id} needs 2 to ${MAX_RULE_SERVICES} services.`];
  const names = new Set<string>();
  for (const s of services as Array<Record<string, unknown>>) {
    if (!s || typeof s !== "object" || Object.keys(s).some((k) => k !== "name" && k !== "paths") || !serviceNameOk(s.name)) {
      errors.push(`rule ${id}: each service has a name and paths.`);
      continue;
    }
    if (names.has(s.name)) errors.push(`rule ${id} lists the service ${s.name} twice.`);
    names.add(s.name);
    if (!stringList(s.paths, MAX_ENTRIES, true) || s.paths.some((g) => !g || g.length > MAX_GLOB)) errors.push(`rule ${id}: service ${s.name} needs 1 to ${MAX_ENTRIES} globs of at most ${MAX_GLOB} characters.`);
  }
  const allowed = rule.allowed;
  if (!Array.isArray(allowed) || allowed.length > MAX_RULE_SERVICES * MAX_RULE_SERVICES) return [...errors, `rule ${id} needs an allowed list of services that may import others.`];
  for (const a of allowed as Array<Record<string, unknown>>) {
    if (!a || typeof a !== "object" || Object.keys(a).some((k) => k !== "from" && k !== "to") || !names.has(a.from as string) || !names.has(a.to as string) || a.from === a.to) {
      errors.push(`rule ${id}: each allowed entry names two different services of the rule, from and to.`);
    }
  }
  return errors;
}
/** The most services that may read one table, topic or bucket. */
export const MAX_READERS = 200;

/**
 * The readers of a table, topic or bucket: services other than its owner, each once. Absent means reads are not checked;
 * a list, even an empty one, means only the owner and those services may read it.
 */
export function readersErrors(at: string, readers: unknown, owner: unknown): string[] {
  if (readers === undefined) return [];
  if (!Array.isArray(readers) || readers.length > MAX_READERS || readers.some((r) => !serviceNameOk(r))) return [`${at}: readers is a list of up to ${MAX_READERS} service names.`];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const r of readers as string[]) {
    if (r === owner) errors.push(`${at}: its owner ${r} reads it anyway, so it is not listed as a reader.`);
    else if (seen.has(r)) errors.push(`${at} lists the reader ${r} twice.`);
    seen.add(r);
  }
  return errors;
}

/** A data_ownership rule: 1 to MAX_DATA tables, topics and buckets with their owners, and the 1 to 20 services the repository is. */
function dataRuleErrors(id: string, rule: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const services = rule.services;
  if (!Array.isArray(services) || services.length < 1 || services.length > MAX_RULE_SERVICES) return [`rule ${id} needs 1 to ${MAX_RULE_SERVICES} services, the ones this repository is.`];
  const names = new Set<string>();
  for (const s of services as Array<Record<string, unknown>>) {
    if (!s || typeof s !== "object" || Object.keys(s).some((k) => k !== "name" && k !== "paths") || !serviceNameOk(s.name)) {
      errors.push(`rule ${id}: each service has a name, and paths when the repository is several services.`);
      continue;
    }
    if (names.has(s.name)) errors.push(`rule ${id} lists the service ${s.name} twice.`);
    names.add(s.name);
    if (s.paths !== undefined && (!stringList(s.paths, MAX_ENTRIES, false) || s.paths.some((g) => !g || g.length > MAX_GLOB))) {
      errors.push(`rule ${id}: service ${s.name} has up to ${MAX_ENTRIES} globs of at most ${MAX_GLOB} characters.`);
    }
  }
  let total = 0;
  for (const [key, kind] of [
    ["tables", "table"],
    ["topics", "topic"],
    ["buckets", "bucket"],
  ] as const) {
    const list = rule[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      errors.push(`rule ${id}: ${key} is a list.`);
      continue;
    }
    total += list.length;
    const seen = new Set<string>();
    for (const t of list as Array<Record<string, unknown>>) {
      if (!t || typeof t !== "object" || Object.keys(t).some((k) => k !== "name" && k !== "owner" && k !== "readers") || !dataNameOk(kind, t.name) || !serviceNameOk(t.owner)) {
        errors.push(kind === "table" ? `rule ${id}: each table has a name, such as orders or billing.invoices, and the service that owns it.` : `rule ${id}: each ${kind} has a name and the service that owns it.`);
        continue;
      }
      if (seen.has(t.name.toLowerCase())) errors.push(`rule ${id} lists the ${kind} ${t.name} twice.`);
      seen.add(t.name.toLowerCase());
      errors.push(...readersErrors(`rule ${id}: the ${kind} ${t.name}`, t.readers, t.owner));
    }
  }
  if (total < 1 || total > MAX_DATA) errors.push(`rule ${id} needs 1 to ${MAX_DATA} tables, topics and buckets, each with its owner.`);
  return errors;
}

/** A service_calls rule: the repository's 1 to 20 services, up to MAX_SERVICES known services, and who uses whom. */
function callsRuleErrors(id: string, rule: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const services = rule.services;
  if (!Array.isArray(services) || services.length < 1 || services.length > MAX_RULE_SERVICES) return [`rule ${id} needs 1 to ${MAX_RULE_SERVICES} services, the ones this repository is.`];
  const names = new Set<string>();
  for (const s of services as Array<Record<string, unknown>>) {
    if (!s || typeof s !== "object" || Object.keys(s).some((k) => k !== "name" && k !== "paths") || !serviceNameOk(s.name)) {
      errors.push(`rule ${id}: each service has a name, and paths when the repository is several services.`);
      continue;
    }
    if (names.has(s.name)) errors.push(`rule ${id} lists the service ${s.name} twice.`);
    names.add(s.name);
    if (s.paths !== undefined && (!stringList(s.paths, MAX_ENTRIES, false) || s.paths.some((g) => !g || g.length > MAX_GLOB))) {
      errors.push(`rule ${id}: service ${s.name} has up to ${MAX_ENTRIES} globs of at most ${MAX_GLOB} characters.`);
    }
  }
  const known = rule.known;
  if (!Array.isArray(known) || known.length < 1 || known.length > 200 || !known.every(serviceNameOk) || new Set(known).size !== known.length) {
    return [...errors, `rule ${id} needs known: 1 to 200 different service names.`];
  }
  const uses = rule.uses;
  if (!Array.isArray(uses) || uses.length > MAX_RULE_SERVICES * 200) return [...errors, `rule ${id} needs a uses list of the services each of its services may call.`];
  for (const u of uses as Array<Record<string, unknown>>) {
    if (!u || typeof u !== "object" || Object.keys(u).some((k) => k !== "from" && k !== "to") || !names.has(u.from as string) || !(known as string[]).includes(u.to as string)) {
      errors.push(`rule ${id}: each uses entry names one of its services, from, and a known service, to.`);
    }
  }
  return errors;
}

/** A package name as npm, PyPI or Go write one: no spaces, no "..", at most 214 characters. */
export const clientPackageOk = (v: unknown): v is string =>
  typeof v === "string" && /^[@A-Za-z0-9_][A-Za-z0-9._~/@-]{0,213}$/.test(v) && !v.split("/").some((p) => p === "" || p === "." || p === "..");

/** A rule marked as the system map's: the calls rule, over every module, saying which service each package belongs to. */
function systemMarkErrors(id: string, rule: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const m = rule.system as Record<string, unknown> | null;
  const servicesOk = (v: unknown) =>
    v === undefined ||
    (!!v && typeof v === "object" && !Array.isArray(v) && Object.entries(v).length <= 2000 && Object.entries(v).every(([k, x]) => clientPackageOk(k) && serviceNameOk(x)));
  if (!m || typeof m !== "object" || Array.isArray(m) || Object.keys(m).some((k) => k !== "version" && k !== "services") || !Number.isInteger(m.version) || (m.version as number) < 1 || !servicesOk(m.services)) {
    errors.push(`rule ${id} system must be { "version": n, "services": { package: service } } from the organization's system map.`);
  }
  if (id === URLS_RULE_ID) {
    if (rule.type !== "service_calls") errors.push(`rule ${id} is the system map's, so it is a service_calls rule.`);
    if (m && typeof m === "object" && "services" in m) errors.push(`rule ${id} names no packages.`);
  } else if (id === DATA_RULE_ID) {
    if (rule.type !== "data_ownership") errors.push(`rule ${id} is the system map's, so it is a data_ownership rule.`);
    if (m && typeof m === "object" && "services" in m) errors.push(`rule ${id} names no packages.`);
  } else if (id === SERVICES_RULE_ID) {
    if (rule.type !== "service_dependency") errors.push(`rule ${id} is the system map's, so it is a service_dependency rule.`);
    if (m && typeof m === "object" && "services" in m) errors.push(`rule ${id} names no packages.`);
  } else if (id === SYSTEM_RULE_ID) {
    if (rule.type !== "deny_external" || rule.module !== EVERY_MODULE || rule.except !== undefined) errors.push(`rule ${id} is the system map's, so it is a deny_external rule over every module ("${EVERY_MODULE}").`);
  } else errors.push(`rule ${id} is marked as the system map's, whose rules are ${SYSTEM_RULE_ID}, ${SERVICES_RULE_ID}, ${DATA_RULE_ID} and ${URLS_RULE_ID}.`);
  if (rule.org !== undefined) errors.push(`rule ${id} cannot be both an organization rule and the system map's.`);
  return errors;
}

const isModule = (modules: unknown, name: unknown): boolean =>
  !!modules && typeof modules === "object" && typeof name === "string" && name !== EVERY_MODULE && Object.hasOwn(modules, name);

/** A resource type, or a glob over them: letters, digits, "_" and "*". */
const RESOURCE_GLOB = /^[A-Za-z0-9_*]{1,128}$/;
/** A tag or label key, and one of its values. */
const TAG_KEY = /^[A-Za-z0-9_.:/=+@ -]{1,128}$/;

/** An infra rule: 1 to MAX_INFRA_CHECKS checks, each of a known kind, and optionally the files it is about. */
function infraRuleErrors(id: string, rule: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (rule.files !== undefined && (!stringList(rule.files, MAX_ENTRIES, true) || rule.files.some((g) => !g || g.length > MAX_GLOB))) {
    errors.push(`rule ${id}: files is a list of 1 to ${MAX_ENTRIES} globs of at most ${MAX_GLOB} characters.`);
  }
  const checks = rule.checks;
  if (!Array.isArray(checks) || checks.length < 1 || checks.length > MAX_INFRA_CHECKS) return [...errors, `rule ${id} needs 1 to ${MAX_INFRA_CHECKS} checks.`];
  checks.forEach((c: unknown, i) => {
    const at = `rule ${id}, check ${i + 1}`;
    if (!c || typeof c !== "object" || Array.isArray(c)) return void errors.push(`${at} must be an object with a kind.`);
    const o = c as Record<string, unknown>;
    if (!INFRA_CHECK_KINDS.includes(o.kind as never)) return void errors.push(`${at} has the kind "${String(o.kind).slice(0, 40)}"; it is one of ${INFRA_CHECK_KINDS.join(", ")}.`);
    const allowed: Record<string, string[]> = { require_tags: ["kind", "resources", "tags", "values"], deny_public: ["kind"], deny_open_ingress: ["kind", "ports"], deny_resources: ["kind", "resources"] };
    const extra = Object.keys(o).filter((k) => !allowed[o.kind as string].includes(k));
    if (extra.length) errors.push(`${at} (${String(o.kind)}) does not take ${extra.join(", ")}.`);
    const resourcesOk = (v: unknown) => stringList(v, MAX_INFRA_ENTRIES, true) && v.every((r) => RESOURCE_GLOB.test(r));
    if (o.kind === "require_tags" || o.kind === "deny_resources") {
      if (!resourcesOk(o.resources)) errors.push(`${at}: resources is a list of 1 to ${MAX_INFRA_ENTRIES} resource types, such as aws_s3_bucket or aws_*.`);
    }
    if (o.kind === "require_tags") {
      if (!stringList(o.tags, MAX_INFRA_ENTRIES, true) || o.tags.some((t) => !TAG_KEY.test(t)) || new Set(o.tags).size !== o.tags.length) {
        errors.push(`${at}: tags is a list of 1 to ${MAX_INFRA_ENTRIES} different tag names.`);
      }
      if (o.values !== undefined) {
        const v = o.values as Record<string, unknown>;
        const tags = Array.isArray(o.tags) ? (o.tags as string[]) : [];
        if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).length > MAX_INFRA_ENTRIES) errors.push(`${at}: values maps tag names to the values each may have.`);
        else {
          for (const [k, list] of Object.entries(v)) {
            if (!tags.includes(k)) errors.push(`${at}: values names the tag ${k.slice(0, 60)}, which is not in tags.`);
            if (!stringList(list, 200, true) || list.some((x) => typeof x !== "string" || x.length > 256)) errors.push(`${at}: the values of ${k.slice(0, 60)} are 1 to 200 strings.`);
          }
        }
      }
    }
    if (o.kind === "deny_open_ingress" && o.ports !== undefined) {
      if (!Array.isArray(o.ports) || o.ports.length > MAX_INFRA_ENTRIES || o.ports.some((p) => !Number.isInteger(p) || (p as number) < 0 || (p as number) > 65535)) {
        errors.push(`${at}: ports is a list of up to ${MAX_INFRA_ENTRIES} port numbers.`);
      }
    }
  });
  return errors;
}

function stringList(value: unknown, max: number, required: boolean): value is string[] {
  return Array.isArray(value) && value.length <= max && (!required || value.length > 0) && value.every((x) => typeof x === "string");
}

function globErrors(id: string, key: string, value: unknown): string[] {
  return typeof value === "string" && value && value.length <= MAX_GLOB ? [] : [`rule ${id} ${key} must be a glob of at most ${MAX_GLOB} characters.`];
}

/** Up to MAX_LIST module names, each once, so that one rule cannot fill the description of a change to the rules. */
function moduleListErrors(id: string, key: string, value: unknown, modules: unknown, required: boolean): string[] {
  if (!stringList(value, MAX_LIST, required)) return [`rule ${id} ${key} must be ${required ? "a non empty" : "an"} array of at most ${MAX_LIST} module names.`];
  if (new Set(value).size < value.length) return [`rule ${id} ${key} names a module twice.`];
  return value.filter((m) => !isModule(modules, m)).slice(0, 5).map((m) => `rule ${id} references unknown module ${JSON.stringify(m.slice(0, 80))} in ${key}.`);
}

/** What is wrong with one exception, in the words validateArchitecture uses. */
export function exceptionErrors(ex: unknown): string[] {
  const errors: string[] = [];
  const e = (ex && typeof ex === "object" ? ex : null) as Record<string, unknown> | null;
  for (const k of ["rule", "file", "owner", "reason", "expires"] as const) {
    if (!e || typeof e[k] !== "string" || !e[k]) errors.push(`every exception needs "${k}".`);
  }
  if (e && typeof e.expires === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(e.expires)) {
    errors.push(`exception expires must be YYYY-MM-DD, got "${e.expires}".`);
  }
  return errors;
}

export const MAX_ALIASES = 1000;
/** As many as tsconfig paths may have for one pattern, so that init can write any of those. */
export const MAX_ALIAS_TARGETS = 50;

const stars = (s: string) => s.split("*").length - 1;

/** A module name with at most one "*", which is not a relative or absolute path. */
export function aliasNameOk(name: string): boolean {
  return !!name && stars(name) <= 1 && !name.startsWith(".") && !name.startsWith("/");
}

/** A repo relative path, with a "*" only when the name of its alias has one. */
export function aliasTargetOk(name: string, t: unknown): boolean {
  return typeof t === "string" && !!t && !t.startsWith("/") && !t.includes("\\") && !/^[a-z]:/i.test(t) && !t.split("/").includes("..") && stars(t) <= stars(name);
}

/** Aliases are names to repo relative paths, with at most one "*" each, which a target has only when its name has one. */
function aliasErrors(aliases: unknown): string[] {
  if (!aliases || typeof aliases !== "object" || Array.isArray(aliases)) return ["aliases must be an object of names to arrays of paths."];
  const entries = Object.entries(aliases);
  if (entries.length > MAX_ALIASES) return [`aliases may have at most ${MAX_ALIASES} names.`];
  const errors: string[] = [];
  for (const [name, targets] of entries) {
    const label = JSON.stringify(name.slice(0, 80));
    if (!aliasNameOk(name)) errors.push(`alias ${label} must be a module name with at most one "*".`);
    if (!Array.isArray(targets) || !targets.length || targets.length > MAX_ALIAS_TARGETS) {
      errors.push(`alias ${label} needs 1 to ${MAX_ALIAS_TARGETS} paths.`);
      continue;
    }
    if (targets.some((t) => !aliasTargetOk(name, t))) errors.push(`alias ${label} has a path that is not inside the repo or has a "*" its name does not have.`);
  }
  return errors;
}

/**
 * A login (`alice`, `@alice`) or a team of the organization (`@acme/payments`). On GitLab, a username, which may have
 * dots and underscores (`jane.doe`), or a group, which may be nested (`@acme/web/payments`).
 */
export const OWNER = /^@?[A-Za-z\d_](?:[A-Za-z\d_]|[.-](?=[A-Za-z\d_])){0,254}(?:\/[A-Za-z\d_][A-Za-z\d._-]{0,99}){0,20}$/;
/** Owners one module may name. */
export const MAX_OWNERS = 20;

/** Problems with a module's owners, for validateArchitecture. */
export function ownersErrors(name: string, owners: unknown): string[] {
  if (owners === undefined) return [];
  if (!Array.isArray(owners) || owners.length === 0 || owners.length > MAX_OWNERS) return [`module "${name}" owners must be a list of 1 to ${MAX_OWNERS} GitHub logins or teams, or GitLab usernames or groups.`];
  const bad = owners.filter((o) => typeof o !== "string" || !OWNER.test(o));
  return bad.length ? [`module "${name}" has owners that are not GitHub logins or teams (such as "@org/team"), or GitLab usernames or groups: ${bad.slice(0, 3).map((o) => JSON.stringify(String(o).slice(0, 60))).join(", ")}.`] : [];
}
