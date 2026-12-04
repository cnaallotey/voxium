import { CHANNELS, CONTRACT_KINDS, contractPathOk, MAX_CONSUMERS, MAX_CONTRACTS, plainLine, repoNameOk, serviceNameOk, type Channel, type ContractDef, type ContractKind } from "./contracts.js";
import { communicationErrors, directUsesOf, eventsOnly, limitOf, onlyInWords, type SystemCommunication } from "./communication.js";
import { DATA_KINDS, dataNameOk, MAX_DATA, type DataKind } from "./data.js";
import { clientPackageOk, DATA_RULE_ID, readersErrors, SERVICES_RULE_ID, SYSTEM_RULE_ID, URLS_RULE_ID, validateArchitecture } from "./schema.js";
import type { Architecture, Rule, SystemData, SystemUse } from "./types.js";

/*
 * The organization's system map: its services, the repositories they live in, the contracts they serve and who uses each
 * one. Kept in Voxium, a version at a time. Each repository takes its part of it into its own voxium/architecture.json
 * through an approved pull request, so enforcement keeps reading only the repository's file.
 */

export const MAX_SERVICES = 200;
export const MAX_MAP_CONTRACTS = 200;
/** The largest map, as JSON. */
export const MAX_MAP_BYTES = 256_000;
const MAX_SERVICE_PATHS = 20;
const MAX_CLIENTS = 10;

export interface SystemService {
  name: string;
  /** "owner/name". */
  repo: string;
  description?: string;
  /** Globs of the service's code, when one repository holds several services. */
  paths?: string[];
  /** Packages whose import means calling this service: its generated client, SDK or protobuf stubs. */
  clients?: string[];
  /** The business domain it belongs to, for the communication rule. */
  domain?: string;
}

export interface SystemConsumer {
  service: string;
  channel: Channel;
}

export interface SystemContract {
  /** Repo relative path in the service's repository. */
  path: string;
  /** The service that serves it. The contract lives in that service's repository. */
  service: string;
  kind?: ContractKind;
  consumers: SystemConsumer[];
}

/**
 * A table, topic or bucket, and the one service that owns it: the only one that may write it. With readers, only the
 * owner and those services may read it; without, reads are not checked.
 */
export interface SystemDataItem {
  name: string;
  kind: DataKind;
  owner: string;
  readers?: string[];
  description?: string;
}

export interface SystemMap {
  services: SystemService[];
  contracts: SystemContract[];
  /** Tables, topics and buckets with their owners. Writes to tables are checked; topics and buckets are for people and agents. */
  data?: SystemDataItem[];
  /** How services of different domains may talk: for example only through events. */
  communication?: SystemCommunication;
}

export interface SystemMapVersion extends SystemMap {
  version: number;
}

const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k));

/** What is wrong with a system map, in words a person can act on. Empty when it is valid. */
export function systemMapErrors(input: unknown): string[] {
  if (!isObj(input)) return ["The system map must be an object with services and contracts."];
  let size = 0;
  try {
    size = JSON.stringify(input).length;
  } catch {
    return ["The system map cannot be written as JSON."];
  }
  if (size > MAX_MAP_BYTES) return [`The system map is ${size} characters as JSON; at most ${MAX_MAP_BYTES} are allowed.`];
  const errors: string[] = [];
  if (!onlyKeys(input, ["services", "contracts", "data", "communication"])) errors.push("The system map has only services, contracts, data and communication.");
  const { services, contracts, data } = input;
  if (!Array.isArray(services)) return [...errors, "services must be a list."];
  if (!Array.isArray(contracts)) return [...errors, "contracts must be a list."];
  if (services.length > MAX_SERVICES) errors.push(`At most ${MAX_SERVICES} services are allowed, there are ${services.length}.`);
  if (data !== undefined && !Array.isArray(data)) return [...errors, "data must be a list."];
  if (Array.isArray(data) && data.length > MAX_DATA) errors.push(`At most ${MAX_DATA} tables, topics and buckets are allowed, there are ${data.length}.`);
  if (contracts.length > MAX_MAP_CONTRACTS) errors.push(`At most ${MAX_MAP_CONTRACTS} contracts are allowed, there are ${contracts.length}.`);
  if (errors.length) return errors;

  const repoOf = new Map<string, string>();
  const clientOf = new Map<string, string>();
  services.forEach((s, i) => {
    const at = `Service ${i + 1}`;
    if (!isObj(s) || !onlyKeys(s, ["name", "repo", "description", "paths", "clients", "domain"])) return void errors.push(`${at} must have a name and a repository.`);
    if (!serviceNameOk(s.name)) return void errors.push(`${at} needs a name of letters, digits, ".", "_" or "-", up to 64 characters.`);
    if (repoOf.has(s.name)) errors.push(`Service ${s.name} is listed twice.`);
    if (!repoNameOk(s.repo)) errors.push(`Service ${s.name} needs a repository written as owner/name.`);
    else repoOf.set(s.name, s.repo);
    if (s.description !== undefined && !plainLine(s.description, 300)) errors.push(`Service ${s.name}: the description is one line of at most 300 characters.`);
    if (s.paths !== undefined && (!Array.isArray(s.paths) || s.paths.length > MAX_SERVICE_PATHS || !s.paths.every((g) => plainLine(g, 512)))) {
      errors.push(`Service ${s.name}: paths are up to ${MAX_SERVICE_PATHS} globs.`);
    }
    if (s.clients !== undefined) {
      if (!Array.isArray(s.clients) || s.clients.length > MAX_CLIENTS || !s.clients.every(clientPackageOk)) errors.push(`Service ${s.name}: client packages are up to ${MAX_CLIENTS} package names, such as @acme/users-client.`);
      else
        for (const p of s.clients) {
          const owner = clientOf.get(p);
          if (owner && owner !== s.name) errors.push(`The package ${p} is the client of both ${owner} and ${s.name}.`);
          clientOf.set(p, s.name);
        }
    }
  });

  const perRepo = new Map<string, number>();
  const seen = new Set<string>();
  contracts.forEach((c, i) => {
    const at = `Contract ${i + 1}`;
    if (!isObj(c) || !onlyKeys(c, ["path", "service", "kind", "consumers"])) return void errors.push(`${at} must have a path, the service that serves it and its consumers.`);
    if (!contractPathOk(c.path)) return void errors.push(`${at} needs a path in its repository, without "..".`);
    if (!serviceNameOk(c.service) || !repoOf.has(c.service)) return void errors.push(`Contract ${c.path}: the service that serves it must be a service of the map.`);
    const repo = repoOf.get(c.service)!.toLowerCase();
    const key = `${repo}\u0000${c.path}`;
    if (seen.has(key)) errors.push(`Contract ${c.path} in ${repoOf.get(c.service)} is listed twice.`);
    seen.add(key);
    perRepo.set(repo, (perRepo.get(repo) ?? 0) + 1);
    if (c.kind !== undefined && !CONTRACT_KINDS.includes(c.kind as never)) errors.push(`Contract ${c.path}: kind must be one of ${CONTRACT_KINDS.join(", ")}.`);
    if (!Array.isArray(c.consumers) || c.consumers.length > MAX_CONSUMERS) return void errors.push(`Contract ${c.path}: consumers are a list of up to ${MAX_CONSUMERS} services.`);
    const users = new Set<string>();
    for (const u of c.consumers) {
      if (!isObj(u) || !onlyKeys(u, ["service", "channel"]) || !serviceNameOk(u.service) || !repoOf.has(u.service)) {
        errors.push(`Contract ${c.path}: each consumer must be a service of the map.`);
        continue;
      }
      if (!CHANNELS.includes(u.channel as never)) errors.push(`Contract ${c.path}: ${u.service} uses it over ${CHANNELS.join(", ")}.`);
      if (u.service === c.service) errors.push(`Contract ${c.path}: ${u.service} serves it, so it is not one of its consumers.`);
      if (users.has(u.service)) errors.push(`Contract ${c.path}: ${u.service} is listed twice.`);
      users.add(u.service);
    }
  });
  for (const [repo, n] of perRepo) if (n > MAX_CONTRACTS) errors.push(`${repo} would get ${n} contracts; a repository can hold at most ${MAX_CONTRACTS}.`);

  const named = new Set<string>();
  (Array.isArray(data) ? data : []).forEach((d, i) => {
    const at = `Data item ${i + 1}`;
    if (!isObj(d) || !onlyKeys(d, ["name", "kind", "owner", "readers", "description"])) return void errors.push(`${at} must have a name, a kind and the service that owns it.`);
    if (!DATA_KINDS.includes(d.kind as never)) return void errors.push(`${at}: the kind is one of ${DATA_KINDS.join(", ")}.`);
    if (!dataNameOk(d.kind, d.name)) {
      return void errors.push(d.kind === "table" ? `${at}: a table is named as SQL names it, such as orders or billing.invoices.` : `${at}: a ${d.kind} name has letters, digits, ".", "_", "-", ":" or "/", up to 255 characters.`);
    }
    if (!serviceNameOk(d.owner) || !repoOf.has(d.owner)) errors.push(`The ${d.kind} ${d.name}: the service that owns it must be a service of the map.`);
    const readerErrors = readersErrors(`The ${d.kind} ${d.name}`, d.readers, d.owner);
    errors.push(...readerErrors);
    if (!readerErrors.length && Array.isArray(d.readers)) {
      for (const r of d.readers as string[]) if (!repoOf.has(r)) errors.push(`The ${d.kind} ${d.name}: its reader ${r} must be a service of the map.`);
    }
    const key = `${d.kind}\0${d.name.toLowerCase()}`;
    if (named.has(key)) errors.push(`The ${d.kind} ${d.name} is listed twice.`);
    named.add(key);
    if (d.description !== undefined && !plainLine(d.description, 300)) errors.push(`The ${d.kind} ${d.name}: the description is one line of at most 300 characters.`);
  });
  // Domains and the communication rule are judged on a map whose services and contracts are sound.
  if (!errors.length) errors.push(...communicationErrors(input as unknown as SystemMap));
  return errors;
}

const MAX_NAMED = 10;
const names = (list: string[]) => (list.length > MAX_NAMED ? `${list.slice(0, MAX_NAMED).join(", ")} and ${list.length - MAX_NAMED} more` : list.join(", "));

/**
 * A sentence for a rule's description: the services some of `own` reach only through events, because their domains may
 * not call each other directly. Empty when there are none.
 */
function eventsNote(map: SystemMap, own: string[], keep: (p: { from: string; to: string }) => boolean = () => true): string {
  const pairs = eventsOnly(map, own).filter(keep);
  if (!pairs.length) return "";
  const limit = limitOf(map);
  const said = pairs.map((p) => `${p.from} reaches ${p.to} ${onlyInWords(limit(p.from, p.to) ?? [])}`);
  return ` By the communication rule between domains, ${said.slice(0, MAX_NAMED).join("; ")}${said.length > MAX_NAMED ? ` and ${said.length - MAX_NAMED} more` : ""}.`;
}

/**
 * The rule that keeps a repository's services to the calls the map allows: the client packages of every other service
 * none of them uses. Null when the repository is no service, or there is nothing to forbid.
 */
export function callsRule(map: SystemMapVersion, own: string[]): Rule | null {
  if (!own.length) return null;
  const uses = directUsesOf(map);
  const mine = new Set(own);
  const allowed = new Set(own.flatMap((s) => [...(uses.get(s) ?? [])]));
  const services: Record<string, string> = {};
  for (const t of map.services) {
    if (mine.has(t.name) || allowed.has(t.name)) continue;
    for (const p of t.clients ?? []) services[p] = t.name;
  }
  const packages = Object.keys(services).sort();
  if (!packages.length) return null;
  const used = [...allowed].filter((t) => !mine.has(t)).sort();
  const who = names([...own].sort());
  return {
    id: SYSTEM_RULE_ID,
    type: "deny_external",
    module: "*",
    packages,
    severity: "block",
    description: (used.length
      ? `${who} only call${own.length === 1 ? "s" : ""} the services the system map lists ${own.length === 1 ? "it" : "them"} as using: ${names(used)}.`
      : `${who} call${own.length === 1 ? "s" : ""} no other service in the system map.`) + eventsNote(map, own),
    rationale: "Calls between services follow the approved system map, so every dependency is known and the owners of an API hear before a change breaks it.",
    system: { version: map.version, services: Object.fromEntries(packages.map((p) => [p, services[p]])) },
  } as Rule;
}

/**
 * The rule that keeps services sharing a repository apart: each with its folders, importing another's code only where
 * the map lists it as using that service. Null unless at least two of the repository's services have folders.
 */
export function servicesRule(map: SystemMapVersion, own: string[]): Rule | null {
  const mine = map.services.filter((s) => own.includes(s.name) && s.paths?.length).slice(0, 20);
  if (mine.length < 2) return null;
  const uses = directUsesOf(map);
  const names = new Set(mine.map((s) => s.name));
  const allowed = mine.flatMap((s) => [...(uses.get(s.name) ?? [])].filter((t) => names.has(t) && t !== s.name).sort().map((t) => ({ from: s.name, to: t })));
  const said = allowed.map((a) => `${a.from} uses ${a.to}`);
  return {
    id: SERVICES_RULE_ID,
    type: "service_dependency",
    services: mine.map((s) => ({ name: s.name, paths: s.paths! })),
    allowed,
    severity: "block",
    description: `The services in this repository import each other's code only where the system map lists one as using the other${said.length ? `: ${said.slice(0, MAX_NAMED).join("; ")}${said.length > MAX_NAMED ? ` and ${said.length - MAX_NAMED} more` : ""}.` : ". None does yet."}${eventsNote(map, [...names], (p) => names.has(p.to))}`,
    rationale: "Services stay separate even when they share a repository, so each can change, deploy and be owned on its own, and every dependency between them is known.",
    system: { version: map.version },
  } as Rule;
}

/**
 * The rule that keeps the writes to each table of the map to the service that owns it. Null when the repository is no
 * service, the map lists no table, or every table belongs to the repository's one service.
 */
export function dataRule(map: SystemMapVersion, own: string[]): Rule | null {
  if (!own.length) return null;
  const of = (kind: string) => (map.data ?? []).filter((d) => d.kind === kind).map((d) => ({ name: d.name, owner: d.owner, ...(d.readers ? { readers: [...d.readers] } : {}) }));
  const [tables, topics, buckets] = [of("table"), of("topic"), of("bucket")];
  const all = [...tables, ...topics, ...buckets];
  if (!all.length || (own.length === 1 && all.every((t) => t.owner === own[0]))) return null;
  const mine = map.services.filter((s) => own.includes(s.name)).slice(0, 20);
  const services = mine.map((s) => (mine.length > 1 && s.paths?.length ? { name: s.name, paths: s.paths } : { name: s.name }));
  const owned = all.filter((t) => own.includes(t.owner)).map((t) => t.name);
  const who = names([...own].sort());
  return {
    id: DATA_RULE_ID,
    type: "data_ownership",
    ...(tables.length ? { tables } : {}),
    ...(topics.length ? { topics } : {}),
    ...(buckets.length ? { buckets } : {}),
    services,
    severity: "block",
    description: owned.length
      ? `${who} write${own.length === 1 ? "s" : ""} only the tables, topics and buckets the system map says ${own.length === 1 ? "it owns" : "they own"}: ${names(owned)}.`
      : `${who} write${own.length === 1 ? "s" : ""} no table, topic or bucket of the system map, since other services own them all.`,
    rationale: "Each table, topic and bucket has one owning service, so the rules about its data live in one place and other services change it through that service's API.",
    system: { version: map.version },
  } as Rule;
}

/**
 * The rule that keeps calls by URL, address, environment variable and manifest link to the services the map lists as
 * used. Null when the repository is no service, or each of its services uses every other one.
 */
export function urlsRule(map: SystemMapVersion, own: string[]): Rule | null {
  const mine = map.services.filter((s) => own.includes(s.name)).slice(0, 20);
  if (!mine.length) return null;
  const known = map.services.map((s) => s.name).slice(0, MAX_SERVICES);
  const used = directUsesOf(map);
  const uses = mine.flatMap((s) => [...(used.get(s.name) ?? [])].filter((t) => t !== s.name && known.includes(t)).sort().map((to) => ({ from: s.name, to })));
  const pairs = new Set(uses.map((u) => `${u.from}\0${u.to}`));
  if (mine.every((s) => known.every((k) => k === s.name || pairs.has(`${s.name}\0${k}`)))) return null;
  const services = mine.map((s) => (mine.length > 1 && s.paths?.length ? { name: s.name, paths: s.paths } : { name: s.name }));
  const who = names(mine.map((s) => s.name).sort());
  const one = mine.length === 1;
  const targets = [...new Set(uses.map((u) => u.to))].sort();
  return {
    id: URLS_RULE_ID,
    type: "service_calls",
    services,
    uses,
    known,
    severity: "block",
    description: `${who} reach${one ? "es" : ""} other services by URL, address, environment variable or manifest link only where the system map lists ${one ? "it" : "them"} as using them${targets.length ? `: ${names(targets)}` : ""}.${eventsNote(map, mine.map((s) => s.name), (p) => known.includes(p.to))}`,
    rationale: "Calls between services follow the approved system map whatever way they are made, so every dependency is known and the owners of an API hear before a change breaks it.",
    system: { version: map.version },
  } as Rule;
}

/** The map's tables, topics and buckets with their owners, for the repository's agents. */
export function dataOf(map: SystemMap): SystemData[] {
  return (map.data ?? []).slice(0, MAX_DATA).map((d) => ({ name: d.name, kind: d.kind, owner: d.owner, ...(d.readers ? { readers: [...d.readers] } : {}) }));
}

/** What a repository's services use outside it: each service, its client packages and the channels, in name order. */
export function usesFromRepo(map: SystemMap, own: string[]): SystemUse[] {
  const mine = new Set(own);
  const channels = new Map<string, Set<string>>();
  for (const c of map.contracts) {
    if (mine.has(c.service)) continue;
    for (const u of c.consumers) if (mine.has(u.service)) (channels.get(c.service) ?? channels.set(c.service, new Set()).get(c.service)!).add(u.channel);
  }
  const clientsOf = new Map(map.services.map((s) => [s.name, s.clients ?? []]));
  // A service used only through events, as the communication rule asks between domains, gets no client to import.
  const direct = directUsesOf(map);
  const called = (service: string) => own.some((o) => direct.get(o)?.has(service));
  return [...channels.keys()].sort().slice(0, 200).map((service) => {
    const use: SystemUse = { service, channels: [...channels.get(service)!].sort() };
    const clients = clientsOf.get(service) ?? [];
    if (clients.length && called(service)) use.clients = clients;
    return use;
  });
}

/** The part of the map one repository takes: the services it is, and the contracts it serves, with who uses them. */
export function systemSlice(map: SystemMapVersion, repo: string): { services: string[]; contracts: ContractDef[]; rules: Rule[] } {
  const repoOf = new Map(map.services.map((s) => [s.name, s.repo]));
  const services = map.services.filter((s) => sameRepo(s.repo, repo)).map((s) => s.name);
  const contracts = map.contracts
    .filter((c) => sameRepo(repoOf.get(c.service) ?? "", repo))
    .map((c): ContractDef => {
      const def: ContractDef = { path: c.path };
      if (c.kind) def.kind = c.kind;
      // Services only: the repository's file is read by everyone who can open it, and a consumer's repository may be one
      // they cannot. The platform finds each service's repository in the map, for those who can open it.
      if (c.consumers.length) def.consumers = c.consumers.map((u) => ({ service: u.service, channel: u.channel }));
      def.system = { version: map.version };
      return def;
    });
  return { services, contracts, rules: [callsRule(map, services), servicesRule(map, services), dataRule(map, services), urlsRule(map, services)].filter((r): r is Rule => r !== null) };
}

/** Whether a repository has a part in the map: a service in it, or a contract of one. */
export function inSystemMap(map: SystemMap, repo: string): boolean {
  return map.services.some((s) => sameRepo(s.repo, repo));
}

export interface SystemApplied {
  arch: Architecture;
  /** Why the map cannot be applied to this repository. Nothing was changed when there are any. */
  conflicts: string[];
}

/**
 * The architecture with this repository's part of the map in it. Contracts from the map replace those an earlier version
 * gave, in their place, new ones are added at the end, and those the map no longer gives are removed. Contracts the
 * repository lists on its own stay as they are. Applying the same version again changes nothing. Refused, with nothing
 * changed, when the repository lists on its own a contract the map gives, or the result would not be valid rules.
 */
export function applySystemMap(arch: Architecture, map: SystemMapVersion, repo: string, org: string): SystemApplied {
  const conflicts = [...systemMapErrors({ services: map.services, contracts: map.contracts, ...(map.data ? { data: map.data } : {}), ...(map.communication ? { communication: map.communication } : {}) })];
  if (!Number.isInteger(map.version) || map.version < 1) conflicts.push("The version of a system map is a whole number from 1.");
  if (!plainLine(org, 100)) conflicts.push("The organization needs a name.");
  if (conflicts.length) return { arch, conflicts };

  const slice = systemSlice(map, repo);
  if (slice.services.length > 20) return { arch, conflicts: [`${repo} is ${slice.services.length} services in the map; a repository can be at most 20.`] };
  const incoming = new Map(slice.contracts.map((c) => [c.path, c]));
  for (const id of [SYSTEM_RULE_ID, SERVICES_RULE_ID, DATA_RULE_ID, URLS_RULE_ID]) {
    if (arch.rules.some((r) => r.id === id && !r.system)) conflicts.push(`This repository has its own rule ${id}, the id of a rule the system map gives. Rename it first.`);
  }
  for (const c of arch.contracts ?? []) {
    if (!c.system && incoming.has(c.path)) conflicts.push(`This repository lists the contract ${c.path} on its own. Remove it from voxium/architecture.json first, and the map's entry takes its place.`);
  }
  if (conflicts.length) return { arch, conflicts };

  const contracts: ContractDef[] = [];
  for (const c of arch.contracts ?? []) {
    if (!c.system) contracts.push(c);
    else if (incoming.has(c.path)) {
      const next = incoming.get(c.path)!;
      // An owner module is the repository's to say, so it stays across versions.
      contracts.push(c.owner ? { ...next, owner: c.owner } : next);
      incoming.delete(c.path);
    }
  }
  contracts.push(...incoming.values());
  // The map's rules stay where they were, new ones come last, and one goes when it has nothing left to say.
  const coming = new Map(slice.rules.map((r) => [r.id, r]));
  const rules: Rule[] = [];
  for (const r of arch.rules) {
    if (!r.system) rules.push(r);
    else if (coming.has(r.id)) {
      rules.push(coming.get(r.id)!);
      coming.delete(r.id);
    }
  }
  rules.push(...coming.values());
  const out: Architecture = { ...arch, rules };
  if (contracts.length) out.contracts = contracts;
  else delete out.contracts;
  const uses = usesFromRepo(map, slice.services);
  const data = slice.services.length ? dataOf(map) : [];
  out.meta = { ...(arch.meta ?? {}), system: { org, version: map.version, services: slice.services, ...(uses.length ? { uses } : {}), ...(data.length ? { data } : {}) } };
  const v = validateArchitecture(out);
  return v.ok ? { arch: out, conflicts: [] } : { arch, conflicts: v.errors };
}
