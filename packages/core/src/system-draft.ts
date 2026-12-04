import { findTableWrites, isSqlPath, MAX_DATA, sameTable, tableNameOk } from "./data.js";
import { parse as parseYaml } from "yaml";
import { directUsesOf, limitOf, onlyInWords } from "./communication.js";
import { contractPathOk, MAX_CONSUMERS, MAX_CONTRACTS, serviceNameOk, type ContractKind } from "./contracts.js";
import { clientPackageOk } from "./schema.js";
import { MAX_MAP_CONTRACTS, MAX_SERVICES, systemMapErrors, type SystemContract, type SystemMap, type SystemService } from "./system.js";

/*
 * A first system map, drafted from what repositories already hold: services from their folders and manifests, contracts
 * from OpenAPI and protobuf files, client packages from the packages that ship a service's API, and who uses whom from
 * the dependencies that name those packages and from docker-compose links. It is only a suggestion: a person reviews it
 * on the System page before anything is saved, and nothing is enforced until a repository takes it through a pull
 * request. Every suggestion carries the evidence for it.
 */

/** What a draft read of one repository: every path, and the contents of the files wantForDraft asked for. */
export interface RepoSnapshot {
  repo: string;
  paths: string[];
  files: Record<string, string>;
}

export interface DraftEvidence {
  /** The repository the evidence was found in, so it is only shown to someone who can open it. */
  repo: string;
  text: string;
  confidence: "high" | "medium";
}

export interface SystemDraft {
  map: SystemMap;
  evidence: DraftEvidence[];
}

/** Folders whose children are services in a repository that holds several. */
const SERVICE_ROOTS = ["services", "apps", "microservices", "svc", "backends"];
/** Files at a service folder's top that say it is one. */
const SERVICE_MARKERS = ["package.json", "go.mod", "pyproject.toml", "Dockerfile", "requirements.txt", "pom.xml", "build.gradle"];
/** Folders that hold someone else's code, build output or test data, never a service's own API. */
const SKIP = new Set(["node_modules", "vendor", "third_party", "third-party", "dist", "build", "out", "target", "coverage", "test", "tests", "__tests__", "fixtures", "testdata", "examples", "example", "samples", ".git", ".github"]);
const MAX_DEPTH = 7;
const MAX_CLIENTS = 10;
/** The largest file a draft reads. */
export const MAX_DRAFT_FILE_BYTES = 256_000;

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dir = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const skipped = (p: string) => {
  const parts = p.split("/");
  return parts.length > MAX_DEPTH || parts.slice(0, -1).some((x) => SKIP.has(x) || (x.startsWith(".") && x !== "."));
};
const isOpenApiName = (p: string) => /(openapi|swagger)[^/]*\.(ya?ml|json)$/i.test(p);
const isCompose = (p: string) => /^(docker-)?compose(\.[\w-]+)?\.ya?ml$/i.test(base(p));

/** The files a draft reads. Everything else is only listed. */
export function wantForDraft(path: string): boolean {
  if (skipped(path)) return false;
  const b = base(path);
  return b === "package.json" || b === "pyproject.toml" || b === "go.mod" || /\.proto$/i.test(b) || isOpenApiName(path) || (isCompose(path) && !path.includes("/")) || isSqlPath(path);
}

/** A name that serviceNameOk accepts, from a folder or repository name. */
function serviceName(raw: string): string | null {
  const n = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 64);
  return serviceNameOk(n) ? n : null;
}

interface Found {
  repo: string;
  /** The folder of the service, or "" when the repository is one service. */
  folder: string;
  name: string;
}

/** The services of one repository: one per folder under a services root, when there are two or more, else the repository. */
function servicesOf(r: RepoSnapshot): Found[] {
  const folders = new Set<string>();
  for (const p of r.paths) {
    const parts = p.split("/");
    if (parts.length === 3 && SERVICE_ROOTS.includes(parts[0]) && SERVICE_MARKERS.includes(parts[2])) folders.add(`${parts[0]}/${parts[1]}`);
  }
  const named = [...folders].sort().map((f) => ({ repo: r.repo, folder: f, name: serviceName(base(f)) })).filter((s): s is Found => s.name !== null);
  if (named.length >= 2 && new Set(named.map((s) => s.name)).size === named.length) return named;
  const own = serviceName(base(r.repo));
  return own ? [{ repo: r.repo, folder: "", name: own }] : [];
}

const ownerOf = (services: Found[], path: string) => services.find((s) => s.folder === "" || path.startsWith(`${s.folder}/`));

/** What a contract file is, when it really is one: an OpenAPI document with paths, or a protobuf file with a service. */
function contractKind(path: string, text: string): ContractKind | null {
  if (/\.proto$/i.test(path)) return /\bservice\s+\w+\s*\{/.test(text) ? "protobuf" : null;
  try {
    const doc = /^\s*[{[]/.test(text) ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 50 });
    return doc && typeof doc === "object" && ("openapi" in doc || "swagger" in doc) && "paths" in doc ? "openapi" : null;
  } catch {
    return null;
  }
}

/** A package that ships an API: its name or folder says client, sdk, api, proto or contracts. */
const looksLikeClient = (name: string, folder: string) =>
  /(^|[-_/.@])(client|clients|sdk|api|apis|proto|protos|grpc|contract|contracts|stubs?)([-_/.]|$)/i.test(name) || /(^|\/)(client|clients|sdk|gen|generated|stubs)(\/|$)/i.test(folder);

function packageJson(text: string): { name?: string; deps: string[] } | null {
  try {
    const pkg = JSON.parse(text) as Record<string, unknown>;
    const deps = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((k) => (pkg[k] && typeof pkg[k] === "object" ? Object.keys(pkg[k] as object) : []));
    return { name: typeof pkg.name === "string" ? pkg.name : undefined, deps };
  } catch {
    return null;
  }
}

/** The project name and dependency names of a pyproject.toml, read with patterns: enough for names, not a TOML parser. */
function pyproject(text: string): { name?: string; deps: string[] } {
  const name = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(text)?.[1];
  const deps: string[] = [];
  const list = /^\s*dependencies\s*=\s*\[([\s\S]*?)\]/m.exec(text)?.[1] ?? "";
  for (const m of list.matchAll(/["']\s*([A-Za-z0-9][A-Za-z0-9._-]*)/g)) deps.push(m[1]);
  const poetry = /^\[tool\.poetry\.dependencies\]([\s\S]*?)(^\[|$(?![\s\S]))/m.exec(text)?.[1] ?? "";
  for (const m of poetry.matchAll(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=/gm)) if (m[1].toLowerCase() !== "python") deps.push(m[1]);
  return { name, deps };
}
const pyName = (n: string) => n.toLowerCase().replace(/[-_.]+/g, "_");

/** The modules a go.mod requires, and its own path. */
function goMod(text: string): { name?: string; deps: string[] } {
  const name = /^\s*module\s+(\S+)/m.exec(text)?.[1];
  const deps: string[] = [];
  for (const block of text.matchAll(/^\s*require\s*\(([\s\S]*?)\)/gm)) for (const m of block[1].matchAll(/^\s*(\S+)\s+v/gm)) deps.push(m[1]);
  for (const m of text.matchAll(/^\s*require\s+(\S+)\s+v/gm)) deps.push(m[1]);
  return { name, deps };
}

/** Whether a dependency names a client package: the same npm or PyPI name, or a Go module the client path is in. */
function depMatches(dep: string, client: string): boolean {
  if (dep === client) return true;
  if (pyName(dep) === pyName(client) && !dep.includes("/") && !client.includes("/")) return true;
  return client.includes(".") && client.includes("/") && client.startsWith(`${dep}/`);
}

interface RawUse {
  from: string;
  to: string;
  repo: string;
  text: string;
  confidence: DraftEvidence["confidence"];
}

/**
 * A draft of the system map from repositories, added to the map there is. What the map has already stays as it is: the
 * draft only adds services, contracts, client packages and users, within the map's limits.
 */
export function draftSystemMap(repos: RepoSnapshot[], existing: SystemMap | null): SystemDraft {
  const evidence: DraftEvidence[] = [];
  const say = (repo: string, text: string, confidence: DraftEvidence["confidence"] = "high") => evidence.push({ repo, text, confidence });

  // Services, each named once across all repositories.
  const found: Found[] = [];
  for (const r of repos) {
    const own = servicesOf(r);
    if (!own.length) say(r.repo, "No service could be named from this repository.", "medium");
    for (const s of own) found.push(s);
  }

  // Contracts and client packages of each found service.
  const contracts: Array<{ svc: Found; path: string; kind: ContractKind }> = [];
  const clients: Array<{ svc: Found; pkg: string; where: string }> = [];
  const manifests: Array<{ svc: Found; path: string; deps: string[] }> = [];
  const creates: Array<{ svc: Found; table: string; path: string }> = [];
  for (const r of repos) {
    const own = found.filter((s) => s.repo === r.repo);
    for (const [path, text] of Object.entries(r.files)) {
      const svc = ownerOf(own, path);
      if (!svc || text.length > MAX_DRAFT_FILE_BYTES) continue;
      const b = base(path);
      if (isSqlPath(path)) {
        // The service whose migrations create a table owns it.
        for (const w of findTableWrites(path, text)) if (w.op === "CREATE") creates.push({ svc, table: w.table, path });
        continue;
      }
      if ((/\.proto$/i.test(b) || isOpenApiName(path)) && contractPathOk(path)) {
        const kind = contractKind(path, text);
        if (kind) contracts.push({ svc, path, kind });
        if (kind === "protobuf") {
          const go = /option\s+go_package\s*=\s*"([^";]+)/.exec(text)?.[1];
          if (go && clientPackageOk(go)) clients.push({ svc, pkg: go, where: path });
        }
        continue;
      }
      const folder = dir(path);
      const atTop = folder === svc.folder;
      const read = b === "package.json" ? packageJson(text) : b === "pyproject.toml" ? pyproject(text) : b === "go.mod" ? goMod(text) : null;
      if (!read) continue;
      manifests.push({ svc, path, deps: read.deps });
      if (read.name && !atTop && b !== "go.mod" && looksLikeClient(read.name, folder) && clientPackageOk(read.name)) clients.push({ svc, pkg: read.name, where: path });
    }
  }

  // Who uses whom: a dependency on another service's client, or a docker-compose link between two services.
  const uses: RawUse[] = [];
  const clientOwner = (dep: string) => clients.find((c) => depMatches(dep, c.pkg));
  for (const m of manifests) {
    for (const d of m.deps) {
      const c = clientOwner(d);
      if (c && c.svc.name !== m.svc.name) uses.push({ from: m.svc.name, to: c.svc.name, repo: m.svc.repo, text: `${m.svc.name} depends on ${d}, a client of ${c.svc.name} (${m.path})`, confidence: "high" });
    }
  }
  const byName = new Map(found.map((s) => [s.name, s]));
  for (const r of repos) {
    for (const [path, text] of Object.entries(r.files)) {
      if (!isCompose(path) || text.length > MAX_DRAFT_FILE_BYTES) continue;
      let doc: unknown;
      try {
        doc = parseYaml(text, { maxAliasCount: 50 });
      } catch {
        continue;
      }
      const svcs = doc && typeof doc === "object" ? (doc as { services?: unknown }).services : null;
      if (!svcs || typeof svcs !== "object") continue;
      for (const [name, def] of Object.entries(svcs as Record<string, unknown>)) {
        const raw = def && typeof def === "object" ? (def as { depends_on?: unknown; links?: unknown }) : {};
        const deps = [raw.depends_on, raw.links].flatMap((v) => (Array.isArray(v) ? v.map(String) : v && typeof v === "object" ? Object.keys(v) : []));
        const from = serviceName(name);
        for (const dep of deps) {
          const to = serviceName(dep.split(":")[0]);
          if (from && to && from !== to && byName.has(from) && byName.has(to)) uses.push({ from, to, repo: r.repo, text: `${from} depends on ${to} in ${path}`, confidence: "medium" });
        }
      }
    }
  }

  const map = merge(existing, found, contracts, clients, uses, creates, say);
  if (map) return { map, evidence };
  return { map: existing ?? { services: [], contracts: [] }, evidence: [{ repo: "", text: "The draft could not be made into a valid map, so nothing was added.", confidence: "medium" }] };
}

function merge(
  existing: SystemMap | null,
  found: Found[],
  contracts: Array<{ svc: Found; path: string; kind: ContractKind }>,
  clients: Array<{ svc: Found; pkg: string; where: string }>,
  uses: RawUse[],
  creates: Array<{ svc: Found; table: string; path: string }>,
  note: (repo: string, text: string, confidence?: DraftEvidence["confidence"]) => void,
): SystemMap | null {
  const map: SystemMap = JSON.parse(JSON.stringify(existing ?? { services: [], contracts: [] }));
  const lower = (s: string) => s.toLowerCase();
  const samePlace = (s: SystemService, f: Found) => lower(s.repo) === lower(f.repo) && (f.folder ? (s.paths ?? []).includes(`${f.folder}/**`) : !s.paths?.length);

  // A found service is the map's when the map has one in the same place; otherwise it is added, under a free name.
  const nameOf = new Map<string, string>();
  for (const f of found) {
    const known = map.services.find((s) => samePlace(s, f));
    if (known) {
      nameOf.set(f.name, known.name);
      continue;
    }
    if (map.services.length >= MAX_SERVICES) {
      note(f.repo, `Left out the service ${f.name}: the map holds at most ${MAX_SERVICES} services.`, "medium");
      continue;
    }
    let name = f.name;
    for (let i = 2; map.services.some((s) => s.name === name); i++) name = `${f.name.slice(0, 60)}-${i}`;
    map.services.push(f.folder ? { name, repo: f.repo, paths: [`${f.folder}/**`] } : { name, repo: f.repo });
    nameOf.set(f.name, name);
    note(f.repo, f.folder ? `Adds the service ${name}, from the folder ${f.folder}` : `Adds the service ${name}, from the repository`);
  }
  const svc = (n: string) => map.services.find((s) => s.name === nameOf.get(n));

  const perRepo = (repo: string) => map.contracts.filter((c) => lower(map.services.find((s) => s.name === c.service)?.repo ?? "") === lower(repo)).length;
  for (const c of contracts) {
    const s = svc(c.svc.name);
    if (!s || map.contracts.some((x) => x.service === s.name && x.path === c.path)) continue;
    if (map.contracts.length >= MAX_MAP_CONTRACTS || perRepo(s.repo) >= MAX_CONTRACTS) {
      note(c.svc.repo, `Left out the contract ${c.path}: the map or the repository is full.`, "medium");
      continue;
    }
    map.contracts.push({ path: c.path, service: s.name, kind: c.kind, consumers: [] });
    note(c.svc.repo, `Adds the contract ${c.path} of ${s.name} (${c.kind === "protobuf" ? "protobuf, with a service" : "OpenAPI, with paths"})`);
  }

  const taken = new Map(map.services.flatMap((s) => (s.clients ?? []).map((p) => [p, s.name] as const)));
  for (const c of clients) {
    const s = svc(c.svc.name);
    if (!s || taken.has(c.pkg) || (s.clients ?? []).length >= MAX_CLIENTS) continue;
    s.clients = [...(s.clients ?? []), c.pkg];
    taken.set(c.pkg, s.name);
    note(c.svc.repo, `Adds ${c.pkg} as a client package of ${s.name} (${c.where})`, c.where.endsWith(".proto") ? "high" : "medium");
  }

  const seen = new Set<string>();
  for (const u of uses) {
    const from = svc(u.from);
    const to = svc(u.to);
    if (!from || !to || from.name === to.name) continue;
    const key = `${from.name}\u0000${to.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const theirs = map.contracts.filter((c) => c.service === to.name);
    if (!theirs.length) {
      note(u.repo, `${u.text}, but ${to.name} has no contract in the map yet, so this use is not recorded. Add the file of its API to record it.`, "medium");
      continue;
    }
    // What was found is a direct call. Between two domains the communication rule keeps from calling directly, it is not
    // recorded as a use but reported, since the check will fail it.
    const allowed = limitOf(map)(from.name, to.name);
    if (allowed && !theirs.some((c) => allowed.has(channelOf(c)))) {
      note(u.repo, `${u.text}, but ${from.name} may reach ${to.name} ${onlyInWords(allowed)} by the communication rule between their domains, so this call is not recorded and will fail the check.`, "medium");
      continue;
    }
    let added = false;
    for (const c of theirs) {
      if (c.consumers.some((x) => x.service === from.name) || c.consumers.length >= MAX_CONSUMERS) continue;
      if (allowed && !allowed.has(channelOf(c))) continue;
      c.consumers.push({ service: from.name, channel: channelOf(c) });
      added = true;
    }
    if (added) note(u.repo, `${from.name} uses ${to.name}: ${u.text}`, u.confidence);
    // A direct call between two limited domains needs a use over HTTP or gRPC; one over events alone will fail the check.
    else if (allowed && !directUsesOf(map).get(from.name)?.has(to.name)) {
      note(u.repo, `${u.text}, but the map lists ${from.name} as using ${to.name} only over events, and between their domains a direct call needs a use over HTTP or gRPC, so the check will fail it.`, "medium");
    }
  }

  // Tables, each owned by the one service whose SQL files create it. A table the map has keeps its owner.
  const creators = new Map<string, { name: string; owners: Map<string, { repo: string; path: string }> }>();
  for (const c of creates) {
    const s = svc(c.svc.name);
    if (!s || !tableNameOk(c.table)) continue;
    const entry = creators.get(c.table) ?? creators.set(c.table, { name: c.table, owners: new Map() }).get(c.table)!;
    if (!entry.owners.has(s.name)) entry.owners.set(s.name, { repo: c.svc.repo, path: c.path });
  }
  const data = map.data ?? [];
  for (const { name, owners } of creators.values()) {
    if (data.some((d) => d.kind === "table" && sameTable(d.name, name))) continue;
    const [first] = [...owners.values()];
    if (owners.size > 1) {
      note(first.repo, `The table ${name} is created by ${[...owners.keys()].join(" and ")}, so its owner is left for you to pick.`, "medium");
      continue;
    }
    if (data.length >= MAX_DATA) {
      note(first.repo, `Left out the table ${name}: the map holds at most ${MAX_DATA} tables, topics and buckets.`, "medium");
      continue;
    }
    const owner = [...owners.keys()][0];
    data.push({ name, kind: "table", owner });
    note(first.repo, `Says ${owner} owns the table ${name}: ${first.path} creates it`, "medium");
  }
  if (data.length) map.data = data;

  // A draft is only ever offered when it is a valid map; otherwise the map stays as it was.
  return systemMapErrors(map).length ? null : map;
}

const channelOf = (c: SystemContract) => (c.kind === "protobuf" || /\.proto$/i.test(c.path) ? "grpc" : "http");
