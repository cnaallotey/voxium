/**
 * The layer order in words, for the hover and the "Show the layer order" quick fix. No VS Code here.
 */
import { assignModules, type Architecture } from "@voxium/core";

export interface LayerOrder {
  /** The layers top to bottom, as "cli > platform > core". */
  order: string;
  /** The module of the file asked about, or null when it is in none. */
  module: string | null;
  /** Modules the file may import, by the layer rule: its own and those below it. Empty when the rule does not limit it. */
  mayImport: string[];
  /** Modules the file must not import: those above it in the layers, and those a deny_dependency rule forbids. */
  mustNotImport: Array<{ module: string; rule: string }>;
  /** Plain text, for a message box. */
  text: string;
  /** Markdown, for a hover. */
  markdown: string;
}

const code = (s: string) => `\`${s}\``;

export function moduleOf(arch: Architecture, file: string): string | null {
  return assignModules(arch, [file]).get(file) ?? null;
}

export function layerOrder(arch: Architecture, file?: string): LayerOrder {
  const layersRule = arch.rules.find((r) => r.type === "layers");
  const layers = arch.layers ?? [];
  const order = layers.join(" > ");
  const mod = file === undefined ? null : moduleOf(arch, file);
  const at = mod === null ? -1 : layers.indexOf(mod);
  const limited = !!layersRule && at >= 0;
  const mayImport = limited ? layers.slice(at) : [];
  const mustNotImport: LayerOrder["mustNotImport"] = limited ? layers.slice(0, at).map((m) => ({ module: m, rule: layersRule!.id })) : [];
  if (mod !== null) {
    for (const r of arch.rules) {
      if (r.type !== "deny_dependency" || r.from !== mod || mustNotImport.some((x) => x.module === r.to)) continue;
      mustNotImport.push({ module: r.to, rule: r.id });
    }
  }

  const text: string[] = [];
  const md: string[] = [];
  if (layers.length && layersRule) {
    text.push(`Layers, top to bottom: ${order}.`, `A module may import itself and any module below it, never one above (${layersRule.id}).`);
    md.push(`**Voxium layers**, top to bottom: ${layers.map(code).join(" › ")}`, "", `A module may import itself and any module below it, never one above (${code(layersRule.id)}).`);
    if (layersRule.rationale) {
      text.push(`Why: ${layersRule.rationale}`);
      md.push("", `*Why:* ${layersRule.rationale}`);
    }
  } else {
    text.push("This architecture has no layer rule, so no layer order limits imports.");
    md.push("This architecture has no layer rule, so no layer order limits imports.");
  }

  if (file !== undefined) {
    md.push("");
    if (mod === null) {
      const line = "This file is in no module, so the module rules do not apply to it. An import that leads through it is judged by where it leads.";
      text.push(line);
      md.push(line);
    } else {
      const may = mayImport.length ? ` It may import ${mayImport.join(", ")}.` : at < 0 && layersRule ? ` ${mod} is in no layer, so the layer rule does not limit it.` : "";
      const mayMd = mayImport.length ? ` It may import ${mayImport.map(code).join(", ")}.` : at < 0 && layersRule ? ` ${code(mod)} is in no layer, so the layer rule does not limit it.` : "";
      const not = mustNotImport.length ? ` It must not import ${mustNotImport.map((x) => `${x.module} (${x.rule})`).join(", ")}.` : "";
      const notMd = mustNotImport.length ? ` It must not import ${mustNotImport.map((x) => `${code(x.module)} (${x.rule})`).join(", ")}.` : "";
      text.push(`This file is in ${mod}.${may}${not}`);
      md.push(`This file is in ${code(mod)}.${mayMd}${notMd}`);
    }
  }
  return { order, module: mod, mayImport, mustNotImport, text: text.join("\n"), markdown: md.join("\n") };
}
