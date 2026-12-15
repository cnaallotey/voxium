import type { D1Database } from "./d1";
import { channelsInWords, contractPathOf, onlyInWords, contractsOf, isContractLabel, MAX_MAP_BYTES, systemMapErrors, type DomainAllowance, type SystemCommunication, type SystemContract, type SystemMap } from "@voxium/core";
import { rulesHash } from "./proposals";
import type { Who } from "./session-access";
import { latestSystemMap, listReposForUser, type SystemDraftRow, type SystemMapRow } from "./store";

/*
 * The organization's system map on the platform. It names repositories, and a person may only learn the name of one they
 * can open: a repository they cannot open reaches their browser as a placeholder, which the server turns back into the
 * name when they send the map, and every repository they name themselves must be one they can open.
 */

/** How a repository the viewer cannot open is written in the map their browser gets. */
export const HIDDEN_PREFIX = "@hidden-";
/** The largest map text a form may send. Placeholders are shorter than names, so this is the map's own limit. */
export const MAX_MAP_TEXT = MAX_MAP_BYTES;
const MAX_LINES = 60;

const lower = (s: string) => s.toLowerCase();

export const EMPTY_MAP: SystemMap = { services: [], contracts: [] };

/** A stored map, or null when what is stored is not a valid one. */
export function mapOf(row: Pick<SystemMapRow | SystemDraftRow, "map_json"> | null | undefined): SystemMap | null {
  if (!row) return null;
  try {
    const map = JSON.parse(row.map_json) as unknown;
    return systemMapErrors(map).length ? null : (map as SystemMap);
  } catch {
    return null;
  }
}

/** The repositories of a map the viewer cannot open, in a fixed order, so that a placeholder means the same each time. */
export function hiddenRepos(map: SystemMap, visible: ReadonlySet<string>): string[] {
  const names = new Map<string, string>();
  for (const s of map.services) if (!visible.has(lower(s.repo)) && !names.has(lower(s.repo))) names.set(lower(s.repo), s.repo);
  return [...names.keys()].sort().map((k) => names.get(k)!);
}

/** The map as a viewer may see it: names of repositories they cannot open become placeholders. */
export function redactMap(map: SystemMap, visible: ReadonlySet<string>): SystemMap {
  const hidden = hiddenRepos(map, visible);
  return {
    services: map.services.map((s) => (visible.has(lower(s.repo)) ? s : { ...s, repo: `${HIDDEN_PREFIX}${hidden.findIndex((h) => lower(h) === lower(s.repo)) + 1}` })),
    contracts: map.contracts,
    ...(map.data ? { data: map.data } : {}),
    ...(map.communication ? { communication: map.communication } : {}),
  };
}

export type ParsedMap = { ok: true; map: SystemMap; text: string } | { ok: false; errors: string[] };

/**
 * A map as a person sent it from the System page: placeholders become the repositories they stand for in `base`, the map
 * the page was made from, and every other repository must be one the person can open, written as Voxium has it.
 */
export function readSentMap(input: unknown, base: SystemMap | null, visible: ReadonlyMap<string, string>): ParsedMap {
  if (typeof input !== "string" || !input.trim()) return { ok: false, errors: ["The map was not sent."] };
  if (input.length > MAX_MAP_TEXT) return { ok: false, errors: [`The map may be at most ${Math.floor(MAX_MAP_TEXT / 1024)} KB.`] };
  let sent: unknown;
  try {
    sent = JSON.parse(input);
  } catch {
    return { ok: false, errors: ["The map could not be read."] };
  }
  if (!sent || typeof sent !== "object" || !Array.isArray((sent as SystemMap).services)) return { ok: false, errors: ["The map has no services."] };
  const hidden = hiddenRepos(base ?? EMPTY_MAP, new Set(visible.keys()));
  const errors: string[] = [];
  const services = (sent as SystemMap).services.map((s, i) => {
    if (!s || typeof s !== "object" || typeof s.repo !== "string") return s;
    if (s.repo.startsWith(HIDDEN_PREFIX)) {
      const n = Number(s.repo.slice(HIDDEN_PREFIX.length));
      const repo = Number.isInteger(n) && n >= 1 ? hidden[n - 1] : undefined;
      if (!repo) errors.push(`Service ${i + 1}: pick its repository from the list.`);
      return { ...s, repo: repo ?? s.repo };
    }
    // Only names the person can open, so the answer never tells them whether some other repository exists.
    const known = visible.get(lower(s.repo));
    if (!known) errors.push(`Service ${typeof s.name === "string" ? s.name.slice(0, 64) : i + 1}: pick its repository from the list.`);
    return { ...s, repo: known ?? s.repo };
  });
  if (errors.length) return { ok: false, errors: errors.slice(0, 10) };
  const map = { ...(sent as SystemMap), services };
  const problems = systemMapErrors(map);
  if (problems.length) return { ok: false, errors: problems.slice(0, 10) };
  // Stored as Voxium writes it, so the same map is the same text.
  const stored: SystemMap = { services: map.services, contracts: map.contracts, ...(map.data?.length ? { data: map.data } : {}), ...(map.communication ? { communication: map.communication } : {}) };
  return { ok: true, map: stored, text: `${JSON.stringify(stored, null, 2)}\n` };
}

/** Who may read a table, topic or bucket, as a version changes it: limited, opened up, or readers added and taken off. */
function readerChanges(d: NonNullable<SystemMap["data"]>[number], o: NonNullable<SystemMap["data"]>[number] | undefined): string[] {
  const item = `the ${d.kind} ${d.name}`;
  const [was, now] = [o?.readers, d.readers];
  const who = (list: string[]) => (list.length ? `${d.owner} and ${list.join(", ")}` : d.owner);
  if (now && !was) return [`Lets only ${who(now)} read ${item}`];
  if (!now && was) return [`Lets any service read ${item}`];
  if (!now || !was) return [];
  const added = now.filter((r) => !was.includes(r));
  const gone = was.filter((r) => !now.includes(r));
  return [...(added.length ? [`Lets ${added.join(", ")} read ${item}`] : []), ...(gone.length ? [`No longer lets ${gone.join(", ")} read ${item}`] : [])];
}

/** What a preview showed, so that saving saves that and nothing that changed since. */
export const systemDraftHash = (d: Pick<SystemDraftRow, "based_on" | "map_json" | "note">) => rulesHash(JSON.stringify(["system", d.based_on, d.map_json, d.note]));

const contractKey = (c: SystemContract) => `${c.service}\u0000${c.path}`;
const usersOf = (c: SystemContract) => c.consumers.map((u) => `${u.service} over ${u.channel}`);

/**
 * What a new version changes, in plain lines. Repositories are written through `repo`, which says "a repository you
 * cannot open" for those the viewer cannot.
 */
export function describeMapChange(before: SystemMap | null, after: SystemMap, repo: (name: string) => string): string[] {
  const out: string[] = [];
  const was = before ?? EMPTY_MAP;
  const oldS = new Map(was.services.map((s) => [s.name, s]));
  const newS = new Map(after.services.map((s) => [s.name, s]));
  for (const [name, s] of newS) {
    const o = oldS.get(name);
    if (!o) out.push(`Adds the service ${name}, in ${repo(s.repo)}${s.clients?.length ? `, with the client packages ${s.clients.join(", ")}` : ""}`);
    else {
      if (lower(o.repo) !== lower(s.repo)) out.push(`Moves the service ${name} from ${repo(o.repo)} to ${repo(s.repo)}`);
      if ((o.description ?? "") !== (s.description ?? "")) out.push(`Changes the description of ${name}`);
      if (JSON.stringify(o.paths ?? []) !== JSON.stringify(s.paths ?? [])) out.push(`Changes where the code of ${name} is`);
      for (const p of s.clients ?? []) if (!(o.clients ?? []).includes(p)) out.push(`${p} is now a client package of ${name}`);
      for (const p of o.clients ?? []) if (!(s.clients ?? []).includes(p)) out.push(`${p} is no longer a client package of ${name}`);
      if ((o.domain ?? "") !== (s.domain ?? "")) out.push(s.domain ? `Puts ${name} in the domain ${s.domain}${o.domain ? `, from ${o.domain}` : ""}` : `Takes ${name} out of the domain ${o.domain}`);
    }
    if (!o && s.domain) out.push(`Puts ${name} in the domain ${s.domain}`);
  }
  for (const name of oldS.keys()) if (!newS.has(name)) out.push(`Removes the service ${name}`);

  const oldC = new Map(was.contracts.map((c) => [contractKey(c), c]));
  const newC = new Map(after.contracts.map((c) => [contractKey(c), c]));
  for (const [k, c] of newC) {
    const o = oldC.get(k);
    const users = usersOf(c);
    if (!o) {
      out.push(`Adds the contract ${c.path} of ${c.service}${users.length ? `, used by ${users.join(", ")}` : ", used by no service yet"}`);
      continue;
    }
    if ((o.kind ?? null) !== (c.kind ?? null)) out.push(`Reads ${c.path} of ${c.service} as ${c.kind ?? "what its file says it is"}`);
    const before = usersOf(o);
    for (const u of users) if (!before.includes(u)) out.push(`${c.path} of ${c.service} is now used by ${u}`);
    for (const u of before) if (!users.includes(u)) out.push(`${c.path} of ${c.service} is no longer used by ${u}`);
  }
  for (const [k, o] of oldC) if (!newC.has(k)) out.push(`Removes the contract ${o.path} of ${o.service}. Its repository stops protecting it once it takes this version`);

  const dataKey = (d: { kind: string; name: string }) => `${d.kind}\u0000${lower(d.name)}`;
  const oldD = new Map((was.data ?? []).map((d) => [dataKey(d), d]));
  const newD = new Map((after.data ?? []).map((d) => [dataKey(d), d]));
  for (const [k, d] of newD) {
    const o = oldD.get(k);
    const checked = d.kind === "table" ? ": only its code may write it" : "";
    if (!o) out.push(`Says ${d.owner} owns the ${d.kind} ${d.name}${checked}`);
    else if (o.owner !== d.owner) out.push(`Moves the ${d.kind} ${d.name} from ${o.owner} to ${d.owner}${checked}`);
    else if ((o.description ?? "") !== (d.description ?? "")) out.push(`Changes the description of the ${d.kind} ${d.name}`);
    out.push(...readerChanges(d, o));
  }
  for (const [k, o] of oldD) if (!newD.has(k)) out.push(`Removes the ${o.kind} ${o.name}${o.kind === "table" ? ", so any service may write it" : ""}`);

  out.push(...communicationChanges(was.communication, after.communication));
  return out.length > MAX_LINES ? [...out.slice(0, MAX_LINES), `And ${out.length - MAX_LINES} more`] : out;
}

export interface AffectedService {
  /** The service, or the name the rules give in words. */
  name: string;
  channel?: string;
  /** Its repository when the viewer can open it; null when they cannot, or the map does not know the service. */
  repo: { id: number; full_name: string } | null;
  /** Why there is no repository to show. */
  missing?: "hidden" | "unknown" | "words";
}

export interface AffectedContract {
  path: string;
  services: AffectedService[];
}

/**
 * Who a pull request's breaking contract changes affect, from the base rules, with each service's repository from the
 * newest system map, shown only when the viewer can open it.
 */
export async function affectedServices(
  db: D1Database,
  orgId: number,
  who: Who,
  baseArch: string | null | undefined,
  labels: readonly string[],
): Promise<{ contracts: AffectedContract[]; mapVersion: number | null }> {
  const paths = labels.filter(isContractLabel).map(contractPathOf);
  if (!paths.length) return { contracts: [], mapVersion: null };
  const defs = contractsOf(baseArch);
  const row = await latestSystemMap(db, orgId);
  const map = mapOf(row);
  const repoOf = new Map((map?.services ?? []).map((s) => [s.name, s.repo.toLowerCase()]));
  const mine = new Map((await listReposForUser(db, who, orgId)).map((r) => [r.full_name.toLowerCase(), { id: r.id, full_name: r.full_name }]));
  const contracts = paths.map((path) => {
    const def = defs.find((d) => d.path === path);
    const services = (def?.consumers ?? []).map((c): AffectedService => {
      if (typeof c === "string") return { name: c, repo: null, missing: "words" };
      const repo = repoOf.get(c.service);
      if (!repo) return { name: c.service, channel: c.channel, repo: null, missing: "unknown" };
      const open = mine.get(repo);
      return open ? { name: c.service, channel: c.channel, repo: open } : { name: c.service, channel: c.channel, repo: null, missing: "hidden" };
    });
    return { path, services };
  });
  return { contracts, mapVersion: row?.version ?? null };
}

/** What a new version changes in how domains talk, in plain lines. */
function communicationChanges(was: SystemCommunication | undefined, now: SystemCommunication | undefined): string[] {
  if (!was && !now) return [];
  if (!now) return ["Removes the communication rule, so services of different domains may call each other wherever the map lists a use"];
  const out: string[] = [];
  const between = (c: SystemCommunication) => onlyInWords(c.betweenDomains);
  if (!was) out.push(`Services of different domains may talk ${between(now)}, unless a pair of domains is allowed more`);
  else if (between(was) !== between(now)) out.push(`Services of different domains may now talk ${between(now)}, instead of ${between(was)}`);
  const pair = (a: DomainAllowance) => `${a.from} to ${a.to}`;
  const before = new Map((was?.allow ?? []).map((a) => [pair(a), channelsInWords(a.channels)]));
  const after = new Map((now.allow ?? []).map((a) => [pair(a), channelsInWords(a.channels)]));
  for (const [k, v] of after) if (before.get(k) !== v) out.push(`Services of ${k.replace(" to ", " may also call services of ")} ${v}`);
  for (const k of before.keys()) if (!after.has(k)) out.push(`Services of ${k.replace(" to ", " may no longer call services of ")} beyond the general rule`);
  return out;
}

export interface DiagramNode {
  name: string;
  repo: string;
  domain?: string;
  x: number;
  y: number;
}

export interface DiagramEdge {
  from: string;
  to: string;
  /** Listed in the map, or found in code without being listed. */
  kind: "uses" | "undeclared";
  channels: string[];
  count: number;
  known: number;
}

export const DIAGRAM = { width: 860, boxW: 140, boxH: 40, rowH: 100, perRow: 6 };

/**
 * The map as a picture: a row for each depth, services that use others above the ones they use, so that arrows point
 * down. Calls found in code that the map does not list are edges of their own. Rows longer than DIAGRAM.perRow wrap.
 */
export function layoutSystem(map: SystemMap, calls: Array<{ from: string; to: string; count: number; known: number }>): { nodes: DiagramNode[]; edges: DiagramEdge[]; height: number } {
  const names = new Set(map.services.map((s) => s.name));
  const uses = new Map<string, Set<string>>();
  const channels = new Map<string, Set<string>>();
  for (const c of map.contracts) {
    for (const u of c.consumers) {
      if (!names.has(u.service) || !names.has(c.service) || u.service === c.service) continue;
      (uses.get(u.service) ?? uses.set(u.service, new Set()).get(u.service)!).add(c.service);
      const k = `${u.service}\u0000${c.service}`;
      (channels.get(k) ?? channels.set(k, new Set()).get(k)!).add(u.channel);
    }
  }
  // Depth: how long the longest chain of uses below a service is. A cycle counts once.
  const depth = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (s: string): number => {
    if (depth.has(s)) return depth.get(s)!;
    if (visiting.has(s)) return 0;
    visiting.add(s);
    const d = Math.max(0, ...[...(uses.get(s) ?? [])].map((t) => depthOf(t) + 1));
    visiting.delete(s);
    depth.set(s, d);
    return d;
  };
  for (const s of names) depthOf(s);
  const maxDepth = Math.max(0, ...depth.values());
  const rows: string[][] = [];
  for (let d = maxDepth; d >= 0; d--) {
    const row = [...names].filter((s) => depth.get(s) === d).sort();
    for (let i = 0; i < row.length; i += DIAGRAM.perRow) rows.push(row.slice(i, i + DIAGRAM.perRow));
  }
  const byName = new Map(map.services.map((s) => [s.name, s]));
  const nodes: DiagramNode[] = [];
  rows.forEach((row, r) => {
    const gap = DIAGRAM.width / row.length;
    row.forEach((name, i) => {
      const s = byName.get(name)!;
      nodes.push({ name, repo: s.repo, ...(s.domain ? { domain: s.domain } : {}), x: gap * i + gap / 2 - DIAGRAM.boxW / 2, y: r * DIAGRAM.rowH });
    });
  });
  const edges: DiagramEdge[] = [];
  for (const [from, tos] of uses) for (const to of [...tos].sort()) edges.push({ from, to, kind: "uses", channels: [...channels.get(`${from}\u0000${to}`)!].sort(), count: 0, known: 0 });
  const undeclared = new Map<string, DiagramEdge>();
  for (const c of calls) {
    if (!names.has(c.from) || !names.has(c.to) || c.from === c.to) continue;
    const k = `${c.from}\u0000${c.to}`;
    const e = undeclared.get(k) ?? { from: c.from, to: c.to, kind: "undeclared" as const, channels: [], count: 0, known: 0 };
    e.count += c.count;
    e.known += c.known;
    undeclared.set(k, e);
  }
  edges.push(...[...undeclared.values()].sort((a, b) => b.count - a.count));
  return { nodes, edges, height: Math.max(1, rows.length) * DIAGRAM.rowH };
}
