/**
 * Agent facing tool logic. Pure functions over an in memory context, so the same code
 * backs the local stdio MCP server (CLI) and the remote MCP server (Cloudflare Workers).
 */
import { assignModules, checkArchitecture, graphNodes, moduleConnections, moduleDependencies, needsConnections, uncheckedPaths, unparsedFiles } from "./check.js";
import { locateCycle } from "./cycles.js";
import { namingProblem, styleName } from "./conventions.js";
import { compileGlobs, matchesGlob } from "./glob.js";
import { buildGraphFromFiles, isSourcePath, type FileMap } from "./graph.js";
import { resolvePython } from "./python.js";
import { goContext, goModuleOf, isGoModPath, resolveGo, type GoContext } from "./go.js";
import { EVERY_MODULE, exceptionErrors, validateArchitecture } from "./schema.js";
import { sameTable } from "./data.js";
import { refNames, serviceKey } from "./calls.js";
import type { Architecture, Exception, Rule, SystemData, Violation } from "./types.js";
import { isJvmPath, jvmIndex, resolveJvmImport, scanJvm, type JvmIndex } from "./jvm.js";
import { csIndex, isCsPath, resolveCsUsing, scanCs, type CsIndex } from "./csharp.js";
import { isLangConfigPath, isLangPath, Languages, langTarget } from "./langs.js";
import { scanFile } from "./imports.js";
import { isPhpPath, phpIndex, resolvePhpName, scanPhp, type PhpIndex } from "./php.js";
import { isCargoPath, isRustPath, resolveRustPath, rustIndex, scanRust, type RustIndex } from "./rust.js";

export interface ToolContext {
  arch: Architecture;
  files: FileMap;
  baseline: string[];
}

export function getArchitectureSummary(ctx: ToolContext) {
  return {
    layers: ctx.arch.layers,
    note: "Layers are listed top to bottom. A module may import itself or any module listed after it.",
    modules: Object.fromEntries(
      Object.entries(ctx.arch.modules).map(([name, def]) => [name, { paths: def.paths, description: def.description }]),
    ),
    rules: ctx.arch.rules.map((r) => ({
      id: r.id,
      severity: r.severity,
      description: r.description,
      rationale: r.rationale,
    })),
    exceptions: ctx.arch.exceptions.map((e) => ({ rule: e.rule, file: e.file, expires: e.expires })),
    ignore: ctx.arch.ignore ?? [],
    aliases: ctx.arch.aliases ?? {},
  };
}

/** The naming and placement rules a path falls under, and whether it keeps them. */
function conventionsFor(arch: Architecture, filePath: string, mod: string | null) {
  const naming = arch.rules.flatMap((r) =>
    r.type === "naming" && (r.module === EVERY_MODULE || r.module === mod) && matchesGlob(filePath, r.files)
      ? [{ rule: r.id, severity: r.severity, style: styleName(r.style), ...(r.ignoreSuffixes?.length ? { ignoredEndings: r.ignoreSuffixes } : {}), ok: !namingProblem(filePath, r) }]
      : [],
  );
  const placement = arch.rules.flatMap((r) =>
    r.type === "placement" && matchesGlob(filePath, r.files) ? [{ rule: r.id, severity: r.severity, allowedModules: r.modules, ok: mod !== null && r.modules.includes(mod) }] : [],
  );
  return { naming, placement };
}

type CallsRule = Extract<Rule, { type: "deny_external" }>;
type ServicesRule = Extract<Rule, { type: "service_dependency" }>;

/** This repository's part of the system map, as the tools read it: its services, where each one's code is, and its rules. */
function systemOf(arch: Architecture) {
  const sys = arch.meta?.system;
  if (!sys) return null;
  const calls = arch.rules.find((r): r is CallsRule => r.type === "deny_external" && !!r.system);
  const split = arch.rules.find((r): r is ServicesRule => r.type === "service_dependency" && !!r.system);
  const urls = arch.rules.find((r): r is Extract<Rule, { type: "service_calls" }> => r.type === "service_calls" && !!r.system);
  const matchers = (split?.services ?? []).map((x) => ({ name: x.name, paths: x.paths, match: compileGlobs(x.paths) }));
  const serviceOf = (path: string | undefined) => (path ? matchers.find((m) => m.match(path))?.name : undefined) ?? (sys.services.length === 1 ? sys.services[0] : null);
  // What the calls rule forbids, by service: the client packages of each service none of this repository's services uses.
  const forbidden = new Map<string, string[]>();
  for (const [pkg, svc] of Object.entries(calls?.system?.services ?? {})) forbidden.set(svc, [...(forbidden.get(svc) ?? []), pkg]);
  // A service the map lists as used whose client or address is forbidden all the same is used only through events: the
  // communication rule allows no direct calls between their domains.
  // Only a repository that is one service says exactly whom it uses, so only there is this known.
  const eventsOnly = (service: string, from?: string | null) =>
    sys.services.length === 1 &&
    (sys.uses ?? []).some((u) => u.service === service) && (forbidden.has(service) || (!!urls && !urls.uses.some((u) => u.to === service && (!from || u.from === from))));
  return { sys, calls, split, urls, matchers, serviceOf, forbidden, eventsOnly, uses: sys.uses ?? [] };
}

const NOT_IN_MAP =
  "This repository has not taken a part of its organization's system map, so Voxium knows of no services here. Its owners can add it on the organization's System page in Voxium.";

/**
 * Which service a path is in, what it may call and how, what it must not call, and the contracts it offers others. For an
 * agent before it calls another service or changes an API.
 */
export function getSystemContext(ctx: ToolContext, filePath?: string, dataName?: string) {
  const s = systemOf(ctx.arch);
  if (!s) return { inSystemMap: false, note: NOT_IN_MAP };
  const service = s.serviceOf(filePath);
  const data = dataContext(s.sys.data ?? [], s.sys.services, service, dataName);
  // Services sharing this repository that the path's service may import, by SYS-SERVICES.
  const internal = s.split && service ? s.split.allowed.filter((a) => a.from === service).map((a) => a.to) : [];
  return {
    inSystemMap: true,
    organization: s.sys.org,
    mapVersion: s.sys.version,
    services: s.sys.services.map((name) => ({ name, ...(s.matchers.find((m) => m.name === name) ? { paths: s.matchers.find((m) => m.name === name)!.paths } : {}) })),
    ...(filePath !== undefined ? { path: filePath, service } : {}),
    mayCall: [
      ...s.uses.map((u) => ({
        service: u.service,
        ...(u.clients?.length ? { importClient: u.clients } : {}),
        over: u.channels ?? [],
        ...(s.eventsOnly(u.service, service) ? { onlyThroughEvents: true, note: `Publish or subscribe to ${u.service}'s events. The communication rule between domains allows no direct call: no client import, URL or address.` } : {}),
      })),
      ...internal.map((t) => ({ service: t, sameRepository: true, note: `${t} shares this repository; ${service} may import its code.` })),
    ],
    mustNotCall: [...s.forbidden].map(([svc, clients]) => ({ service: svc, clientPackages: clients })),
    offers: (ctx.arch.contracts ?? []).map((c) => ({ contract: c.path, usedBy: (c.consumers ?? []).map((u) => (typeof u === "string" ? u : u.service)) })),
    ...data,
    note:
      "Call another service only through the client packages listed under mayCall. A service not listed there is not one this repository uses in the system map: ask an Owner or Team Leader to add it on the System page instead of importing its code. Add to an offered contract freely; removing or renaming what it defines breaks the services that use it and needs approval. Write only to tables this code's service owns: to change another service's data, call its API or publish an event.",
  };
}

const MAX_DATA_SHOWN = 50;

/**
 * The tables, topics and buckets of the map: the one asked about with its owner and whether the path's service may write
 * it and read it, or those this repository's services own and how many others own.
 */
function dataContext(items: SystemData[], own: string[], service: string | null | undefined, name?: string) {
  if (name !== undefined) {
    const asked = name.trim().toLowerCase();
    const found = items.filter((d) => (d.kind === "table" ? sameTable(d.name, asked) : d.name.toLowerCase() === asked));
    if (!found.length) {
      return { data: { name, owner: null, note: `${name} is no table, topic or bucket of the system map, so no service owns it there. Ask an Owner or Team Leader before making it shared data of several services.` } };
    }
    return {
      data: found.map((d) => {
        const writer = service ?? (own.length === 1 ? own[0] : null);
        const mayWrite = writer ? d.owner === writer : null;
        // Without readers, reads are not limited; with them, only the owner and the readers may read.
        const mayRead = d.readers === undefined ? true : writer ? d.owner === writer || d.readers.includes(writer) : null;
        const reads =
          d.readers === undefined
            ? ""
            : mayRead === true
              ? ` ${writer} may read it.`
              : mayRead === false
                ? ` Only ${[d.owner, ...d.readers].join(", ")} may read it, so get this data from ${d.owner}'s API or events instead of reading it from ${writer}.`
                : ` Only ${[d.owner, ...d.readers].join(", ")} may read it.`;
        return {
          name: d.name,
          kind: d.kind,
          owner: d.owner,
          ...(d.readers ? { readers: d.readers } : {}),
          mayWrite,
          mayRead,
          note:
            (mayWrite === true
              ? `${d.owner} owns ${d.name}, and this code is ${d.owner}'s.`
              : mayWrite === false
                ? `${d.owner} owns ${d.name}. Change it through ${d.owner}'s API or an event, not by writing it from ${writer}.`
                : `${d.owner} owns ${d.name}. Pass the path of the file to learn whether its code may write it.`) + reads,
        };
      }),
    };
  }
  const mine = items.filter((d) => own.includes(d.owner));
  return {
    ownsData: mine.slice(0, MAX_DATA_SHOWN).map((d) => ({ name: d.name, kind: d.kind, owner: d.owner })),
    ...(mine.length > MAX_DATA_SHOWN ? { ownsMore: mine.length - MAX_DATA_SHOWN } : {}),
    ...(items.length > mine.length ? { dataOwnedElsewhere: items.length - mine.length, dataNote: "Ask again with data set to a table, topic or bucket name to learn which service owns it." } : {}),
  };
}

/**
 * Whether code at a path may call another service, given by name or by one of its client packages. When it may, which
 * package to import; when it may not, why, and the services it can call instead.
 */
export function checkServiceCall(ctx: ToolContext, fromPath: string, target: string) {
  const s = systemOf(ctx.arch);
  if (!s) return { allowed: null, note: NOT_IN_MAP };
  const from = s.serviceOf(fromPath);
  const alternatives = s.uses.map((u) => ({ service: u.service, ...(u.clients?.length ? { importClient: u.clients } : {}) }));
  // A package is a client of a used service, of a forbidden one, or of none Voxium knows.
  const usedBy = (pkg: string) => s.uses.find((u) => (u.clients ?? []).some((c) => c === pkg || pkg.startsWith(`${c}/`)));
  const forbiddenBy = (pkg: string) => [...s.forbidden].find(([, clients]) => clients.some((c) => c === pkg || pkg.startsWith(`${c}/`)))?.[0];
  // A name this repository's part of the map knows: one of its services, one it uses, or one it must not call.
  const isKnown = (n: string) => s.sys.services.includes(n) || s.uses.some((u) => u.service === n) || s.forbidden.has(n) || !!s.urls?.known.includes(n);
  // A URL, an address or an environment variable stands for the service it names, as SYS-URLS reads them.
  const asRef = /^[a-z][a-z0-9+.-]*:\/\//i.test(target)
    ? { kind: "url" as const, name: target.replace(/^[a-z][a-z0-9+.-]*:\/\/\/?/i, "").split(/[:/]/)[0].toLowerCase() }
    : /^[A-Z][A-Z0-9_]+$/.test(target)
      ? { kind: "env" as const, name: target }
      : /^[a-z][a-z0-9.-]*:\d+$/.test(target)
        ? { kind: "address" as const, name: target.split(":")[0] }
        : null;
  const byKey = new Map([...s.sys.services, ...s.uses.map((u) => u.service), ...s.forbidden.keys(), ...(s.urls?.known ?? [])].map((n) => [serviceKey(n), n]));
  const named = asRef ? refNames(asRef).map((n) => byKey.get(n)).find((n) => n !== undefined) : undefined;
  const service = isKnown(target) ? target : (named ?? usedBy(target)?.service ?? forbiddenBy(target));
  if (!service) {
    return {
      allowed: null,
      from,
      to: null,
      note: `${target} is neither a service this repository uses nor a client package of one. If it is a service, this repository does not use it in the system map: ask an Owner or Team Leader to add it on the System page before calling it. If it is a package, the map has nothing against it, and check_import checks it against the other rules.`,
      alternatives,
    };
  }
  const fix = `Ask an Owner or Team Leader to list ${from ?? "this service"} as a user of ${service}'s API on the organization's System page, or call a service it already uses.`;
  if (from && service === from) return { allowed: true, from, to: service, note: "A service may always use its own code." };
  if (s.sys.services.includes(service)) {
    // Both services share this repository: SYS-SERVICES says which may import which, if the map gives it.
    if (!s.split || !from) return { allowed: true, from, to: service, note: `${service} shares this repository, and the map does not keep them apart.` };
    const ok = s.split.allowed.some((a) => a.from === from && a.to === service);
    return ok
      ? { allowed: true, from, to: service, note: `${from} may import ${service}'s code: the map lists it as using ${service}.` }
      : { allowed: false, from, to: service, rule: s.split.id, reason: `${from} does not use ${service} in the system map, so its code may not import ${service}'s.`, fix, alternatives };
  }
  if (s.eventsOnly(service, from)) {
    return {
      allowed: false,
      from,
      to: service,
      over: ["event"],
      rule: s.forbidden.has(service) ? s.calls!.id : s.urls!.id,
      reason: `This repository uses ${service} only through events in the system map: the communication rule between their domains allows no direct call, by client, URL, address or manifest link.`,
      fix: `Publish or subscribe to ${service}'s events instead, or ask an Owner or Team Leader to allow direct calls between the two domains on the organization's System page.`,
      alternatives,
    };
  }
  if (s.uses.some((u) => u.service === service)) {
    const use = s.uses.find((u) => u.service === service)!;
    return { allowed: true, from, to: service, ...(use.clients?.length ? { importClient: use.clients } : {}), over: use.channels ?? [], note: `This repository uses ${service} in the system map.` };
  }
  const rule = s.forbidden.has(service) ? s.calls!.id : s.urls?.known.includes(service) ? s.urls.id : undefined;
  return {
    allowed: false,
    from,
    to: service,
    ...(rule ? { rule } : {}),
    reason: s.forbidden.has(service)
      ? `${service} is not a service this repository uses in the system map, and importing its client fails ${s.calls!.id}.`
      : rule
        ? `${service} is not a service this repository uses in the system map, and naming it in a URL, address, environment variable or manifest link fails ${rule}.`
        : `${service} is not a service this repository uses in the system map.`,
    fix,
    alternatives,
  };
}

export function getRulesForPath(ctx: ToolContext, filePath: string) {
  const mod = assignModules(ctx.arch, [filePath]).get(filePath) ?? null;
  if (!mod) {
    return {
      path: filePath,
      module: null,
      note: "This path is not inside any module. Modules that import it are treated as importing everything it leads to, so it cannot be used to get around the rules. Consider whether it belongs in an existing module.",
      modules: Object.keys(ctx.arch.modules),
      ...conventionsFor(ctx.arch, filePath, null),
    };
  }
  const layers = ctx.arch.layers;
  const idx = layers.indexOf(mod);
  const hasLayer = idx !== -1;
  const denied = ctx.arch.rules.filter((r) => r.type === "deny_dependency" && r.from === mod) as Array<{
    to: string;
  }>;
  const deniedTo = new Set(denied.map((d) => d.to));
  const mayImport = hasLayer ? layers.slice(idx).filter((m) => m === mod || !deniedTo.has(m)) : [];
  const mustNotImport = hasLayer
    ? [...new Set([...layers.slice(0, idx), ...deniedTo])]
    : [...deniedTo];
  const bannedPackages = [
    ...new Set(ctx.arch.rules.flatMap((r) => (r.type === "deny_external" && (r.module === EVERY_MODULE ? !r.except?.includes(mod) : r.module === mod) ? r.packages : []))),
  ];
  const banned = new Set(mustNotImport);
  // Only the entries of a module may be imported from other modules.
  const entries: Record<string, string[]> = {};
  for (const r of ctx.arch.rules) {
    if (r.type === "public_api" && r.module !== mod && !banned.has(r.module)) entries[r.module] = [...new Set([...(entries[r.module] ?? []), ...r.entries])];
  }
  return {
    path: filePath,
    module: mod,
    layerPosition: hasLayer ? { index: idx + 1, of: layers.length } : null,
    mayImportFromModules: mayImport,
    mustNotImportFromModules: mustNotImport,
    bannedPackages,
    entriesOfModules: entries,
    ...conventionsFor(ctx.arch, filePath, mod),
    rules: ctx.arch.rules.map((r) => ({ id: r.id, severity: r.severity, description: r.description, rationale: r.rationale })),
  };
}

/**
 * For a Python file, a dotted module name (`app.data.repo`, `..models`) as the file of the tree it loads, so that it is
 * judged as an import of that file and not of a package. Anything else is left as it is.
 */
function pythonTarget(ctx: ToolContext, fromPath: string, target: string): string {
  const m = /^(\.*)([\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}_]*(?:\.[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}_]*)*)?$/u.exec(target);
  if (!fromPath.endsWith(".py") || !m || (!m[1] && !m[2])) return target;
  const sources = Object.keys(ctx.files).filter(isSourcePath);
  const roots = sources.some((f) => f.startsWith("src/")) ? ["src", ""] : [""];
  const found = resolvePython(new Set(sources), fromPath, { level: m[1].length, module: m[2] ?? "", names: [], line: 0 }, roots);
  return found.files[0] ?? (m[1] ? target : (m[2] ?? target).split(".")[0]);
}

/** The Go context of a file map, with what it was worked out from, so that it is reused while the map holds the same. */
const goContexts = new WeakMap<FileMap, { goFiles: Set<string>; mods: Array<[string, string]>; ctx: GoContext }>();

/** The Go files by folder and the go.mod and go.work files of a file map, worked out again only when they changed. */
function goContextOf(files: FileMap): GoContext {
  const keys = Object.keys(files);
  const kept = goContexts.get(files);
  if (kept) {
    // The map may have been changed in place since: the same Go files and go.mod and go.work contents, or work it out again.
    let goFiles = 0;
    let mods = 0;
    let same = true;
    for (const p of keys) {
      if (p.endsWith(".go")) {
        goFiles++;
        if (!kept.goFiles.has(p)) same = false;
      } else if (isGoModPath(p)) mods++;
      if (!same) break;
    }
    if (same && goFiles === kept.goFiles.size && mods === kept.mods.length && kept.mods.every(([p, text]) => files[p] === text)) return kept.ctx;
  }
  const ctx = goContext(keys, (p) => (Object.hasOwn(files, p) ? files[p] : undefined));
  goContexts.set(files, { goFiles: new Set(keys.filter((p) => p.endsWith(".go"))), mods: keys.filter(isGoModPath).map((p): [string, string] => [p, files[p]]), ctx });
  return ctx;
}

type GoTarget = { problem: string } | { files: string[]; dir?: string; pkgs: string[] };

/**
 * For a Go file, an import path as the files of the tree it loads and the packages it is, or why it cannot be resolved,
 * as the check would make the file unparsed. Null for a file that is not Go.
 */
function goTarget(ctx: ToolContext, fromPath: string, target: string): GoTarget | null {
  if (!fromPath.endsWith(".go")) return null;
  const go = goContextOf(ctx.files);
  const mod = goModuleOf(go, fromPath);
  if ("problem" in mod) return { problem: mod.problem };
  const r = resolveGo(go, mod, target);
  if (r.problem) return { problem: r.problem };
  return { files: r.files.filter((f) => f !== fromPath), ...(r.dir !== undefined ? { dir: r.dir } : {}), pkgs: [r.pkg, r.also].filter((p): p is string => !!p) };
}

const jvmIndexes = new WeakMap<FileMap, { key: string; index: JvmIndex }>();

/**
 * For a Java or Kotlin file, a dotted name (com.acme.data.Orders, or com.acme.data.* for a package) as the files of the
 * tree that declare it and the package outside it names, as the check resolves it. Null for other files and for paths.
 */
function jvmTarget(ctx: ToolContext, fromPath: string, target: string): { files: string[]; pkgs: string[] } | null {
  if (!isJvmPath(fromPath) || target.includes("/")) return null;
  const jvmFiles = Object.keys(ctx.files).filter(isJvmPath).sort();
  // The map may have been changed in place since: the same files with the same lengths, or work it out again.
  const key = jvmFiles.map((f) => `${f}:${ctx.files[f].length}`).join("\n");
  let kept = jvmIndexes.get(ctx.files);
  if (!kept || kept.key !== key) {
    const scans = jvmFiles.map((file) => ({ file, scan: scanJvm(ctx.files[file], !file.endsWith(".java")) })).filter((x) => x.scan.unparsed === undefined);
    kept = { key, index: jvmIndex(scans) };
    jvmIndexes.set(ctx.files, kept);
  }
  const wildcard = target.endsWith(".*");
  const r = resolveJvmImport(kept.index, { name: wildcard ? target.slice(0, -2) : target, wildcard, static: false });
  return { files: r.files.filter((f) => f !== fromPath), pkgs: r.pkg ? [r.pkg] : [] };
}

const csIndexes = new WeakMap<FileMap, { key: string; index: CsIndex }>();

/** For a C# file, a namespace or type (Acme.Shop.Data, or Acme.Shop.Data.Orders) as the check resolves a using of it. */
function csTarget(ctx: ToolContext, fromPath: string, target: string): { files: string[]; pkgs: string[] } | null {
  if (!isCsPath(fromPath) || target.includes("/")) return null;
  const csFiles = Object.keys(ctx.files).filter(isCsPath).sort();
  const key = csFiles.map((f) => `${f}:${ctx.files[f].length}`).join("\n");
  let kept = csIndexes.get(ctx.files);
  if (!kept || kept.key !== key) {
    const scans = csFiles.map((file) => ({ file, scan: scanCs(ctx.files[file]) })).filter((x) => x.scan.unparsed === undefined);
    kept = { key, index: csIndex(scans) };
    csIndexes.set(ctx.files, kept);
  }
  // A namespace first, as a using names one; else the type, as a static using or an alias does.
  const asNamespace = resolveCsUsing(kept.index, { name: target, static: false });
  const r = asNamespace.files.length || asNamespace.pkg ? asNamespace : resolveCsUsing(kept.index, { name: target, static: true });
  return { files: r.files.filter((f) => f !== fromPath), pkgs: r.pkg ? [r.pkg] : [] };
}

const phpIndexes = new WeakMap<FileMap, { key: string; index: PhpIndex }>();
const rustIndexes = new WeakMap<FileMap, { key: string; index: RustIndex }>();
/** A key that changes when a file of the kind is added, removed or changed in length, so an index is worked out again. */
const filesKey = (files: FileMap, keep: (p: string) => boolean) =>
  Object.keys(files)
    .filter(keep)
    .sort()
    .map((f) => `${f}:${files[f].length}`)
    .join("\n");

/** For a PHP file, a class, function or constant (App\Models\User) as the check resolves a use of it. */
function phpTarget(ctx: ToolContext, fromPath: string, target: string): { files: string[]; pkgs: string[] } | null {
  if (!isPhpPath(fromPath) || target.includes("/")) return null;
  const key = filesKey(ctx.files, isPhpPath);
  let kept = phpIndexes.get(ctx.files);
  if (!kept || kept.key !== key) {
    const scans = Object.keys(ctx.files).filter(isPhpPath).map((file) => ({ file, scan: scanPhp(ctx.files[file], file) })).filter((x) => x.scan.unparsed === undefined);
    kept = { key, index: phpIndex(scans) };
    phpIndexes.set(ctx.files, kept);
  }
  const r = resolvePhpName(kept.index, target.replace(/^\\/, ""), true);
  return { files: (r?.files ?? []).filter((f) => f !== fromPath), pkgs: r?.pkg ? [r.pkg] : [] };
}

/** For a Rust file, a path (crate::db::orders, super::x, serde::Serialize) as the check resolves a use of it there. */
function rustTarget(ctx: ToolContext, fromPath: string, target: string): { files: string[]; pkgs: string[] } | null {
  if (!isRustPath(fromPath) || !target.includes("::")) return null;
  const key = filesKey(ctx.files, (p) => isRustPath(p) || isCargoPath(p));
  let kept = rustIndexes.get(ctx.files);
  if (!kept || kept.key !== key) {
    const rs = Object.keys(ctx.files).filter(isRustPath);
    const scans = rs.map((file) => ({ file, scan: scanRust(ctx.files[file]) })).filter((x) => x.scan.unparsed === undefined);
    // The file asked about takes its place in the tree even before it exists.
    if (!rs.includes(fromPath)) scans.push({ file: fromPath, scan: scanRust("") });
    kept = { key: `${key}\n${fromPath}`, index: rustIndex(Object.keys(ctx.files).filter(isCargoPath).map((p) => ({ path: p, text: ctx.files[p] })), scans) };
    rustIndexes.set(ctx.files, kept);
  }
  const r = resolveRustPath(kept.index, fromPath, target.split("::"), true);
  return { files: (r?.files ?? []).filter((f) => f !== fromPath), pkgs: r?.pkg ? [r.pkg] : [] };
}

const langIndexes = new WeakMap<FileMap, { key: string; langs: Languages }>();

/** For a Ruby, Swift or Dart file, a constant, a module or an address as the check resolves it there. Null for a path of the tree. */
function namedTarget(ctx: ToolContext, fromPath: string, target: string): { files: string[]; pkgs: string[]; dir?: string } | null {
  if (!isLangPath(fromPath) || Object.hasOwn(ctx.files, target)) return null;
  const key = filesKey(ctx.files, (p) => isLangPath(p) || isLangConfigPath(p));
  let kept = langIndexes.get(ctx.files);
  if (!kept || kept.key !== key) {
    const files = Object.keys(ctx.files).filter(isSourcePath).sort();
    const exists = (p: string) => Object.hasOwn(ctx.files, p);
    kept = { key, langs: new Languages({ input: ctx.files, files, fileSet: new Set(files), scanOf: (f) => scanFile(f, ctx.files[f]), exists }) };
    langIndexes.set(ctx.files, kept);
  }
  return langTarget(kept.langs, fromPath, target);
}

/** Is an import from one file to a repo path or a package allowed? */
export function checkImport(ctx: ToolContext, fromPath: string, asked: string) {
  const go = goTarget(ctx, fromPath, asked) ?? jvmTarget(ctx, fromPath, asked) ?? csTarget(ctx, fromPath, asked) ?? phpTarget(ctx, fromPath, asked) ?? rustTarget(ctx, fromPath, asked) ?? namedTarget(ctx, fromPath, asked);
  if (go && "problem" in go) {
    // As in the check: what the file imports is not known, so the answer is no, with the reason.
    return { allowed: false, fromModule: assignModules(ctx.arch, [fromPath]).get(fromPath) ?? null, toModule: null, problems: [], unparsed: [{ file: fromPath, reason: go.problem }] };
  }
  const target = go ? (go.files[0] ?? go.pkgs[0] ?? asked) : pythonTarget(ctx, fromPath, asked);
  const isPackage = go ? !go.files.length : !target.includes("/") || target.startsWith("@");
  const toPath = isPackage ? undefined : target;
  const targets = go ? go.files : isPackage ? [] : [target];
  const files = [fromPath, ...targets];
  type Planned = { from: string; to?: string; pkg?: string; specifier: string; goPackage?: string };
  const planned: Planned[] = go
    ? [
        // Only an import of a Go package or a Swift target is judged once for its whole folder; a Java or Kotlin one is an import of a file.
        ...go.files.map((to) => ({ from: fromPath, to, specifier: asked, ...(fromPath.endsWith(".go") || "dir" in go ? { goPackage: (go as { dir?: string }).dir ?? "" } : {}) })),
        ...go.pkgs.map((pkg) => ({ from: fromPath, pkg, specifier: asked })),
      ]
    : [isPackage ? { from: fromPath, pkg: target, specifier: target } : { from: fromPath, to: toPath, specifier: target }];
  // A target outside every module stands for whatever it leads to, so include the existing code around it. So does a
  // target in no service of a service_dependency rule: a shared file can lead into another service's code.
  const assignedTargets = assignModules(ctx.arch, targets);
  const serviceGlobs = compileGlobs(ctx.arch.rules.flatMap((r) => (r.type === "service_dependency" ? r.services.flatMap((x) => x.paths) : [])));
  const hasServices = ctx.arch.rules.some((r) => r.type === "service_dependency");
  const sharedTarget = hasServices && targets.some((t) => !serviceGlobs(t));
  const project = targets.some((t) => !assignedTargets.has(t)) || sharedTarget ? buildGraphFromFiles(ctx.files, { aliases: ctx.arch.aliases, modules: ctx.arch.modules }) : null;
  const projectFiles = project ? [...new Set([...project.files, ...files])] : files;
  const assigned = assignModules(ctx.arch, projectFiles);
  // Files whose imports are only here to follow shared code into a service: what their own imports break is not about this one.
  const followed = new Set<string>();
  const kept = (project?.edges ?? []).filter((e) => {
    if (e.from === fromPath) return false;
    if (!assigned.has(e.from)) return true;
    if (sharedTarget && !serviceGlobs(e.from)) {
      followed.add(e.from);
      return true;
    }
    return false;
  });
  const graph = {
    root: ".",
    files: projectFiles,
    lines: {},
    edges: [...planned, ...kept],
    opaque: [],
    unparsed: [],
  };
  const res = checkArchitecture(ctx.arch, graph);
  // Names and places of files are not about the import.
  const aboutFiles = new Set(ctx.arch.rules.filter((r) => r.type === "naming" || r.type === "placement").map((r) => r.id));
  const blocking = res.violations.filter((v) => !v.excepted && !aboutFiles.has(v.ruleId) && !followed.has(v.file));
  const modOf = assignModules(ctx.arch, files);
  // What the target leads to is not known when one of these is on the way.
  const unread = project?.unparsed.map((u) => u.file) ?? [];
  const onTheWay = uncheckedPaths({ ...graph, files: [fromPath] }, unread, unread);
  const unparsed = project?.unparsed.filter((u) => onTheWay.includes(u.file)) ?? [];
  const api = new Set(ctx.arch.rules.filter((r) => r.type === "public_api").map((r) => r.id));
  const useInstead = blocking.some((v) => api.has(v.ruleId)) ? entryFiles(ctx, blocking.filter((v) => api.has(v.ruleId)).map((v) => v.ruleId)) : [];
  return {
    allowed: !unparsed.length && blocking.every((v) => v.severity !== "block"),
    fromModule: modOf.get(fromPath) ?? null,
    toModule: toPath ? (modOf.get(toPath) ?? null) : null,
    problems: blocking.map((v) => ({ rule: v.ruleId, severity: v.severity, message: v.message, fix: v.fix, why: v.rationale })),
    ...(useInstead.length ? { useInstead } : {}),
    unparsed,
  };
}

/** The files that are entries under these public_api rules, or their globs when no file matches yet. */
function entryFiles(ctx: ToolContext, ruleIds: string[]): string[] {
  const globs = ctx.arch.rules.flatMap((r) => (r.type === "public_api" && ruleIds.includes(r.id) ? r.entries : []));
  const isEntry = compileGlobs(globs);
  const files = Object.keys(ctx.files).filter((f) => isSourcePath(f) && isEntry(f)).sort();
  return files.length ? files.slice(0, 20) : [...new Set(globs)];
}

export interface ChangedFile {
  path: string;
  /** New contents, or null when the file is deleted. */
  content: string | null;
}

/** Check a set of proposed file changes and report only the violations they would introduce. */
export function checkChange(ctx: ToolContext, changes: ChangedFile[]) {
  const graphOf = (files: FileMap, configBefore?: FileMap) => buildGraphFromFiles(files, { aliases: ctx.arch.aliases, configBefore, modules: ctx.arch.modules });
  const before = graphOf(ctx.files);
  const afterFiles: FileMap = { ...ctx.files };
  for (const c of changes) {
    if (c.content === null) delete afterFiles[c.path];
    else afterFiles[c.path] = c.content;
  }
  // The config files at hand are what the change starts from, so it can add to what names stand for but not take away.
  const after = graphOf(afterFiles, ctx.files);
  const known = checkArchitecture(ctx.arch, before, { baseline: ctx.baseline }).violations.map((v) => v.id);
  // What was there before is not blamed on the change, and neither is what it leaves of a cycle.
  const baseline = [...ctx.baseline, ...known];
  let res = checkArchitecture(ctx.arch, after, { baseline });
  if (needsConnections(res)) res = checkArchitecture(ctx.arch, after, { baseline, connections: moduleConnections(ctx.arch, before) });
  const introduced: Violation[] = res.violations.filter((v) => !v.baseline && !v.excepted);
  if (introduced.some((v) => res.cycles.has(v.id))) {
    const key = (from: string, to?: string, via?: string) => JSON.stringify([from, to, via ?? null]);
    const old = new Set(moduleDependencies(before, assignModules(ctx.arch, graphNodes(before))).map((d) => key(d.from, d.to, d.via)));
    introduced.forEach((v, n) => {
      const cycle = res.cycles.get(v.id);
      if (cycle) introduced[n] = locateCycle(v, cycle.modules, cycle.imports, (i) => !old.has(key(i.file, i.to, i.via)));
    });
  }
  // What these import is not known, so nothing is certain while there are any.
  const unparsed = unparsedFiles(after, ctx.arch.ignore);
  return {
    ok: !unparsed.length && !introduced.some((v) => v.severity === "block"),
    introduced: introduced.map((v) => ({
      rule: v.ruleId,
      severity: v.severity,
      file: v.file,
      message: v.message,
      fix: v.fix,
      why: v.rationale,
    })),
    unparsed,
    expiredExceptions: res.expiredExceptions.length,
    expiredOverrides: res.expiredOverrides.length,
  };
}

/** What a proposal asks for. Without one of these it is only words for a Team Leader to read. */
export interface ProposalChange {
  /** The whole architecture as it should be. */
  architecture?: Architecture;
  /** One exception to add to the current architecture. */
  exception?: Exception;
  /** Accept as debt exactly the violations on the default branch that the change would make new. */
  acceptDebt?: boolean;
}

export interface ProposalInput {
  title: string;
  summary: string;
  rationale: string;
  /** Optional concrete suggestion, for example "move shared/format to a new module". */
  suggestedChange?: string;
  requestedBy?: string;
  /** A whole architecture, validated like voxium/architecture.json. */
  architecture?: unknown;
  /** One exception to add. */
  exception?: unknown;
  acceptDebt?: boolean;
}

export interface Proposal {
  id: string;
  status: "pending_approval";
  requestedBy: string;
  createdAt: string;
  title: string;
  summary: string;
  rationale: string;
  suggestedChange: string | null;
  change: ProposalChange | null;
  approvedBy: null;
}

/** What a host may take from a proposal file. Its status, author and approver are never among it. */
export type ParsedProposal = Pick<Proposal, "title" | "summary" | "rationale" | "suggestedChange" | "change">;

/** The largest proposal file, in bytes. Hosts read proposals from pull requests, so the limits are for strangers' files too. */
export const MAX_PROPOSAL_BYTES = 64 * 1024;
const MAX_PROPOSAL_DEPTH = 16;
const TEXT_LIMITS = { title: 200, summary: 2000, rationale: 4000, suggestedChange: 2000 } as const;
const EXCEPTION_LIMITS = { rule: 200, file: 1000, owner: 100, reason: TEXT_LIMITS.rationale } as const;

/** How deeply arrays and objects nest in a JSON text, counted without parsing it. */
function jsonDepth(text: string): number {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{" || c === "[") max = Math.max(max, ++depth);
    else if (c === "}" || c === "]") depth--;
  }
  return max;
}

/** Text of a field, tidied: a title is one line, the rest keep their line breaks. Nothing invisible stays. */
function field(value: unknown, name: keyof typeof TEXT_LIMITS, errors: string[], required: boolean): string | null {
  if (value === undefined || value === null) {
    if (required) errors.push(`${name} is required.`);
    return null;
  }
  if (typeof value !== "string") {
    errors.push(`${name} must be text.`);
    return null;
  }
  const text = (name === "title" ? value.replace(/[\s\p{C}\p{Z}]+/gu, " ") : value.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, "")).trim();
  if (!text && required) errors.push(`${name} must not be empty.`);
  if (text.length > TEXT_LIMITS[name]) errors.push(`${name} may have at most ${TEXT_LIMITS[name]} characters.`);
  return text || null;
}

/**
 * An exception as a proposal may carry it. Its fields go into voxium/architecture.json, the agent rules and the pull
 * request, so they are one line with nothing invisible, within limits. Null when it is not one.
 */
function cleanException(value: unknown, label: string, errors: string[]): Exception | null {
  const problems = exceptionErrors(value);
  if (problems.length) {
    errors.push(...problems.map((e) => `${label}: ${e}`));
    return null;
  }
  const ex = value as Exception;
  const cleaned = Object.fromEntries(
    (Object.keys(EXCEPTION_LIMITS) as Array<keyof typeof EXCEPTION_LIMITS>).map((k) => [k, ex[k].replace(/\p{Cf}/gu, "").replace(/[\s\p{C}\p{Z}]+/gu, " ").trim()]),
  ) as Record<keyof typeof EXCEPTION_LIMITS, string>;
  const before = errors.length;
  for (const [k, max] of Object.entries(EXCEPTION_LIMITS) as Array<[keyof typeof EXCEPTION_LIMITS, number]>) {
    if (!cleaned[k]) errors.push(`${label}: "${k}" must not be empty.`);
    else if (cleaned[k].length > max) errors.push(`${label}: "${k}" may have at most ${max} characters.`);
  }
  return errors.length === before ? { ...cleaned, expires: ex.expires } : null;
}

function changeOf(input: { architecture?: unknown; exception?: unknown; acceptDebt?: unknown }, errors: string[]): ProposalChange | null {
  const change: ProposalChange = {};
  if (input.architecture !== undefined && input.architecture !== null) {
    const v = validateArchitecture(input.architecture);
    if (v.ok) {
      // A whole architecture brings its own exceptions, which are written out just like a single one.
      const arch = input.architecture as Architecture;
      const exceptions = arch.exceptions.map((ex, i) => cleanException(ex, `architecture: exception ${i + 1}`, errors));
      if (exceptions.every((ex) => ex !== null)) change.architecture = { ...arch, exceptions: exceptions as Exception[] };
    } else errors.push(...v.errors.map((e) => `architecture: ${e}`));
  }
  if (input.exception !== undefined && input.exception !== null) {
    const ex = cleanException(input.exception, "exception", errors);
    if (ex) change.exception = ex;
  }
  if (input.architecture && input.exception) errors.push("A proposal changes the whole architecture or adds one exception, not both.");
  if (input.acceptDebt !== undefined && typeof input.acceptDebt !== "boolean") errors.push("acceptDebt must be true or false.");
  if (input.acceptDebt === true) change.acceptDebt = true;
  return Object.keys(change).length ? change : null;
}

function proposalErrors(input: Record<string, unknown>, errors: string[]): ParsedProposal {
  const [title, summary, rationale] = (["title", "summary", "rationale"] as const).map((k) => field(input[k], k, errors, true) ?? "");
  return { title, summary, rationale, suggestedChange: field(input.suggestedChange, "suggestedChange", errors, false), change: changeOf(input, errors) };
}

/**
 * Agents may suggest architecture changes. They can never approve them.
 * This returns a pending proposal for a Team Leader, or throws when the input is not one. Persisting it is up to the host.
 */
export function createProposal(input: ProposalInput, now: Date = new Date()): Proposal {
  const errors: string[] = [];
  const parsed = proposalErrors(input as unknown as Record<string, unknown>, errors);
  if (errors.length) throw new Error(`The proposal is not valid: ${errors.join(" ")}`);
  const slug = parsed.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const proposal: Proposal = {
    id: `${now.toISOString().slice(0, 10)}_${slug || "proposal"}`,
    status: "pending_approval",
    requestedBy: input.requestedBy ?? "agent",
    createdAt: now.toISOString(),
    ...parsed,
    approvedBy: null,
  };
  const problem = proposalTextProblem(`${JSON.stringify(proposal, null, 2)}\n`);
  if (problem) throw new Error(`The proposal is not valid: ${problem}`);
  return proposal;
}

function proposalTextProblem(text: string): string | null {
  if (new TextEncoder().encode(text).length > MAX_PROPOSAL_BYTES) return `it is larger than ${MAX_PROPOSAL_BYTES / 1024} KB.`;
  if (jsonDepth(text) > MAX_PROPOSAL_DEPTH) return `it nests more than ${MAX_PROPOSAL_DEPTH} levels deep.`;
  return null;
}

/** Read a proposal file, as a host does with one from a pull request. Anything that is not a valid proposal is an error. */
export function parseProposal(text: string): { ok: true; proposal: ParsedProposal } | { ok: false; error: string } {
  const problem = typeof text === "string" ? proposalTextProblem(text) : "it is not text.";
  if (problem) return { ok: false, error: `The proposal is not valid: ${problem}` };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "The proposal is not valid JSON." };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "The proposal must be a JSON object." };
  const raw = data as Record<string, unknown>;
  const change = raw.change ?? null;
  const errors: string[] = [];
  if (change !== null && (typeof change !== "object" || Array.isArray(change))) errors.push("change must be an object.");
  const known = ["architecture", "exception", "acceptDebt"];
  const extra = change && typeof change === "object" ? Object.keys(change).filter((k) => !known.includes(k)) : [];
  if (extra.length) errors.push(`change has unknown fields: ${extra.slice(0, 5).map((k) => JSON.stringify(k.slice(0, 40))).join(", ")}.`);
  const proposal = proposalErrors({ ...raw, architecture: undefined, exception: undefined, acceptDebt: undefined, ...(change && typeof change === "object" ? change : {}) }, errors);
  return errors.length ? { ok: false, error: `The proposal is not valid: ${errors.join(" ")}` } : { ok: true, proposal };
}
