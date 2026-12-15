/**
 * Nuxt's auto imports, as edges of the graph. Nuxt registers the components of `components/` by a name made from their
 * path, and imports the exports of `composables/`, `utils/` and `shared/` (and `server/utils` for the server) wherever
 * code uses their names without declaring them. Without these edges, a page could use any component or composable
 * without an import that the rules see.
 *
 * Read as Nuxt does by default, for every folder with a nuxt.config file and the layers in its `layers/` folder, with
 * and without the `app/` source folder of Nuxt 4. Folders that nuxt.config sets itself are not read: a note says so.
 */
import { parseCode, type Node } from "./parse.js";
import type { ImportScan } from "./imports.js";
import type { ImportEdge, UnparsedFile } from "./types.js";

const CONFIG = /(?:^|\/)nuxt\.config\.[cm]?[jt]s$/;
/** Components may be any of these. */
const COMPONENT = /\.(?:vue|[cm]?[jt]sx?)$/;
/** Composables and utils. */
const MODULE = /\.(?:[cm]?[jt]sx?)$/;
/** Keys of nuxt.config that change where auto imports come from. */
const SETS_DIRS = /\b(?:components|imports|dir|srcDir|extends|modules)\s*:/;
/** Exports followed through `export * from`, at most this deep. */
const MAX_REEXPORT = 4;

/** The elements a Vue template has that are no components: those of HTML, SVG and MathML, as Vue tells them apart. */
const NATIVE = new Set(
  (
    "html,body,base,head,link,meta,style,title,address,article,aside,footer,header,hgroup,h1,h2,h3,h4,h5,h6,nav,section,div,dd,dl,dt,figcaption,figure,picture,hr,img,li,main,ol,p,pre,ul,a,b,abbr,bdi,bdo,br,cite,code,data,dfn,em,i,kbd,mark,q,rp,rt,ruby,s,samp,small,span,strong,sub,sup,time,u,var,wbr,area,audio,map,track,video,embed,object,param,source,canvas,script,noscript,del,ins,caption,col,colgroup,table,thead,tbody,td,th,tr,button,datalist,fieldset,form,input,label,legend,meter,optgroup,option,output,progress,select,textarea,details,dialog,menu,summary,template,blockquote,iframe,tfoot,search,slot," +
    "svg,animate,animateMotion,animateTransform,circle,clipPath,color-profile,defs,desc,discard,ellipse,feBlend,feColorMatrix,feComponentTransfer,feComposite,feConvolveMatrix,feDiffuseLighting,feDisplacementMap,feDistantLight,feDropShadow,feFlood,feFuncA,feFuncB,feFuncG,feFuncR,feGaussianBlur,feImage,feMerge,feMergeNode,feMorphology,feOffset,fePointLight,feSpecularLighting,feSpotLight,feTile,feTurbulence,filter,foreignObject,g,hatch,hatchpath,image,line,linearGradient,marker,mask,mesh,meshgradient,meshpatch,meshrow,metadata,mpath,path,pattern,polygon,polyline,radialGradient,rect,set,solidcolor,stop,switch,symbol,text,textPath,tspan,unknown,use,view," +
    "annotation,annotation-xml,maction,maligngroup,malignmark,math,menclose,merror,mfenced,mfrac,mfraction,mglyph,mi,mlabeledtr,mlongdiv,mmultiscripts,mn,mo,mover,mpadded,mphantom,mprescripts,mroot,mrow,ms,mscarries,mscarry,msgroup,msline,mspace,msqrt,msrow,mstack,mstyle,msub,msubsup,msup,mtable,mtd,mtext,mtr,munder,munderover,none,semantics," +
    "component,transition,transition-group,keep-alive,teleport,suspense,Transition,TransitionGroup,KeepAlive,Teleport,Suspense"
  ).split(","),
);

/** Words of a name, as Nuxt splits them (scule's splitByCase): at "-", "_", "/", "." and where the case changes. */
export function splitByCase(text: string): string[] {
  const parts: string[] = [];
  if (!text) return parts;
  let buffer = "";
  let upperBefore: boolean | undefined;
  let splitterBefore: boolean | undefined;
  const upper = (c: string) => (/\d/.test(c) ? undefined : c !== c.toLowerCase());
  for (const c of text) {
    if ("-_/.".includes(c)) {
      parts.push(buffer);
      buffer = "";
      upperBefore = undefined;
      continue;
    }
    const isUpper = upper(c);
    if (splitterBefore === false) {
      if (upperBefore === false && isUpper === true) {
        parts.push(buffer);
        buffer = c;
        upperBefore = isUpper;
        continue;
      }
      if (upperBefore === true && isUpper === false && buffer.length > 1) {
        const last = buffer.at(-1)!;
        parts.push(buffer.slice(0, -1));
        buffer = last + c;
        upperBefore = isUpper;
        continue;
      }
    }
    buffer += c;
    upperBefore = isUpper;
    splitterBefore = false;
  }
  parts.push(buffer);
  return parts;
}

const upperFirst = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
export const pascalCase = (parts: string[] | string) => (Array.isArray(parts) ? parts : splitByCase(parts)).map(upperFirst).join("");
const camelCase = (text: string) => {
  const p = pascalCase(text);
  return p ? p[0].toLowerCase() + p.slice(1) : p;
};

/** The words of a component's name: its folders, then its file name, without folders that the file name repeats. */
function nameSegments(fileName: string, prefixParts: string[]): string[] {
  const fileParts = splitByCase(fileName);
  const content = fileParts.join("/").toLowerCase();
  const nameParts = prefixParts.flatMap((p) => splitByCase(p));
  const matched: string[] = [];
  for (let i = prefixParts.length - 1; i >= 0; i--) {
    matched.unshift(...splitByCase(prefixParts[i]).map((p) => p.toLowerCase()));
    const suffix = matched.join("/");
    if (content === suffix || content.startsWith(`${suffix}/`) || (prefixParts[i].toLowerCase() === content && prefixParts[i + 1] && prefixParts[i] === prefixParts[i + 1])) {
      nameParts.length = i;
    }
  }
  return [...nameParts, ...fileParts];
}

/** The name Nuxt gives the component in a file, below a folder of components. */
export function componentName(dir: string, file: string): string {
  const slash = file.lastIndexOf("/");
  let fileName = file.slice(slash + 1).replace(/\.[^.]+$/, "");
  fileName = fileName.replace(/(\.(client|server))?(\.global|\.island)*$/, "");
  if (fileName.toLowerCase() === "index") fileName = "";
  const folder = file.slice(dir.length + 1, Math.max(dir.length + 1, slash));
  return pascalCase(nameSegments(fileName.replace(/["']/g, ""), splitByCase(folder))).replace(/["']/g, "");
}

/** The component an element of a template stands for, by Nuxt's name for it, or null for an element of HTML. */
function componentsOf(tag: string): string[] {
  // As Vue tells them, by the name as it is written: <Button> is a component, <button> is not.
  if (NATIVE.has(tag)) return [];
  const out = [pascalCase(tag)];
  const lazy = /^lazy-?/i.exec(tag);
  if (lazy && tag.length > lazy[0].length) out.push(pascalCase(tag.slice(lazy[0].length)));
  return out;
}

/**
 * The names a module exports, as Nuxt's auto imports take them: a default export by the file's name. Each file is read
 * once, whatever re-exports it, and a file that re-exports itself adds nothing more.
 */
function exportsOf(file: string, code: string, read: (path: string) => string | undefined, memo: Map<string, string[]>, depth = 0): string[] {
  const known = memo.get(file);
  if (known) return known;
  memo.set(file, []);
  const found = exportsIn(file, code, read, memo, depth);
  memo.set(file, found);
  return found;
}

function exportsIn(file: string, code: string, read: (path: string) => string | undefined, memo: Map<string, string[]>, depth: number): string[] {
  const ts = /\.[cm]?tsx?$/.test(file);
  const { programs } = parseCode(code, { ts, jsx: /x$/.test(file) });
  if (!programs.length) return [];
  const out: string[] = [];
  const base = file.slice(file.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
  const name = base === "index" ? file.split("/").at(-2) ?? base : base;
  for (const node of programs[0].body as Node[]) {
    if (node.exportKind === "type") continue;
    if (node.type === "ExportDefaultDeclaration") out.push(camelCase(name));
    else if (node.type === "ExportNamedDeclaration") {
      const d = node.declaration;
      // Types are not imported; enums are values, and unimport exports them.
      if (d?.id?.name && (d.type === "TSEnumDeclaration" || !/^TS|Declare/.test(d.type)) && !d.declare) out.push(d.id.name);
      if (d?.type === "VariableDeclaration" && !d.declare) for (const v of d.declarations) out.push(...patternNames(v.id));
      for (const s of node.specifiers ?? []) {
        if (s.exportKind === "type") continue;
        const exported = s.exported?.name ?? s.exported?.value;
        if (typeof exported === "string" && exported !== "default") out.push(exported);
      }
    } else if (node.type === "ExportAllDeclaration" && !node.exported && depth < MAX_REEXPORT && typeof node.source?.value === "string" && node.source.value.startsWith(".")) {
      // export * from "./x": what that file exports, when it is in the tree.
      const dir = file.slice(0, file.lastIndexOf("/"));
      const target = joinPath(dir, node.source.value);
      for (const candidate of [target, ...[".ts", ".js", ".mts", ".mjs", "/index.ts", "/index.js"].map((e) => target.replace(/\.[cm]?js$/, "") + e)]) {
        const text = read(candidate);
        if (text === undefined) continue;
        out.push(...exportsOf(candidate, text, read, memo, depth + 1));
        break;
      }
    }
  }
  return out;
}

function patternNames(node: Node | null | undefined): string[] {
  if (!node) return [];
  if (node.type === "Identifier") return [node.name];
  if (node.type === "ObjectPattern") return node.properties.flatMap((p: Node) => patternNames(p.type === "RestElement" ? p.argument : p.value));
  if (node.type === "ArrayPattern") return node.elements.flatMap((e: Node | null) => patternNames(e));
  if (node.type === "AssignmentPattern") return patternNames(node.left);
  if (node.type === "RestElement") return patternNames(node.argument);
  return [];
}

function joinPath(dir: string, rel: string): string {
  const out: string[] = dir ? dir.split("/") : [];
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

type Registry = Map<string, string[]>;

function register(into: Registry, name: string, file: string): void {
  const list = into.get(name);
  if (!list) into.set(name, [file]);
  else if (!list.includes(file)) list.push(file);
}

/** The files directly in a folder, and the index of each folder in it, as Nuxt scans composables and utils. */
function moduleFiles(files: string[], dir: string): string[] {
  return files.filter((f) => {
    if (!f.startsWith(`${dir}/`) || !MODULE.test(f)) return false;
    const rest = f.slice(dir.length + 1).split("/");
    return rest.length === 1 || (rest.length === 2 && /^index\.[cm]?[jt]sx?$/.test(rest[1]));
  });
}

/** resolveComponent("Name"), which Nuxt turns into an import of that component. */
const RESOLVE_COMPONENT = /\bresolveComponent\s*\(\s*(['"`])([\w-]{1,200})\1/g;
/** is="vue:Name", which Vue compiles to resolveComponent. */
const IS_VUE = /\bis\s*=\s*(['"])vue:([\w-]{1,200})\1/g;
/** Imports of Nuxt's virtual modules of the auto imports, by name or all of them. */
const VIRTUAL = /\b(?:import|export)\s+(?:type\s+)?(\{[^}]{0,5000}\}|\*\s*as\s+[\w$]+)\s*from\s*(['"])#(components|imports)\2/g;
/** A template in another language than HTML, such as pug, whose elements are not read. */
const OTHER_TEMPLATE = /<template\b[^>]{0,500}?\slang\s*=\s*["']?(?!html\b)[\w-]+/i;

const lineAt = (text: string, pos: number) => text.slice(0, pos).split("\n").length;

/** Edges for the auto imports of every Nuxt app in the tree, notes on what is not read, and files that cannot be read. */
export function nuxtEdges(
  input: Record<string, string>,
  files: string[],
  scanOf: (file: string) => ImportScan,
): { edges: ImportEdge[]; notes: string[]; unparsed: UnparsedFile[] } {
  const edges: ImportEdge[] = [];
  const notes: string[] = [];
  const unparsed: UnparsedFile[] = [];
  const configs = files.filter((f) => CONFIG.test(f));
  if (!configs.length) return { edges, notes, unparsed };
  const dirOf = (f: string) => f.slice(0, Math.max(0, f.lastIndexOf("/")));
  const configDirs = new Set(configs.map(dirOf));
  // A folder of layers/ is a layer of the app above it, also when it has a nuxt.config of its own.
  const layerOf = (dir: string): string | null => {
    const m = /^(?:(.*)\/)?layers\/[^/]+$/.exec(dir);
    return m && configDirs.has(m[1] ?? "") ? (m[1] ?? "") : null;
  };
  // The deepest root first, so that each file belongs to the app nearest to it.
  const roots = [...configDirs].filter((d) => layerOf(d) === null).sort((a, b) => b.length - a.length);
  const under = (dir: string, f: string) => !dir || f.startsWith(`${dir}/`);
  const read = (p: string) => (Object.hasOwn(input, p) ? input[p] : undefined);
  const memo = new Map<string, string[]>();
  const mineOf = new Map<string, string[]>(roots.map((r) => [r, []]));
  for (const f of files) {
    const root = roots.find((r) => under(r, f));
    if (root !== undefined) mineOf.get(root)!.push(f);
  }
  for (const root of roots) {
    const prefix = root ? `${root}/` : "";
    const mine = mineOf.get(root)!;
    for (const config of configs.filter((c) => dirOf(c) === root || layerOf(dirOf(c)) === root)) {
      if (SETS_DIRS.test(read(config) ?? "")) {
        notes.push(`${config} sets where Nuxt finds components or auto imports, which is not read: only the default folders count as auto imported`);
      }
    }
    // Nuxt takes each folder in layers/ for a layer of the app, with folders of its own. Each file is looked at once,
    // in the layer it is in.
    const byBase = new Map<string, string[]>([[root, []]]);
    const baseOf = new Map<string, string>();
    for (const f of mine) {
      let base = root;
      if (f.startsWith(`${prefix}layers/`)) {
        const rest = f.slice(prefix.length + "layers/".length);
        if (rest.indexOf("/") > 0) base = `${prefix}layers/${rest.slice(0, rest.indexOf("/"))}`;
      }
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base)!.push(f);
      baseOf.set(f, base);
    }
    const join = (base: string, dir: string) => (base ? `${base}/${dir}` : dir);
    const components: Registry = new Map();
    const app: Registry = new Map();
    const server: Registry = new Map();
    const shared: Registry = new Map();
    for (const [base, here] of byBase) {
      for (const src of [base, join(base, "app")]) {
        const dir = join(src, "components");
        const special = [join(dir, "islands"), join(dir, "global")];
        for (const f of here) {
          if (!f.startsWith(`${dir}/`) || !COMPONENT.test(f)) continue;
          const d = special.find((s) => f.startsWith(`${s}/`)) ?? dir;
          register(components, componentName(d, f), f);
        }
        for (const d of ["composables", "utils"]) {
          for (const f of moduleFiles(here, join(src, d))) for (const name of exportsOf(f, input[f], read, memo)) register(app, name, f);
        }
      }
      for (const d of ["shared/utils", "shared/types"]) for (const f of moduleFiles(here, join(base, d))) for (const name of exportsOf(f, input[f], read, memo)) register(shared, name, f);
      for (const f of moduleFiles(here, join(base, "server/utils"))) for (const name of exportsOf(f, input[f], read, memo)) register(server, name, f);
    }
    for (const file of mine) {
      // Nuxt's transform runs on Vue and script files of the app, not on its config.
      if (CONFIG.test(file) || !COMPONENT.test(file)) continue;
      const scan = scanOf(file);
      if (scan.unparsed !== undefined) continue;
      const text = input[file] ?? "";
      if (file.endsWith(".vue") && OTHER_TEMPLATE.test(text)) {
        unparsed.push({ file, reason: "has a template in a language that is not read, so the components Nuxt imports for it are not known" });
        continue;
      }
      const seen = new Set<string>();
      const add = (targets: Iterable<string> | undefined, specifier: string, line: number) => {
        for (const to of targets ?? []) {
          if (to === file || seen.has(to)) continue;
          seen.add(to);
          edges.push({ from: file, to, specifier, line });
        }
      };
      // The server of the layer the file is in.
      const onServer = under(join(baseOf.get(file)!, "server"), file);
      const values = onServer ? server : app;
      for (const { name, line } of scan.names ?? []) {
        add(shared.get(name), name, line);
        add(values.get(name), name, line);
      }
      for (const { name, line } of scan.tags ?? []) for (const c of componentsOf(name)) add(components.get(c), `<${name}>`, line);
      for (const re of [RESOLVE_COMPONENT, IS_VUE]) {
        for (const m of text.matchAll(re)) for (const c of componentsOf(m[2])) add(components.get(c), `<${m[2]}>`, lineAt(text, m.index));
      }
      for (const m of text.matchAll(VIRTUAL)) {
        const line = lineAt(text, m.index);
        const from = m[3] === "components" ? [components] : [shared, values];
        if (m[1].startsWith("*")) {
          // Every one of them.
          for (const r of from) for (const [name, targets] of r) add(targets, `#${m[3]}:${name}`, line);
          continue;
        }
        for (const part of m[1].slice(1, -1).split(",")) {
          const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim();
          if (!name) continue;
          for (const r of from) for (const c of m[3] === "components" ? componentsOf(name) : [name]) add(r.get(c), `#${m[3]}:${name}`, line);
        }
      }
    }
  }
  return { edges, notes, unparsed };
}
