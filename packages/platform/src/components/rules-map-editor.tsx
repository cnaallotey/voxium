"use client";

import { useEffect, useMemo, useState } from "react";
import type { Architecture, Severity } from "@voxium/core";
import {
  allowImport,
  draftEdges,
  hasModule,
  forbidImport,
  importState,
  MAX_REASON,
  MAX_SPLIT_PATHS,
  moveModule,
  renameModule,
  splitModule,
  type ImportState,
  type MapEdge,
  type Step,
} from "@/lib/visual-edit";

interface Props {
  /** The rules on the default branch, which the draft starts from. */
  start: Architecture;
  /** The hash of those rules, so that the proposal is refused if they change meanwhile. */
  against: string;
  /** Where the proposal is sent. */
  action: string;
  /** Imports between modules at the last check, by the names the rules give them now. */
  edges: MapEdge[];
  /** Files of each module at the last check. */
  files: Record<string, number>;
  /** Where the browser keeps the draft for these rules, so that a refused proposal does not lose it. */
  keep: string;
  /** The last proposal from here was refused, so the draft it sent is picked up again. */
  refused: boolean;
}

/** A draft and what was done to make it, and the names the modules had at the last check under their names now. */
interface State {
  arch: Architecture;
  names: Record<string, string>;
  said: string[];
}

const ROW = 64;
const CARD = 54;
const GUTTER = 170;
/** Above this many imports between modules only the largest are drawn; all are counted in the panel. */
const MAX_ARCS = 200;

const STATE_WORDS: Record<ImportState["state"], string> = {
  same: "the same module",
  allowed: "allowed",
  layers: "forbidden by the layer order",
  rule: "forbidden by a rule",
};

/**
 * The rules as a map to change by hand: the layers top to bottom with the imports of the last check drawn between them,
 * red where the draft forbids them. Drag modules in, out of or along the layers, pick two modules to forbid or allow
 * imports between them, rename a module or split one. What comes out is a proposal, never a change to the branch.
 */
export function RulesMapEditor({ start, against, action, edges, files, keep, refused }: Props) {
  const first = (): State => ({ arch: start, names: Object.fromEntries(Object.keys(start.modules).map((m) => [m, m])), said: [] });
  const [now, setNow] = useState<State>(first);
  const [past, setPast] = useState<State[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ kind: "rename" | "split"; name: string } | null>(null);
  const [problem, setProblem] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);

  const [picked_up, setPickedUp] = useState(false);

  // A draft kept for these same rules is picked up again; the server checks whatever is sent.
  useEffect(() => {
    try {
      // After a refusal, the draft that was sent, once: a later visit to a page with an error must not bring it back.
      const sent = refused ? sessionStorage.getItem(`${keep}:sent`) : null;
      sessionStorage.removeItem(`${keep}:sent`);
      const kept = JSON.parse(sessionStorage.getItem(keep) ?? sent ?? "null") as State | null;
      if (kept && kept.arch && typeof kept.arch.modules === "object" && Array.isArray(kept.arch.layers) && Array.isArray(kept.arch.rules) && Array.isArray(kept.said) && kept.said.length) {
        setNow(kept);
        setPickedUp(true);
      }
    } catch {
      // Nothing kept, or storage is off.
    }
  }, [keep, refused]);
  useEffect(() => {
    try {
      if (now.said.length) sessionStorage.setItem(keep, JSON.stringify(now));
      else sessionStorage.removeItem(keep);
    } catch {
      // Storage is full or off: the draft lives as long as the page.
    }
  }, [keep, now]);

  const { arch } = now;
  const lines = useMemo(() => draftEdges(edges, now.names, arch), [edges, now.names, arch]);
  const outside = Object.keys(arch.modules).filter((m) => !arch.layers.includes(m));
  // The name each module had at the last check, for its count of files. A module split off has none yet.
  const origin = useMemo(() => new Map(Object.entries(now.names).map(([was, is]) => [is, was])), [now.names]);
  const chosen = picked.filter((m) => hasModule(arch, m));
  const changed = JSON.stringify(arch) !== JSON.stringify(start);

  /** Take a step: keep the draft before it to undo, or say why it cannot be taken. */
  const take = (step: Step, names?: Record<string, string>) => {
    if (!step.ok) {
      setProblem(step.why);
      return false;
    }
    setPast((p) => [...p, now]);
    setNow({ arch: step.arch, names: names ?? now.names, said: [...now.said, step.said] });
    setProblem("");
    return true;
  };
  const undo = () => {
    const last = past[past.length - 1];
    if (!last) return;
    setPast(past.slice(0, -1));
    setNow(last);
    setProblem("");
  };
  const reset = () => {
    setPast([]);
    setNow(first());
    setPicked([]);
    setEditing(null);
    setProblem("");
    setPickedUp(false);
  };

  const pick = (m: string) => {
    setProblem("");
    setPicked((p) => (p.includes(m) ? p.filter((x) => x !== m) : [...p, m].slice(-2)));
  };
  const rename = (from: string, to: string) => {
    const names = Object.fromEntries(Object.entries(now.names).map(([was, is]) => [was, is === from ? to.trim() : is]));
    if (take(renameModule(arch, from, to), names)) {
      setEditing(null);
      setPicked((p) => p.map((x) => (x === from ? to.trim() : x)));
    }
  };
  const drop = (target: string | "out" | "end") => {
    if (!dragging) return;
    const to = target === "out" ? null : target === "end" ? arch.layers.length : arch.layers.indexOf(target);
    if (to !== -1) take(moveModule(arch, dragging, to));
    setDragging(null);
    setOver(null);
  };
  const dragProps = (m: string) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      setDragging(m);
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", m);
    },
    onDragEnd: () => {
      setDragging(null);
      setOver(null);
    },
  });
  const dropProps = (target: string | "out" | "end") => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(target);
    },
    onDragLeave: () => setOver((o) => (o === target ? null : o)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      drop(target);
    },
  });

  const card = (m: string, place: number | null) => {
    const i = place ?? -1;
    return (
      <div className={`map-card${chosen.includes(m) ? " picked" : ""}${over === m && dragging !== m ? " over" : ""}${dragging === m ? " dragging" : ""}`} {...dragProps(m)} {...dropProps(m)}>
        <span className="board-grip" aria-hidden="true">⋮⋮</span>
        {place !== null && <span className="board-place">{place + 1}</span>}
        <button type="button" className="map-name" onClick={() => pick(m)} aria-pressed={chosen.includes(m)} title="Pick, then pick another module to see the imports between them">
          <code>{m}</code>
          <span className="muted small">{origin.has(m) ? `${Object.prototype.hasOwnProperty.call(files, origin.get(m)!) ? files[origin.get(m)!] : 0} files` : "new: its files are counted at the next check"}</span>
        </button>
        <span className="board-moves">
          {place !== null && (
            <>
              <button type="button" className="secondary" onClick={() => take(moveModule(arch, m, i - 1))} disabled={i === 0} aria-label={`Move ${m} up`}>↑</button>
              <button type="button" className="secondary" onClick={() => take(moveModule(arch, m, i + 1))} disabled={i === arch.layers.length - 1} aria-label={`Move ${m} down`}>↓</button>
            </>
          )}
          <button type="button" className="secondary" onClick={() => take(moveModule(arch, m, place === null ? arch.layers.length : null))} aria-label={place === null ? `Put ${m} in the layers` : `Take ${m} out of the layers`}>
            {place === null ? "Into layers" : "Out"}
          </button>
          <button type="button" className="secondary" onClick={() => setEditing({ kind: "rename", name: m })}>Rename</button>
          <button type="button" className="secondary" onClick={() => setEditing({ kind: "split", name: m })}>Split</button>
        </span>
      </div>
    );
  };

  const editor = editing && Object.prototype.hasOwnProperty.call(arch.modules, editing.name) ? <ModuleForm key={`${editing.kind}:${editing.name}`} kind={editing.kind} name={editing.name} paths={arch.modules[editing.name].paths} onCancel={() => setEditing(null)} onRename={rename} onSplit={(part, paths) => take(splitModule(arch, editing.name, part, paths)) && setEditing(null)} /> : null;

  return (
    <div className="map-editor">
      <div className="row">
        <p className="muted small">Drag a module along the layers, or out of them. The top may import from every layer below it. Pick two modules to forbid or allow imports between them.</p>
        <span className="board-moves">
          <button type="button" className="secondary" onClick={undo} disabled={!past.length}>Undo</button>
          <button type="button" className="secondary" onClick={reset} disabled={!changed && !past.length}>Start again</button>
        </span>
      </div>
      {picked_up && <p className="notice info">Picked up the draft you were working on. Start again to drop it.</p>}
      {problem && <p className="notice error" role="alert">{problem}</p>}
      {editor}
      <div className="map-layers">
        <ol className="map-list" style={{ minHeight: arch.layers.length * ROW }}>
          {arch.layers.map((m, i) => (
            <li key={m} style={{ height: CARD, marginBottom: ROW - CARD }}>{card(m, i)}</li>
          ))}
          <li className={`map-end${over === "end" ? " over" : ""}`} {...dropProps("end")} aria-hidden="true">Drop here for the bottom layer</li>
        </ol>
        <Arcs arch={arch} lines={lines} picked={chosen} />
      </div>
      <div className={`map-tray${over === "out" ? " over" : ""}`} {...dropProps("out")}>
        <h3 className="small">Outside the layers</h3>
        {outside.length ? (
          <ul className="map-list">{outside.map((m) => <li key={m}>{card(m, null)}</li>)}</ul>
        ) : (
          <p className="muted small">Every module is in the layers. Drop one here to take it out.</p>
        )}
      </div>
      {chosen.length === 2 && <Pair arch={arch} a={chosen[0]} b={chosen[1]} lines={lines} take={take} />}
      {chosen.length === 1 && <p className="muted small">Picked {chosen[0]}. Pick another module to see the imports between them.</p>}
      {now.said.length > 0 && (
        <details className="viz-table" open>
          <summary>What you changed ({now.said.length})</summary>
          <ol className="small">{now.said.map((s, i) => <li key={i}>{s}</li>)}</ol>
        </details>
      )}
      <p className="visually-hidden" aria-live="polite">{now.said[now.said.length - 1] ?? ""}</p>
      <form
        method="post"
        action={action}
        className="stack"
        onSubmit={() => {
          // Kept aside, so it is picked up only if the proposal is refused and not on the next visit after it is saved.
          try {
            sessionStorage.setItem(`${keep}:sent`, JSON.stringify(now));
            sessionStorage.removeItem(keep);
          } catch {
            // Storage is off.
          }
        }}
      >
        <input type="hidden" name="kind" value="architecture" />
        <input type="hidden" name="from" value="map" />
        <input type="hidden" name="against" value={against} />
        <input type="hidden" name="architecture" value={JSON.stringify(arch)} />
        <label>
          Short title
          <input type="text" name="title" required maxLength={200} />
        </label>
        <label>
          What should change
          <textarea name="summary" required maxLength={2000} rows={3} value={summary ?? now.said.join(" ").slice(0, 2000)} onChange={(e) => setSummary(e.target.value)} />
        </label>
        <label>
          Why
          <textarea name="rationale" required maxLength={4000} rows={3} />
        </label>
        <details className="viz-table">
          <summary>More options</summary>
          <label className="check">
            <input type="checkbox" name="acceptDebt" /> Accept the rule breaks these changes would add as known issues, so they don&apos;t block anyone
          </label>
        </details>
        <button type="submit" disabled={!changed}>Propose these changes</button>
        <p className="muted small">An Owner or Team Leader approves a proposal before it becomes a pull request. Nothing changes on your branch until that pull request is merged.</p>
      </form>
    </div>
  );
}

/** The imports of the last check between layers, as arcs on the right of the cards, red where the draft forbids them. */
function Arcs({ arch, lines, picked }: { arch: Architecture; lines: MapEdge[]; picked: string[] }) {
  const place = new Map(arch.layers.map((m, i) => [m, i]));
  const drawn = lines.filter((e) => place.has(e.from) && place.has(e.to)).sort((x, y) => y.imports - x.imports).slice(0, MAX_ARCS);
  const denied = arch.rules.flatMap((r) => (r.type === "deny_dependency" && place.has(r.from) && place.has(r.to) && !drawn.some((e) => e.from === r.from && e.to === r.to) ? [r] : []));
  const y = (m: string) => place.get(m)! * ROW + CARD / 2;
  const path = (from: string, to: string) => {
    // Upward imports reach further out, so that the two ways between two layers do not lie on each other.
    const reach = Math.min(GUTTER - 6, 18 + 16 * Math.abs(place.get(from)! - place.get(to)!) + (place.get(from)! > place.get(to)! ? 12 : 0));
    return `M 4 ${y(from)} C ${reach} ${y(from)}, ${reach} ${y(to)}, 4 ${y(to)}`;
  };
  const height = Math.max(arch.layers.length * ROW, ROW);
  return (
    <svg className="map-arcs" width={GUTTER} height={height} viewBox={`0 0 ${GUTTER} ${height}`} role="img" aria-label={`${drawn.length} imports between layers, ${drawn.filter((e) => importState(arch, e.from, e.to).state !== "allowed").length} of them forbidden`}>
      <defs>
        {["ok", "bad"].map((k) => (
          <marker key={k} id={`map-head-${k}`} viewBox="0 0 6 6" refX="5" refY="3" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M0 0 L6 3 L0 6 z" className={`head ${k}`} />
          </marker>
        ))}
      </defs>
      {denied.map((r) => (
        <path key={r.id} d={path(r.from, r.to)} className="arc denied" markerEnd="url(#map-head-bad)">
          <title>{`${r.from} → ${r.to}: forbidden by ${r.id}, no imports at the last check`}</title>
        </path>
      ))}
      {drawn.map((e) => {
        const state = importState(arch, e.from, e.to).state;
        const lit = picked.includes(e.from) && picked.includes(e.to);
        return (
          <path key={`${e.from}>${e.to}`} d={path(e.from, e.to)} className={`arc${state === "allowed" ? "" : " bad"}${lit ? " lit" : ""}`} strokeWidth={1 + Math.min(4, Math.log2(e.imports))} markerEnd={`url(#map-head-${state === "allowed" ? "ok" : "bad"})`}>
            <title>{`${e.from} → ${e.to}: ${e.imports} import${e.imports === 1 ? "" : "s"}, ${STATE_WORDS[state]}`}</title>
          </path>
        );
      })}
    </svg>
  );
}

/** Two picked modules: the imports each way, what the draft says of them, and forbidding or allowing them. */
function Pair({ arch, a, b, lines, take }: { arch: Architecture; a: string; b: string; lines: MapEdge[]; take: (s: Step) => boolean }) {
  return (
    <section className="map-pair" aria-label={`Imports between ${a} and ${b}`}>
      {[
        [a, b],
        [b, a],
      ].map(([from, to]) => (
        <Way key={`${from}>${to}`} arch={arch} from={from} to={to} imports={lines.find((e) => e.from === from && e.to === to)?.imports ?? 0} take={take} />
      ))}
    </section>
  );
}

function Way({ arch, from, to, imports, take }: { arch: Architecture; from: string; to: string; imports: number; take: (s: Step) => boolean }) {
  const [reason, setReason] = useState("");
  const [severity, setSeverity] = useState<Severity>("block");
  const state = importState(arch, from, to);
  const forbidden = state.state === "layers" || state.state === "rule";
  return (
    <div className="map-way">
      <p>
        <code>{from}</code> → <code>{to}</code>: {imports} import{imports === 1 ? "" : "s"} at the last check,{" "}
        <span className={`chip ${forbidden ? "bad" : "ok"}`}>{state.state === "rule" ? `forbidden by ${state.rules.join(", ")}` : STATE_WORDS[state.state]}</span>
      </p>
      {state.state === "rule" && (
        <button type="button" className="secondary" onClick={() => take(allowImport(arch, from, to))}>
          Allow imports from {from} into {to}
        </button>
      )}
      {state.state === "layers" && (
        <button type="button" className="secondary" onClick={() => take(moveModule(arch, from, arch.layers.indexOf(to)))}>
          Move {from} above {to}, which allows them
        </button>
      )}
      {state.state !== "rule" && (
        <div className="map-forbid">
          <label>
            Why forbid them
            <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={`${from} should not know about ${to}`} />
          </label>
          <select value={severity} onChange={(e) => setSeverity(e.target.value as Severity)} aria-label="Block or warn">
            <option value="block">Block</option>
            <option value="warn">Warn</option>
          </select>
          <button type="button" className="secondary" onClick={() => take(forbidImport(arch, from, to, reason, severity)) && setReason("")}>
            Forbid {from} → {to}
          </button>
        </div>
      )}
    </div>
  );
}

/** Renaming a module, or splitting a new module out of it with the paths of the files it takes. */
function ModuleForm({ kind, name, paths, onCancel, onRename, onSplit }: { kind: "rename" | "split"; name: string; paths: string[]; onCancel: () => void; onRename: (from: string, to: string) => void; onSplit: (part: string, paths: string[]) => void }) {
  const [value, setValue] = useState(kind === "rename" ? name : "");
  const [globs, setGlobs] = useState("");
  return (
    <div className="map-form card">
      <h3 className="small">{kind === "rename" ? `Rename ${name}` : `Split a module out of ${name}`}</h3>
      {kind === "split" && <p className="muted small">{name} holds {paths.join(", ")}. The new module takes the files of the paths you give, one a line, up to {MAX_SPLIT_PATHS}.</p>}
      <label>
        {kind === "rename" ? "New name" : "Name of the new module"}
        <input type="text" value={value} maxLength={64} onChange={(e) => setValue(e.target.value)} autoFocus />
      </label>
      {kind === "split" && (
        <label>
          Its paths
          <textarea rows={3} value={globs} onChange={(e) => setGlobs(e.target.value)} placeholder={paths[0]?.replace(/\*\*.*$/, "part/**")} />
        </label>
      )}
      <span className="board-moves">
        <button type="button" onClick={() => (kind === "rename" ? onRename(name, value) : onSplit(value, globs.split("\n")))}>
          {kind === "rename" ? "Rename" : "Split"}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      </span>
    </div>
  );
}
