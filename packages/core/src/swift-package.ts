import type { SwiftManifest, SwiftScan, SwiftTargetDef } from "./swift.js";

/**
 * Which files of the tree a Swift import is: those of the target it names. Targets come from the Package.swift files of
 * the tree, with the folders the package manager gives them (Sources/Core for a target Core, Tests/CoreTests for a test
 * target) unless they say otherwise. The files of one target see each other without an import, so a type that a file names
 * and another file of its target declares counts as an import of that file. A file in no target, as in an Xcode project
 * without a package, has only the imports it writes. Pure.
 */

export interface SwiftTarget {
  /** The name an import gives it. */
  module: string;
  /** Its folder, which the rules judge an import of it by. */
  dir: string;
  /** The folder of its Package.swift. */
  root: string;
  files: string[];
  /** Its path is worked out in code, so that a target without files may have some after all. */
  hidden?: boolean;
  /** Files by the types, functions and values they declare outside any type. */
  declared: Map<string, string[]>;
  /** The types that declare a type of this name inside them. */
  nested: Map<string, Set<string>>;
}

export interface SwiftIndex {
  /** Targets by module name. */
  modules: Map<string, SwiftTarget[]>;
  targetOf: Map<string, SwiftTarget>;
  /** Package.swift files with a target that could not be read in full, with the line of the first. */
  unread: Array<{ file: string; line: number }>;
  /** Folders of those packages that no known target has, by name: an import of no known target may be one of them. */
  loose: Map<string, string>;
  looseFiles: Map<string, string[]>;
  /** Swift files in no target, other than Package.swift files. */
  outside: string[];
}

type SwiftFile = { file: string; scan: Pick<SwiftScan, "declares" | "nested"> };

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** A path from a folder, or null when it leads out of the repository. */
function join(dir: string, rel: string): string | null {
  if (rel.startsWith("/")) return null;
  const parts = dir ? dir.split("/") : [];
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg !== "..") parts.push(seg);
    else if (!parts.length) return null;
    else parts.pop();
  }
  return parts.join("/");
}

const SOURCE_DIRS = ["Sources", "Source", "src", "srcs"];
const DIRS: Record<SwiftTargetDef["kind"], string[]> = { target: SOURCE_DIRS, other: SOURCE_DIRS, test: ["Tests", ...SOURCE_DIRS], plugin: ["Plugins"] };

/** How an import writes the name of a target: what is no letter or digit becomes "_". */
const moduleName = (name: string) => name.replace(/[^\p{L}\p{N}_]/gu, "_");

export function swiftIndex(manifests: Array<{ path: string; manifest: SwiftManifest }>, files: SwiftFile[]): SwiftIndex {
  const index: SwiftIndex = { modules: new Map(), targetOf: new Map(), unread: [], loose: new Map(), looseFiles: new Map(), outside: [] };
  /** Folders with Swift files anywhere below them. */
  const folders = new Set<string>();
  for (const { file } of files) for (let d = dirOf(file); d && !folders.has(d); d = dirOf(d)) folders.add(d);

  /** Targets by the folder they take files from, which may be a single file. */
  const byDir = new Map<string, Array<{ target: SwiftTarget; exclude: string[] }>>();
  const roots = new Set<string>();
  const add = (target: SwiftTarget, def: SwiftTargetDef) => {
    const named = index.modules.get(target.module) ?? [];
    if (named.some((t) => t.root === target.root && t.dir === target.dir)) return;
    index.modules.set(target.module, [...named, target]);
    const under = (list: string[] = []) => list.map((p) => join(target.dir, p)).filter((p): p is string => p !== null);
    const exclude = under(def.exclude);
    for (const from of def.sources ? under(def.sources) : [target.dir]) byDir.set(from, [...(byDir.get(from) ?? []), { target, exclude }]);
  };
  for (const { path, manifest } of manifests) {
    const root = dirOf(path);
    roots.add(root);
    if (manifest.unread.length) index.unread.push({ file: path, line: manifest.unread[0] });
    const inRoot = (p: string) => (root ? `${root}/${p}` : p);
    const taken = new Set<string>();
    for (const def of manifest.targets) {
      let dir: string | null | undefined = def.path !== undefined ? join(root, def.path) : undefined;
      if (dir === null) continue;
      dir ??= DIRS[def.kind].map((d) => inRoot(`${d}/${def.name}`)).find((d) => folders.has(d));
      // A package with one target may keep its files in Sources itself.
      if (dir === undefined && manifest.targets.filter((t) => t.kind === def.kind).length === 1) dir = DIRS[def.kind].map(inRoot).find((d) => folders.has(d));
      dir ??= inRoot(`${DIRS[def.kind][0]}/${def.name}`);
      taken.add(dir);
      add({ module: moduleName(def.name), dir, root, ...(Object.hasOwn(def, "path") && def.path === undefined ? { hidden: true } : {}), files: [], declared: new Map(), nested: new Map() }, def);
    }
    // Where a target's name could not be read, the folders the package manager would look in stand for their targets.
    if (manifest.unread.length)
      for (const d of folders) {
        if (taken.has(d) || (root && !d.startsWith(`${root}/`))) continue;
        const parent = dirOf(d);
        const name = d.slice(d.lastIndexOf("/") + 1);
        if (![...DIRS.test, ...DIRS.plugin].some((x) => inRoot(x) === parent)) {
          const before = index.loose.get(moduleName(name));
          if (before === undefined || d.length < before.length) index.loose.set(moduleName(name), d);
          continue;
        }
        add({ module: moduleName(name), dir: d, root, files: [], declared: new Map(), nested: new Map() }, { name, kind: "target" });
      }
  }

  for (const { file, scan } of files) {
    let found: SwiftTarget | undefined;
    // The nearest folder of a target, in the package the file is in.
    for (let d = file; d !== undefined; d = d ? dirOf(d) : (undefined as never)) {
      found = byDir.get(d)?.find((x) => !x.exclude.some((e) => file === e || file.startsWith(`${e}/`)))?.target;
      if (found || (d !== file && roots.has(d))) break;
    }
    if (!found) {
      if (!/(?:^|\/)Package(?:@swift-[\d.]+)?\.swift$/.test(file)) index.outside.push(file);
      continue;
    }
    index.targetOf.set(file, found);
    found.files.push(file);
    for (const name of scan.declares) {
      const list = found.declared.get(name);
      if (list) list.push(file);
      else found.declared.set(name, [file]);
    }
    for (const n of scan.nested) {
      const dot = n.indexOf(".");
      const name = n.slice(dot + 1);
      const parents = found.nested.get(name);
      if (parents) parents.add(n.slice(0, dot));
      else found.nested.set(name, new Set([n.slice(0, dot)]));
    }
  }
  return index;
}

export interface SwiftResolved {
  files: string[];
  /** The folder of the target, when the import is of all its files. */
  dir?: string;
  pkg?: string;
  /** A target of the tree whose files could not be told. */
  hidden?: boolean;
}

/** What an import stands for in a file: the target's files, the files that declare the one thing it names, or a module from outside. */
export function resolveSwiftImport(index: SwiftIndex, file: string, imp: { module: string; symbol?: string }): SwiftResolved[] {
  const own = index.targetOf.get(file);
  const all = index.modules.get(imp.module) ?? [];
  const here = own ? all.filter((t) => t.root === own.root) : [];
  const targets = here.length ? here : all;
  if (!targets.length) {
    const dir = index.loose.get(imp.module);
    if (dir === undefined) return [{ files: [], pkg: imp.module }];
    let files = index.looseFiles.get(dir);
    if (!files) index.looseFiles.set(dir, (files = [...index.targetOf.keys(), ...index.outside].filter((f) => f.startsWith(`${dir}/`))));
    return file.startsWith(`${dir}/`) ? [] : [{ files, dir }];
  }
  return targets
    .filter((t) => t !== own)
    .map((t) => {
      // A target of C or of a binary has no Swift files: it is a module from outside as far as the code can tell.
      if (!t.files.length) return { files: [], pkg: imp.module, ...(t.hidden ? { hidden: true } : {}) };
      const declared = imp.symbol !== undefined ? t.declared.get(imp.symbol) : undefined;
      return declared ? { files: declared } : { files: t.files, dir: t.dir };
    });
}

/**
 * The files of its own target that a file uses by the types it names, itself perhaps among them. A type the file itself declares, or one declared in
 * a type that the file extends, is not another file's. `Core.Order` names a type of the module Core, the own one too.
 */
export function swiftTypeUses(index: SwiftIndex, file: string, scan: Pick<SwiftScan, "names" | "declares" | "locals" | "opens">): Array<{ name: string; line: number; files: string[] }> {
  const own = index.targetOf.get(file);
  if (!own) return [];
  const mine = new Set([...scan.declares, ...scan.locals]);
  const out: Array<{ name: string; line: number; files: string[] }> = [];
  for (const { name, line } of scan.names) {
    const dot = name.indexOf(".");
    if (dot !== -1 && name.slice(0, dot) !== own.module) continue;
    const type = name.slice(dot + 1);
    const files = own.declared.get(type);
    if (!files) continue;
    if (dot === -1) {
      if (mine.has(type)) continue;
      const parents = own.nested.get(type);
      if (parents && scan.opens.some((o) => parents.has(o))) continue;
    }
    if (files.length > 1 || files[0] !== file) out.push({ name, line, files });
  }
  return out;
}
