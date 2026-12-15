import { dartIndex, isDartPath, isPubspecPath, pubspecOf, resolveDart, type DartIndex } from "./dart.js";
import type { ImportScan } from "./imports.js";
import { isRubyConfigPath, isRubyPath, type RubyRequire } from "./ruby.js";
import { resolveRubyConstant, resolveRubyRequire, rubyIndex, type RubyIndex, type RubyResolved } from "./ruby-resolve.js";
import { isSwiftManifestPath, isSwiftPath, scanSwift } from "./swift.js";
import { resolveSwiftImport, swiftIndex, swiftTypeUses, type SwiftIndex } from "./swift-package.js";
import type { ImportEdge, OpaqueUse } from "./types.js";

/**
 * What Ruby, Swift and Dart files import, as edges of the graph. Each language's index of the tree is worked out once,
 * when the first file of it is read. With the config files of the commit a change started from, names resolve by those as
 * well, so a change to a pubspec.yaml, Package.swift or gemspec cannot hide an import.
 */

export const isLangPath = (p: string) => isRubyPath(p) || isSwiftPath(p) || isDartPath(p);
/** pubspec.yaml, Package.swift, Gemfile and *.gemspec: what the imports of these languages resolve by. */
export const isLangConfigPath = (p: string) => isPubspecPath(p) || isSwiftManifestPath(p) || isRubyConfigPath(p);
/** Whether two files are of one of these languages, both. */
export const sameLang = (a: string, b: string) => (isRubyPath(a) && isRubyPath(b)) || (isSwiftPath(a) && isSwiftPath(b)) || (isDartPath(a) && isDartPath(b));

/**
 * Edges of imports that are of several files each, as those of a Swift target. Past this many, an import has an edge to one
 * file in each folder, which is as good for modules made of folders.
 */
const MAX_TARGET_EDGES = 100_000;

export interface LangInput {
  /** The files of the tree, with their contents. */
  input: Readonly<Record<string, string>>;
  /** The source files of it. */
  files: string[];
  fileSet: ReadonlySet<string>;
  scanOf: (file: string) => ImportScan;
  /** Whether the tree has a path, read or not. */
  exists: (p: string) => boolean;
  before?: Readonly<Record<string, string>>;
}

export interface LangFound {
  edges: ImportEdge[];
  opaque: OpaqueUse[];
  unresolved: number;
  unparsed?: string;
}

const lazy = <T>(make: () => T) => {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
};

export class Languages {
  private readonly dart: () => DartIndex[];
  private readonly swift: () => SwiftIndex[];
  private readonly ruby: () => RubyIndex[];
  private manyEdges = 0;
  private readonly byFolder = new WeakMap<string[], string[]>();
  private swiftSeen = false;

  constructor(private readonly on: LangInput) {
    /** The files of a language that could be read, with what reading them found. */
    const read = <K extends "dart" | "swift" | "ruby">(is: (p: string) => boolean, key: K) =>
      on.files.flatMap((file) => {
        if (!is(file)) return [];
        const scan = on.scanOf(file);
        return scan.unparsed === undefined && scan[key] ? [{ file, scan: scan[key] as NonNullable<ImportScan[K]> }] : [];
      });
    const texts = (is: (p: string) => boolean, from: Readonly<Record<string, string>>) =>
      Object.keys(from).filter(is).sort().map((path) => ({ path, text: from[path] }));
    /** An index by the config files at hand, and one by those of the commit before when they differ. */
    const both = <T>(is: (p: string) => boolean, make: (configs: Array<{ path: string; text: string }>) => T): T[] => {
      const now = texts(is, on.input);
      const then = on.before ? texts(is, on.before) : [];
      const same = then.every((c) => Object.hasOwn(on.input, c.path) && on.input[c.path] === c.text);
      return same ? [make(now)] : [make(now), make(then)];
    };
    this.dart = lazy(() => {
      const files = read(isDartPath, "dart");
      return both(isPubspecPath, (c) => dartIndex(c, files));
    });
    this.swift = lazy(() => {
      const files = read(isSwiftPath, "swift");
      return both(isSwiftManifestPath, (c) =>
        swiftIndex(
          c.map(({ path, text }) => ({ path, manifest: scanSwift(text, path).manifest ?? { targets: [], unread: [] } })),
          files,
        ),
      );
    });
    this.ruby = lazy(() => {
      const files = read(isRubyPath, "ruby");
      return both(isRubyConfigPath, (c) => rubyIndex(c, files, on.fileSet, on.exists));
    });
  }

  /** What a file of these languages imports, or null for any other file. */
  of(file: string, scan: ImportScan, everyFile = false): LangFound | null {
    if (!scan.dart && !scan.swift && !scan.ruby) return null;
    const out: LangFound = { edges: [], opaque: scan.opaque.map((o) => ({ file, ...o })), unresolved: 0 };
    const seen = new Set<string>();
    const add = (r: { files: string[]; pkg?: string; dir?: string }, specifier: string, line: number) => {
      for (const to of everyFile ? r.files : this.within(r.files)) {
        if (to === file || seen.has(to)) continue;
        // An import of a whole target says more than the use of one type, and comes first.
        seen.add(to);
        out.edges.push({ from: file, to, specifier, line, ...(r.dir !== undefined ? { goPackage: r.dir } : {}) });
      }
      if (r.pkg && !seen.has(`\0${r.pkg}`)) {
        seen.add(`\0${r.pkg}`);
        out.edges.push({ from: file, pkg: r.pkg, specifier, line });
      }
    };
    /** What the config files at hand say, with the files that those before it lead to as well. */
    const addAll = (all: Array<{ files: string[]; pkg?: string; unresolved?: boolean; hidden?: boolean }>, specifier: string, line: number) => {
      for (const r of all) add(r, specifier, line);
      if (all.some((r) => r.files.length)) return;
      if (all[0].hidden) out.opaque.push({ file, line, kind: "require" });
      else if (all[0].unresolved) out.unresolved++;
    };
    if (scan.dart) {
      const indexes = this.dart();
      const own = pubspecOf(indexes[0], file);
      if (own && own.name === undefined) return { ...out, opaque: [], unparsed: `is below ${own.dir ? `${own.dir}/` : ""}pubspec.yaml, whose name cannot be read` };
      for (const imp of scan.dart.imports) addAll(indexes.map((x) => resolveDart(x, this.on.fileSet, this.on.exists, file, imp)), imp.uri, imp.line);
    } else if (scan.swift) {
      this.swiftSeen = true;
      const indexes = this.swift();
      for (const imp of scan.swift.imports)
        for (const x of indexes)
          for (const r of resolveSwiftImport(x, file, imp)) {
            if (r.hidden && !out.opaque.some((o) => o.line === imp.line)) out.opaque.push({ file, line: imp.line, kind: "computed" });
            add(r, imp.symbol !== undefined ? `${imp.module}.${imp.symbol}` : imp.module, imp.line);
          }
      for (const x of indexes) for (const u of swiftTypeUses(x, file, scan.swift)) add(u, u.name, u.line);
    } else if (scan.ruby) {
      const indexes = this.ruby();
      if (indexes.some((x) => x.tooMany.has(file))) return { ...out, opaque: [], unparsed: "adds folders to load from by more patterns than can be read" };
      for (const r of scan.ruby.requires) addAll(indexes.map((x) => resolveRubyRequire(x, file, r)), r.spec, r.line);
      for (const ref of scan.ruby.refs) {
        const nests = ref.nest < 0 ? [] : scan.ruby.nests[ref.nest];
        const all = indexes.map((x) => resolveRubyConstant(x, file, ref.name, nests)).filter((r): r is RubyResolved => r !== null);
        if (all.length) addAll(all, ref.name, ref.line);
      }
    }
    return out;
  }

  /** An import of several files with an edge to each, or to one in each folder once there are very many such edges. */
  private within(files: string[]): string[] {
    if (files.length < 2) return files;
    this.manyEdges += files.length;
    if (this.manyEdges <= MAX_TARGET_EDGES) return files;
    let few = this.byFolder.get(files);
    if (!few) {
      const dirs = new Map<string, string>();
      for (const f of files) {
        const dir = f.slice(0, f.lastIndexOf("/") + 1);
        if (!dirs.has(dir)) dirs.set(dir, f);
      }
      this.byFolder.set(files, (few = [...dirs.values()]));
    }
    return few;
  }

  /** What was left out, for the person who sets up the rules. */
  notes(): string[] {
    if (!this.swiftSeen) return [];
    const [index] = this.swift();
    const out = index.unread.map(({ file, line }) => `${file} works out a target in code on line ${line}, so folders of that package stand for the targets that could not be read`);
    if (index.outside.length)
      out.push(`${index.outside.length} Swift file(s) are in no target of a Package.swift, as in an Xcode project, so only the imports they write are checked and not what they use of each other, such as ${index.outside[0]}`);
    return out;
  }
}

/**
 * For check_import: what a name stands for in a Ruby, Swift or Dart file. For Dart an address (package:shop/data/orders.dart,
 * ../orders.dart), for Swift a module (Core) or one thing in it (Core.Order), for Ruby a constant (Billing::Invoice) or a
 * path that require takes. Null for other files, and for a path of the repository.
 */
export function langTarget(langs: Languages, file: string, target: string): { files: string[]; pkgs: string[]; dir?: string } | null {
  if (!isLangPath(file)) return null;
  const empty: ImportScan = { imports: [], many: [], opaque: [] };
  let scan: ImportScan;
  if (isDartPath(file)) scan = { ...empty, dart: { imports: [{ uri: target, kind: "import", line: 0 }] } };
  else if (isSwiftPath(file)) {
    const [module, symbol] = target.split(".");
    scan = { ...empty, swift: { imports: [{ module, ...(symbol ? { symbol } : {}), line: 0 }], declares: [], nested: [], opens: [], locals: [], names: [{ name: target, line: 0 }] } };
  } else {
    const constant = /^(?:::)?\p{Lu}[\p{L}\p{N}_:]*$/u.test(target);
    const path: RubyRequire = { at: /^\.\.?\//.test(target) ? "cwd" : "load", path: target, spec: target, line: 0 };
    scan = { ...empty, ruby: { requires: constant ? [] : [path], refs: constant ? [{ name: target.replace(/^::/, ""), nest: 0, line: 0 }] : [], nests: [[]], declares: [], spaces: [], roots: [] } };
  }
  const found = langs.of(file, scan, true);
  if (!found) return null;
  const files = found.edges.flatMap((e) => (e.to ? [e.to] : []));
  const dir = found.edges.find((e) => e.goPackage !== undefined)?.goPackage;
  return { files, pkgs: files.length ? [] : found.edges.flatMap((e) => (e.pkg ? [e.pkg] : [])), ...(dir !== undefined ? { dir } : {}) };
}
