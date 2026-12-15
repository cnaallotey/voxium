import { compileGlobs } from "./glob.js";
import { isRubyPath, joinRuby, underscore, type RubyRequire, type RubyScan } from "./ruby.js";

/**
 * Which files of the tree a Ruby file loads. `require` looks in the folders on the load path: lib of the project and of
 * each gem of the tree, or those its gemspec names. A constant is looked up as Ruby does, in the modules and classes
 * around the code from the inside out, then at the top: by where Rails' autoloading (Zeitwerk) expects it (Billing::Invoice
 * in app/models/billing/invoice.rb), then by which files of the tree declare it. Each Rails application and each project
 * has names of its own, and sees those of the gems, engines and packs of the tree. Pure.
 */

type RubyFile = { file: string; scan: Pick<RubyScan, "declares" | "spaces" | "roots" | "rails"> };

interface Names {
  /** Files by where autoloading expects the constant, in lower case without "_", so that HTMLParser is html_parser.rb. */
  placed: Map<string, string[]>;
  /** Folders that autoloading takes for modules, the same way. */
  folders: Set<string>;
  /** Files by the full names of what they declare. */
  declared: Map<string, string[]>;
  /** Modules that files only open to declare others in. */
  spaces: Set<string>;
}

interface Gem {
  dir: string;
  /** Folders of it that are on the load path. */
  paths: string[];
}

export interface RubyIndex {
  fileSet: ReadonlySet<string>;
  exists: (p: string) => boolean;
  /** Folders with Ruby files anywhere below them. */
  folders: Set<string>;
  /** Folders with a Gemfile, a gemspec or a Rails application, and the gems each lists, by name without "-" and "_". */
  projects: Map<string, Map<string, string>>;
  apps: Set<string>;
  /** The names of each project, and of the gems, engines and packs, which all see. */
  names: Map<string, Names>;
  shared: Names;
  /** The last part of every name above, so that one that nothing has is not looked for in each module around it. */
  words: Set<string>;
  /** Files on the load path of every project: those of the gems of the tree, by the path that `require` gives them. */
  onPath: Map<string, string[]>;
  /** The first folders of those paths. */
  onPathDirs: Set<string>;
  /** Folders that a project adds to its own load path. */
  loadPaths: Map<string, string[]>;
  scans: Map<string, RubyFile["scan"]>;
  /** Files with patterns of folders past the most that are read, so that what they load is not known. */
  tooMany: Set<string>;
  memo: Map<string, Found | null>;
  nearest: Map<string, { project: string; domain: string }>;
}

/** What a constant stands for: files, or a module that has none of its own. */
interface Found {
  files: string[];
}

const MAX_CONFIG = 1_000_000;
const MAX_LINE = 4096;
/** Patterns of folders to load from in one tree. Each is held against every folder, and an application writes a few. */
const MAX_PATTERNS = 100;
/** A name that more files than this give code to is a module they all share, not something one of them has. */
const MAX_DECLARING = 50;
const TESTS = /(?:^|\/)(?:spec|test|tests|features)\//;

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const under = (dir: string, p: string) => (dir ? `${dir}/${p}` : p);
const squash = (name: string) => name.replace(/_/g, "").toLowerCase();
/** The name of a gem or of a path, so that active_support, ActiveSupport and activesupport are one. */
export const gemKey = (name: string) => name.replace(/[-_]/g, "").toLowerCase();

function add<K>(map: Map<K, string[]>, key: K, file: string): void {
  const list = map.get(key);
  if (!list) map.set(key, [file]);
  else if (list[list.length - 1] !== file) list.push(file);
}

/** The parts of Rails, which a Gemfile with only `rails` in it brings. */
const RAILS_GEMS = ["activerecord", "activesupport", "activemodel", "activejob", "activestorage", "actionpack", "actionview", "actionmailer", "actioncable", "actiontext", "actionmailbox", "railties"];
/** Constants that are in a gem of another name. */
const GEM_OF: Record<string, string> = { actioncontroller: "actionpack", actiondispatch: "actionpack", abstractcontroller: "actionpack", rails: "rails" };

/** The gems a Gemfile or gemspec lists, and the folders a gemspec puts on the load path. Nothing is run: only names written out count. */
export function parseGems(text: string): { gems: string[]; paths?: string[] } {
  const gems: string[] = [];
  let paths: string[] | undefined;
  if (text.length > MAX_CONFIG) return { gems };
  for (const raw of text.split("\n")) {
    const line = raw.slice(0, MAX_LINE).trim();
    const gem = /^gem[ (]\s{0,20}["']([\w.-]+)["']/.exec(line) ?? /\.add_(?:runtime_|development_)?dependency[ (]\s{0,20}["']([\w.-]+)["']/.exec(line);
    if (gem) gems.push(gem[1]);
    const at = /\.require_paths?\s{0,20}=/.exec(line);
    if (at) {
      const rest = line.slice(at.index + at[0].length);
      const words = /%w[[({<]([^\])}>]*)/.exec(rest);
      paths = words ? words[1].split(/\s+/).filter(Boolean) : [...rest.matchAll(/["']([^"']*)["']/g)].map((m) => m[1]);
    }
  }
  return { gems, ...(paths?.length ? { paths } : {}) };
}

/** Constants of Ruby itself. Code that adds a method to String is not what every String means. */
const CORE = new Set(
  ("Object BasicObject Kernel Module Class Comparable Enumerable Enumerator String Symbol Integer Float Numeric Rational Complex Array Hash Range Regexp MatchData Proc Method " +
    "NilClass TrueClass FalseClass Struct Data Set Time Date DateTime File Dir IO Process Thread Mutex Queue Fiber Random Math Marshal GC ObjectSpace Signal Exception StandardError " +
    "RuntimeError ArgumentError TypeError NameError NoMethodError KeyError IndexError RangeError IOError NotImplementedError ScriptError LoadError SecurityError SystemExit Interrupt " +
    "ENV ARGV STDIN STDOUT STDERR RUBY_VERSION").split(" "),
);

const newNames = (): Names => ({ placed: new Map(), folders: new Set(), declared: new Map(), spaces: new Set() });

export function rubyIndex(configs: Array<{ path: string; text: string }>, files: RubyFile[], fileSet: ReadonlySet<string>, exists: (p: string) => boolean): RubyIndex {
  const index: RubyIndex = {
    fileSet, exists, folders: new Set(), projects: new Map(), apps: new Set(), names: new Map(), shared: newNames(), words: new Set(),
    onPath: new Map(), onPathDirs: new Set(), loadPaths: new Map(), scans: new Map(), tooMany: new Set(), memo: new Map(), nearest: new Map(),
  };
  for (const { file, scan } of files) {
    index.scans.set(file, scan);
    for (let d = dirOf(file); d && !index.folders.has(d); d = dirOf(d)) index.folders.add(d);
    const app = /^(?:(.*)\/)?config\/application\.rb$/.exec(file);
    if (app && scan.rails) {
      index.apps.add(app[1] ?? "");
      index.projects.set(app[1] ?? "", new Map());
    }
  }
  const gems: Gem[] = [];
  for (const { path, text } of configs) {
    const dir = dirOf(path);
    const listed = index.projects.get(dir) ?? new Map<string, string>();
    index.projects.set(dir, listed);
    const { gems: names, paths } = parseGems(text);
    for (const name of names) {
      for (const n of name === "rails" ? [name, ...RAILS_GEMS] : [name]) {
        listed.set(gemKey(n), n);
        // aws-sdk-s3 is Aws::S3, and ruby-openai is OpenAI.
        const short = n.replace(/-sdk-/, "-").replace(/^ruby-|-(?:ruby|rb|rails)$/, "");
        if (!listed.has(gemKey(short))) listed.set(gemKey(short), n);
      }
    }
    if (path.endsWith(".gemspec")) gems.push({ dir, paths: (paths ?? ["lib"]).map((p) => joinRuby(dir, p)).filter((p): p is string => p !== null) });
  }
  const gemDirs = new Set(gems.map((g) => g.dir));

  // Folders that autoloading starts from, with the project whose names they hold. "" for names that all see.
  const autoload = new Map<string, { owner: string | null; names: string }>();
  for (const d of index.folders) {
    const m = /^(?:(.*)\/)?app\/[^/]+(\/concerns)?$/.exec(d);
    if (!m) continue;
    const base = m[1] ?? "";
    const owner = domainOf(index, under(base, "x"));
    const isApp = index.apps.has(owner);
    // app folders of an application, and of the engines and packs in it or next to it. Not those of a template or a test.
    if (/(?:^|\/)(?:lib|spec|test|tests|templates|vendor|node_modules)(?:\/|$)/.test(base.slice(isApp && owner ? owner.length : 0))) continue;
    if (isApp || index.apps.size) autoload.set(d, { owner: isApp ? owner : null, names: "" });
  }
  const patterns = new Map<string, string[]>();
  for (const { file, scan } of files) {
    for (const r of scan.roots) {
      const { project, domain } = placeOf(index, file);
      const base = r.at === "repo" ? "" : project;
      const pattern = /[*?[{]/.test(r.path);
      const path = joinRuby(base, pattern ? r.path.replace(/\/+$/, "") : r.path);
      if (path === null) continue;
      let dirs = pattern ? patterns.get(path) : index.folders.has(path) ? [path] : [];
      if (!dirs) {
        if (patterns.size >= MAX_PATTERNS) {
          index.tooMany.add(file);
          continue;
        }
        patterns.set(path, (dirs = [...index.folders].filter(compileGlobs([path]))));
      }
      for (const d of dirs) {
        if (r.kind === "load") {
          add(index.loadPaths, domain, d);
          continue;
        }
        const owner = index.apps.has(domain) || !gemDirs.has(domain) ? domain : null;
        autoload.set(d, { owner, names: r.names ?? "" });
      }
    }
  }
  const namesOf = (owner: string | null): Names => {
    if (owner === null) return index.shared;
    let n = index.names.get(owner);
    if (!n) index.names.set(owner, (n = newNames()));
    return n;
  };

  for (const { file, scan } of files) {
    // The nearest folder that autoloading starts from: app/models/concerns before app/models.
    let root = dirOf(file);
    while (root && !autoload.has(root)) root = dirOf(root);
    const from = autoload.get(root);
    if (from && file.endsWith(".rb")) {
      const names = namesOf(from.owner);
      const prefix = from.names ? `${squash(from.names)}::` : "";
      const parts = file.slice(root ? root.length + 1 : 0, -3).split("/").map(squash);
      for (let k = 1; k < parts.length; k++) names.folders.add(prefix + parts.slice(0, k).join("::"));
      if (from.names) names.folders.add(squash(from.names));
      add(names.placed, prefix + parts.join("::"), file);
    }
    const domain = domainOf(index, file);
    const names = namesOf(!index.apps.has(domain) && gemDirs.has(domain) ? null : domain);
    const spaces = new Set(scan.spaces);
    for (const d of scan.declares) {
      if (spaces.has(d)) names.spaces.add(d);
      else add(names.declared, d, file);
      const parts = d.split("::");
      for (let k = 1; k < parts.length; k++) names.spaces.add(parts.slice(0, k).join("::"));
    }
  }
  for (const n of [...index.names.values(), index.shared])
    for (const names of [n.placed.keys(), n.folders, n.declared.keys(), n.spaces]) for (const name of names) index.words.add(squash(name.slice(name.lastIndexOf(":") + 1)));
  const onPath = new Set(gems.flatMap((g) => g.paths));
  for (const { file } of onPath.size ? files : []) {
    if (!file.endsWith(".rb")) continue;
    for (const dir of above(file)) {
      if (!onPath.has(dir)) continue;
      const path = file.slice(dir ? dir.length + 1 : 0, -3);
      add(index.onPath, path, file);
      if (path.includes("/")) index.onPathDirs.add(path.slice(0, path.indexOf("/")));
    }
  }
  return index;
}

/** The project a file is in, and the Rails application around it, or else that project. */
function placeOf(index: RubyIndex, file: string): { project: string; domain: string } {
  const start = dirOf(file);
  const kept = index.nearest.get(start);
  if (kept) return kept;
  let project: string | undefined;
  let domain: string | undefined;
  for (let d = start; ; d = dirOf(d)) {
    if (project === undefined && index.projects.has(d)) project = d;
    if (index.apps.has(d)) {
      domain = d;
      break;
    }
    if (!d) break;
  }
  const place = { project: project ?? "", domain: domain ?? project ?? "" };
  index.nearest.set(start, place);
  return place;
}

const domainOf = (index: RubyIndex, file: string) => placeOf(index, file).domain;

export interface RubyResolved {
  files: string[];
  pkg?: string;
  unresolved?: boolean;
  /** It leads to a file of the tree that is no Ruby file by its name, so what it holds was not read. */
  hidden?: boolean;
}

/** The gem a path or a constant is from, by the Gemfile and gemspec of the projects around a file: the longest name that fits. */
function gemOf(index: RubyIndex, file: string, parts: string[]): string | undefined {
  for (let d = dirOf(file); ; d = dirOf(d)) {
    const gems = index.projects.get(d);
    if (gems?.size)
      for (let k = Math.min(parts.length, 6); k > 0; k--) {
        const key = gemKey(parts.slice(0, k).join(""));
        const hit = gems.get(key) ?? (k === 1 && Object.hasOwn(GEM_OF, key) ? gems.get(GEM_OF[key]) : undefined);
        if (hit) return hit;
      }
    if (!d) return undefined;
  }
}

/** The folders above a file, the nearest first, up to the root. */
function above(file: string): string[] {
  const out: string[] = [];
  for (let d = dirOf(file); ; d = dirOf(d)) {
    out.push(d);
    if (!d || out.length > 100) return out;
  }
}

export function resolveRubyRequire(index: RubyIndex, file: string, r: Pick<RubyRequire, "at" | "path" | "exact">): RubyResolved {
  const names = r.exact || /\.(?:rb|rake)$/.test(r.path) ? [r.path] : [`${r.path}.rb`, r.path];
  let hidden = false;
  /** The first of the folders that has the file. */
  const first = (dirs: string[]): string | undefined => {
    for (const d of dirs)
      for (const name of names) {
        const p = joinRuby(d, name);
        if (p === null) continue;
        if (isRubyPath(p) && index.fileSet.has(p)) return p;
        // Ruby runs whatever `load` names, and a file without an ending only then.
        if (r.exact && index.exists(p)) hidden = true;
      }
    return undefined;
  };
  const done = (hit: string | undefined): RubyResolved => (hit !== undefined ? { files: [hit] } : hidden ? { files: [], hidden } : { files: [], unresolved: true });
  const { project, domain } = placeOf(index, file);
  if (r.at === "repo") return done(first([""]));
  if (r.at === "root") return done(first([project, domain]));
  if (r.at === "cwd") return done(first([project, ...above(file)]));

  // The load path: lib, and the test folders, of the folders above the file; what the project adds; what Rails adds.
  const dirs: string[] = [];
  for (const d of above(file)) dirs.push(under(d, "lib"), under(d, "spec"), under(d, "test"));
  dirs.push(...(index.loadPaths.get(domain) ?? []));
  const hit = first(r.exact ? [...dirs, project, ...above(file)] : dirs);
  if (hit !== undefined) return { files: [hit] };
  const path = r.path.replace(/\.rb$/, "");
  const shared = index.onPath.get(path) ?? index.names.get(domain)?.placed.get(path.split("/").map(squash).join("::"));
  if (shared) return { files: shared };
  if (hidden) return { files: [], hidden };
  const parts = path.split("/");
  const pkg = gemOf(index, file, parts) ?? path;
  // In a folder of the project or of a gem of the tree, where there is no such file.
  const own = parts.length > 1 && pkg === path && (index.onPathDirs.has(parts[0]) || dirs.some((d) => index.folders.has(under(d, parts[0]))));
  return { files: [], pkg, ...(own ? { unresolved: true } : {}) };
}

/** What a full name stands for in the code of a domain: by its place first, then by what declares it. Null when nothing has it. */
function lookup(index: RubyIndex, domain: string, tests: boolean, name: string): Found | null {
  const memoKey = `${domain}\0${tests ? 1 : 0}${name}`;
  const kept = index.memo.get(memoKey);
  if (kept !== undefined) return kept;
  const spaces = [index.names.get(domain), index.shared].filter((x): x is Names => x !== undefined);
  const key = squash(name);
  let found: Found | null = null;
  for (const n of spaces) {
    // A file in the place of STATUSES that declares Statuses is not it.
    const placed = n.placed.get(key)?.filter((f) => {
      const declared = index.scans.get(f)?.declares ?? [];
      return declared.includes(name) || !declared.some((d) => squash(d) === key);
    });
    if (placed?.length) {
      found = { files: placed };
      break;
    }
  }
  if (!found && !CORE.has(name)) {
    const path = `/${squash(underscore(name))}.rb`;
    for (const n of spaces) {
      // What a test declares for itself is not what the code means.
      const declared = n.declared.get(name)?.filter((f) => tests || !TESTS.test(f));
      if (!declared?.length) continue;
      // Several files may open a class. The one that is named for it has it.
      const named = declared.filter((f) => `/${f.replace(/_/g, "").toLowerCase()}`.endsWith(path));
      found = { files: named.length ? named : declared.length <= MAX_DECLARING ? declared : [] };
      break;
    }
  }
  if (!found && spaces.some((n) => n.folders.has(key) || n.spaces.has(name))) found = { files: [] };
  index.memo.set(memoKey, found);
  return found;
}

/**
 * What a constant in the code of a file is, or null when it is none of the tree and of no gem its project lists. One whose
 * first part is a module of the tree that does not have the next is unresolved.
 */
export function resolveRubyConstant(index: RubyIndex, file: string, name: string, nests: string[]): RubyResolved | null {
  const domain = domainOf(index, file);
  const tests = TESTS.test(file);
  const parts = name.split("::");
  for (const scope of index.words.has(squash(parts[0])) ? [...nests, ""] : []) {
    let full = scope ? `${scope}::${parts[0]}` : parts[0];
    let found = lookup(index, domain, tests, full);
    if (!found) continue;
    let files = found.files;
    for (const part of parts.slice(1)) {
      full = `${full}::${part}`;
      found = lookup(index, domain, tests, full);
      // A constant, a class it inherits or a method result of the last one found.
      if (!found) break;
      files = found.files.length ? found.files : files;
      if (!found.files.length) files = [];
    }
    const pkg = scope ? undefined : gemOf(index, file, parts);
    if (files.length) return { files, ...(pkg ? { pkg } : {}) };
    if (pkg) return { files: [], pkg };
    return { files: [], ...(!found ? { unresolved: true } : {}) };
  }
  const pkg = gemOf(index, file, parts);
  return pkg ? { files: [], pkg } : null;
}
