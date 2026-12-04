import { parseAllDocuments } from "yaml";
import { codeOwners, TEST_FILE } from "./data.js";
import type { ProjectGraph, Rule, ServiceRef } from "./types.js";

/*
 * Calls between services that do not go through an import: a URL or address whose host is a service
 * (http://billing:8080, billing-service:50051, billing.payments.svc.cluster.local), an environment variable that holds
 * one (BILLING_URL, BILLING_GRPC_ADDR), and the links of docker-compose files and Kubernetes workloads. Every candidate
 * is kept; the rules judge only names that are services of the map, so the rest costs nothing. Only hosts that cannot
 * be public are read as services: a host without a dot, or one under .svc, .cluster.local, .internal, .local, .consul
 * or .lan. A name worked out at run time is not seen.
 */

const MAX_PER_FILE = 300;
const COMMENT_LINE = /^\s*(?:\/\/|--|#|\*|\/\*)/;

/** Folders whose YAML files are deployment manifests. */
const MANIFEST_DIRS = new Set(["k8s", "kubernetes", "kube", "manifests", "deploy", "deployment", "deployments", "helm", "charts", "kustomize", "overlays"]);
const COMPOSE = /^(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml$/i;

/** A docker-compose file, or a YAML file in a folder of deployment manifests. */
export function isManifestPath(p: string): boolean {
  const parts = p.split("/");
  if (parts.some((s) => s === "node_modules" || s === ".git")) return false;
  const name = parts[parts.length - 1];
  if (COMPOSE.test(name)) return true;
  return /\.ya?ml$/i.test(name) && parts.slice(0, -1).some((d) => MANIFEST_DIRS.has(d.toLowerCase()));
}

const URL_HOST = /\b(?:https?|grpcs?|wss?|h2c|dns):\/\/\/?([A-Za-z0-9][A-Za-z0-9.-]{0,252})/g;
const ADDRESS = /["'`=\s]([a-z][a-z0-9-]{0,62}(?:\.[a-z0-9-]{1,63}){0,6}):(\d{2,5})(?=["'`/\s]|$)/g;
const ENV_READ = [
  /\bprocess\.env\.([A-Z][A-Z0-9_]{1,100})\b/g,
  /\bprocess\.env\[\s*["'`]([A-Z][A-Z0-9_]{1,100})["'`]\s*\]/g,
  /\bimport\.meta\.env\.([A-Z][A-Z0-9_]{1,100})\b/g,
  /\bos\.environ(?:\.get)?\s*[[(]\s*["']([A-Z][A-Z0-9_]{1,100})["']/g,
  /\b(?:os\.getenv|getenv|os\.Getenv|os\.LookupEnv|env\.get|Deno\.env\.get|Bun\.env\.get)\s*\(\s*["'`]([A-Z][A-Z0-9_]{1,100})["'`]/g,
];
/** The end of an environment variable that holds where a service is. */
const ENV_SUFFIX = /_(?:BASE_?URL|API_URL|SERVICE_URL|SVC_URL|GRPC_(?:ADDR|ADDRESS|URL|HOST|TARGET)|URL|URI|HOST|HOSTNAME|ADDR|ADDRESS|ENDPOINT|TARGET|ORIGIN|SERVER)$/;
const ENV_PREFIX = /^(?:NEXT_PUBLIC|NUXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|PUBLIC)_/;
const ROLE = /-(?:service|svc|api|grpc|http|server|backend)$/;

/** Whether a host can only be reached inside a network, so its first label names a service. */
function internalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (h === "localhost" || /^\d+(?:\.\d+){3}$/.test(h)) return false;
  return !h.includes(".") || /\.(?:svc|cluster\.local|internal|local|consul|lan)(?:\.|$)/.test(h);
}

/** The names a reference may be of: as written, and without a role such as -service or -api. Lower case, "-" between words. */
export function refNames(ref: Pick<ServiceRef, "kind" | "name">): string[] {
  let found: string[];
  if (ref.kind === "env") {
    if (!ENV_SUFFIX.test(ref.name)) return [];
    // BILLING_API_URL is the billing-api service, or the billing service's API: both are tried.
    const base = ref.name.replace(ENV_PREFIX, "");
    found = [base.replace(/_(?:URL|URI|HOST|HOSTNAME|ADDR|ADDRESS|ENDPOINT|TARGET|ORIGIN|SERVER)$/, ""), base.replace(ENV_SUFFIX, "")];
  } else found = [ref.kind === "depends" ? ref.name : ref.name.split(".")[0]];
  const out: string[] = [];
  for (const f of found) {
    const n = f.toLowerCase().replace(/[._]/g, "-");
    for (const x of [n, n.replace(ROLE, "")]) if (x && !out.includes(x)) out.push(x);
  }
  return out;
}

/** A service name as references are compared with it. */
export const serviceKey = (name: string) => name.toLowerCase().replace(/[._]/g, "-");

const lineAt = (text: string, index: number) => {
  let n = 1;
  for (let i = text.indexOf("\n"); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) n++;
  return n;
};

/** The URLs, addresses and environment variables of a text that may name a service. */
function scan(file: string, text: string, out: ServiceRef[], from?: string, base = 0, at?: number): void {
  const add = (index: number, kind: ServiceRef["kind"], name: string) => {
    if (out.length >= MAX_PER_FILE) return;
    const start = text.lastIndexOf("\n", index - 1) + 1;
    if (COMMENT_LINE.test(text.slice(start, index))) return;
    out.push({ file, line: at ?? lineAt(text, index) + base, kind, name, ...(from ? { from } : {}) });
  };
  for (const m of text.matchAll(URL_HOST)) if (internalHost(m[1])) add(m.index!, "url", m[1].toLowerCase());
  for (const m of text.matchAll(ADDRESS)) if (internalHost(m[1])) add(m.index! + 1, "address", m[1]);
  for (const re of ENV_READ) for (const m of text.matchAll(re)) if (ENV_SUFFIX.test(m[1])) add(m.index!, "env", m[1]);
}

/** The references to services in a source file. */
export function findServiceRefs(file: string, text: string): ServiceRef[] {
  if (!/:\/\/|:\d{2}|env/.test(text)) return [];
  const out: ServiceRef[] = [];
  scan(file, text, out);
  return out;
}

const WORKLOADS = new Set(["Deployment", "StatefulSet", "DaemonSet", "Job", "CronJob", "Pod", "ReplicaSet"]);

/** Every string in a YAML value, with the key it is under, depth first. */
function* strings(v: unknown, key = ""): Generator<[string, string]> {
  if (typeof v === "string") yield [key, v];
  else if (Array.isArray(v)) for (const x of v) yield* strings(x, key);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) yield* strings(x, k);
}

/**
 * The references to services in a manifest. In a docker-compose file, each service's depends_on, links and environment
 * are its own; in a Kubernetes workload, its environment and arguments are those of the workload named in its metadata.
 * A file that cannot be read as YAML, such as a Helm template, is read as text.
 */
export function findManifestRefs(file: string, text: string): ServiceRef[] {
  const out: ServiceRef[] = [];
  const lineOf = (s: string) => {
    const i = text.indexOf(s);
    return i < 0 ? 1 : lineAt(text, i);
  };
  const values = (from: string | undefined, root: unknown) => {
    for (const [key, s] of strings(root)) {
      if (out.length >= MAX_PER_FILE) return;
      // An environment entry: its name, then where it points.
      if (/^[A-Z][A-Z0-9_]{1,100}$/.test(key) && ENV_SUFFIX.test(key)) out.push({ file, line: lineOf(key), kind: "env", name: key, ...(from ? { from } : {}) });
      const eq = /^([A-Z][A-Z0-9_]{1,100})=/.exec(s);
      if (eq && ENV_SUFFIX.test(eq[1])) out.push({ file, line: lineOf(s), kind: "env", name: eq[1], ...(from ? { from } : {}) });
      scan(file, ` ${s} `, out, from, 0, lineOf(s));
    }
  };
  let docs: unknown[];
  try {
    const parsed = parseAllDocuments(text);
    if ((Array.isArray(parsed) ? parsed : [parsed]).some((d) => d.errors.length)) throw new Error("not YAML");
    docs = (Array.isArray(parsed) ? parsed : [parsed]).map((d) => d.toJS({ maxAliasCount: 50 }) as unknown);
  } catch {
    scan(file, text, out);
    for (const m of text.matchAll(/\bname:\s*["']?([A-Z][A-Z0-9_]{1,100})["']?\s*$/gm)) if (ENV_SUFFIX.test(m[1])) out.push({ file, line: lineAt(text, m.index!), kind: "env", name: m[1] });
    return out;
  }
  const compose = COMPOSE.test(file.slice(file.lastIndexOf("/") + 1));
  for (const doc of docs) {
    if (!doc || typeof doc !== "object") continue;
    const d = doc as Record<string, unknown>;
    if (compose && d.services && typeof d.services === "object") {
      for (const [name, def] of Object.entries(d.services as Record<string, unknown>)) {
        if (!def || typeof def !== "object") continue;
        const s = def as Record<string, unknown>;
        const deps = [s.depends_on, s.links].flatMap((v) => (Array.isArray(v) ? v.map(String) : v && typeof v === "object" ? Object.keys(v) : []));
        for (const dep of deps) out.push({ file, line: lineOf(dep), kind: "depends", name: dep.split(":")[0], from: name });
        values(name, [s.environment, s.command, s.entrypoint, s.healthcheck]);
      }
      continue;
    }
    const kind = typeof d.kind === "string" ? d.kind : "";
    const meta = d.metadata as { name?: unknown } | undefined;
    const from = WORKLOADS.has(kind) && typeof meta?.name === "string" ? meta.name : undefined;
    // A workload's env entries are { name, value }: the name says what the value is.
    const spec = d.spec ?? d.data ?? d;
    for (const [key, s] of strings(spec)) if (key === "name" && ENV_SUFFIX.test(s) && /^[A-Z][A-Z0-9_]{1,100}$/.test(s)) out.push({ file, line: lineOf(s), kind: "env", name: s, ...(from ? { from } : {}) });
    values(from, spec);
  }
  return out;
}

/** The references of every source file and manifest, and the manifests of the tree that were not read. */
export function serviceRefsOf(input: Record<string, string>, sources: string[], paths: Iterable<string> | null): { refs?: ServiceRef[]; unreadManifests?: string[] } {
  const refs: ServiceRef[] = [];
  for (const file of sources) refs.push(...findServiceRefs(file, input[file]));
  for (const file of Object.keys(input).filter(isManifestPath).sort()) refs.push(...findManifestRefs(file, input[file]));
  const unread: string[] = [];
  if (paths) for (const p of paths) if (isManifestPath(p) && !Object.hasOwn(input, p) && unread.length < 200) unread.push(p);
  return { ...(refs.length ? { refs } : {}), ...(unread.length ? { unreadManifests: unread.sort() } : {}) };
}

export type CallsRule = Extract<Rule, { type: "service_calls" }>;

/** A reference in words: the host, the variable or the link. */
function said(ref: ServiceRef): string {
  if (ref.kind === "env") return `the variable ${ref.name}`;
  if (ref.kind === "depends") return `a link to ${ref.name}`;
  return `the address ${ref.name}`;
}

/**
 * What breaks a service_calls rule: a reference to a service of `known` from the code of a service that does not use it.
 * Whose code a reference is follows codeOwners, except that a manifest entry of a docker-compose service or Kubernetes
 * workload named as one of the repository's services is that service's. A reference in code no service reaches, in a
 * repository of several services, fails only when none of them uses the service. A manifest that could not be read
 * fails, since what it links is not known.
 */
export function callFindings(rule: CallsRule, graph: ProjectGraph, ignored: (f: string) => boolean, listed: string[] = []): Array<{ key: string; file: string; line?: number; message: string; fix: string }> {
  // Services the map lists as used that a rule still forbids calling are used only through events (the communication rule).
  const events = new Set(rule.system ? listed : []);
  const out: Array<{ key: string; file: string; line?: number; message: string; fix: string }> = [];
  const known = new Map(rule.known.map((n) => [serviceKey(n), n]));
  const own = new Map(rule.services.map((s) => [serviceKey(s.name), s.name]));
  const uses = new Set(rule.uses.map((u) => `${u.from}\0${u.to}`));
  const owners = codeOwners(rule.services, graph, ignored);
  const names = rule.services.map((s) => s.name);
  const sys = !!rule.system;
  const seen = new Set<string>();
  for (const ref of graph.refs ?? []) {
    if (ignored(ref.file) || TEST_FILE.test(ref.file)) continue;
    const to = refNames(ref).map((n) => known.get(n)).find((n) => n !== undefined);
    if (!to) continue;
    const workload = ref.from !== undefined ? own.get(serviceKey(ref.from)) : undefined;
    const { own: mine, writers, exact } = workload ? { own: workload, writers: [workload], exact: true } : owners(ref.file);
    let callers: string[];
    if (exact) callers = writers.filter((w) => w !== to && !uses.has(`${w}\0${to}`));
    else callers = names.some((n) => n === to || uses.has(`${n}\0${to}`)) ? [] : names;
    if (!callers.length) continue;
    const key = workload ? `${ref.file}#${workload}->${to}` : `${ref.file}->${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const who = callers.join(", ");
    const where = sys ? " in the system map" : "";
    if (events.has(to)) {
      out.push({
        key,
        file: ref.file,
        line: ref.line,
        message: `${ref.file}${workload ? ` (${workload})` : ""} calls the ${to} service directly through ${said(ref)}, which ${who} may reach only through events: the system map's communication rule allows no direct calls between their domains.`,
        fix: `Publish or subscribe to ${to}'s events instead, or ask an Owner or Team Leader to allow direct calls between the two domains on the organization's System page.`,
      });
      continue;
    }
    out.push({
      key,
      file: ref.file,
      line: ref.line,
      message: `${ref.file}${workload ? ` (${workload})` : mine || !exact ? "" : `, imported by the code of ${who},`} calls the ${to} service through ${said(ref)}, which ${who} ${callers.length === 1 ? "does" : "do"} not use${where}.`,
      fix: sys
        ? `Call a service ${who} already uses, or ask an Owner or Team Leader to list ${who} as a user of ${to}'s API on the organization's System page.`
        : `Call a service ${who} already uses, or allow ${who} to use ${to} in rule ${rule.id}.`,
    });
  }
  for (const file of graph.unreadManifests ?? []) {
    if (ignored(file)) continue;
    out.push({ key: `unread:${file}`, file, message: `${file} could not be read, so which services it links is not known.`, fix: `Make ${file} smaller, or split it, so that it can be read.` });
  }
  return out;
}
