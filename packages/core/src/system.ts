import { CHANNELS, CONTRACT_KINDS, contractPathOk, MAX_CONSUMERS, MAX_CONTRACTS, plainLine, repoNameOk, serviceNameOk, type Channel, type ContractDef, type ContractKind } from "./contracts.js";
import { validateArchitecture } from "./schema.js";
import type { Architecture } from "./types.js";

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

export interface SystemService {
  name: string;
  /** "owner/name". */
  repo: string;
  description?: string;
  /** Globs of the service's code, when one repository holds several services. */
  paths?: string[];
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

export interface SystemMap {
  services: SystemService[];
  contracts: SystemContract[];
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
  if (!onlyKeys(input, ["services", "contracts"])) errors.push("The system map has only services and contracts.");
  const { services, contracts } = input;
  if (!Array.isArray(services)) return [...errors, "services must be a list."];
  if (!Array.isArray(contracts)) return [...errors, "contracts must be a list."];
  if (services.length > MAX_SERVICES) errors.push(`At most ${MAX_SERVICES} services are allowed, there are ${services.length}.`);
  if (contracts.length > MAX_MAP_CONTRACTS) errors.push(`At most ${MAX_MAP_CONTRACTS} contracts are allowed, there are ${contracts.length}.`);
  if (errors.length) return errors;

  const repoOf = new Map<string, string>();
  services.forEach((s, i) => {
    const at = `Service ${i + 1}`;
    if (!isObj(s) || !onlyKeys(s, ["name", "repo", "description", "paths"])) return void errors.push(`${at} must have a name and a repository.`);
    if (!serviceNameOk(s.name)) return void errors.push(`${at} needs a name of letters, digits, ".", "_" or "-", up to 64 characters.`);
    if (repoOf.has(s.name)) errors.push(`Service ${s.name} is listed twice.`);
    if (!repoNameOk(s.repo)) errors.push(`Service ${s.name} needs a repository written as owner/name.`);
    else repoOf.set(s.name, s.repo);
    if (s.description !== undefined && !plainLine(s.description, 300)) errors.push(`Service ${s.name}: the description is one line of at most 300 characters.`);
    if (s.paths !== undefined && (!Array.isArray(s.paths) || s.paths.length > MAX_SERVICE_PATHS || !s.paths.every((g) => plainLine(g, 512)))) {
      errors.push(`Service ${s.name}: paths are up to ${MAX_SERVICE_PATHS} globs.`);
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
  return errors;
}

/** The part of the map one repository takes: the services it is, and the contracts it serves, with who uses them. */
export function systemSlice(map: SystemMapVersion, repo: string): { services: string[]; contracts: ContractDef[] } {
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
  return { services, contracts };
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
  const conflicts = [...systemMapErrors({ services: map.services, contracts: map.contracts })];
  if (!Number.isInteger(map.version) || map.version < 1) conflicts.push("The version of a system map is a whole number from 1.");
  if (!plainLine(org, 100)) conflicts.push("The organization needs a name.");
  if (conflicts.length) return { arch, conflicts };

  const slice = systemSlice(map, repo);
  if (slice.services.length > 20) return { arch, conflicts: [`${repo} is ${slice.services.length} services in the map; a repository can be at most 20.`] };
  const incoming = new Map(slice.contracts.map((c) => [c.path, c]));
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
  const out: Architecture = { ...arch };
  if (contracts.length) out.contracts = contracts;
  else delete out.contracts;
  out.meta = { ...(arch.meta ?? {}), system: { org, version: map.version, services: slice.services } };
  const v = validateArchitecture(out);
  return v.ok ? { arch: out, conflicts: [] } : { arch, conflicts: v.errors };
}
