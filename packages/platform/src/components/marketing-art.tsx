import { Icon, type IconName } from "./marketing";
import { Mark } from "./mark";
import { RuleScene, type RuleKind } from "./iso-scenes";

/*
 * Pictures for the marketing pages, drawn with HTML, CSS and SVG; the running dashboard is in product-mock.tsx. Every
 * number in them is example data and each one says so to screen readers.
 */

const TILES: Array<[IconName, string]> = [
  ["terminal", "CLI"],
  ["bot", "Agents"],
  ["branch", "Pull requests"],
  ["file", "AGENTS.md"],
  ["shield", "Approvals"],
  ["layers", "Layers"],
  ["chart", "Drift"],
  ["lock", "Protected files"],
  ["package", "Packages"],
];

/** Where each tile floats around the question, left side then right. */
const APP_SPOTS: Array<{ left?: string; right?: string; top: string }> = [
  { left: "6%", top: "2%" },
  { left: "17%", top: "26%" },
  { left: "4%", top: "52%" },
  { left: "15%", top: "78%" },
  { right: "6%", top: "0%" },
  { right: "18%", top: "22%" },
  { right: "5%", top: "46%" },
  { right: "17%", top: "70%" },
  { right: "3%", top: "86%" },
];

/** Where the rules reach, as tiles floating around an agent asking a question. */
export function TileField() {
  return (
    <div className="art-tiles">
      <ul className="mk-apps" aria-hidden="true">
        {TILES.map(([icon, label], i) => (
          <li key={label} style={{ ...APP_SPOTS[i], animationDelay: `${-i * 0.7}s` }}>
            <Icon name={icon} size={24} />
            <span>{label}</span>
          </li>
        ))}
      </ul>
      <div className="ask" role="img" aria-label="Example: an agent asks whether services/billing.ts may import ui/Button, and Voxium answers that rule LAYER01 blocks it and suggests an import instead">
        <p className="ask-q">
          Can <code>services/billing.ts</code> import <code>ui/Button</code>?<i className="caret" />
        </p>
        <div className="ask-a">
          <span className="chip bad">Blocked · LAYER01</span>
          <p>services sits below ui. Move the price formatting into services/pricing and import it from there.</p>
        </div>
        <div className="ask-foot">
          <span>
            <Icon name="plus" size={14} /> check_import · voxium mcp
          </span>
          <span className="ask-send">
            <Icon name="arrow" size={14} />
          </span>
        </div>
      </div>
    </div>
  );
}

const VERDICTS: Record<RuleKind, [string, "ok" | "bad"]> = {
  layers: ["Imports point down", "ok"],
  deny: ["DEP02 · checkout may not use admin", "bad"],
  external: ["EXT01 · pg only in data", "bad"],
  cycles: ["CYC01 · a cycle would close", "bad"],
  naming: ["NAME01 · components use PascalCase", "bad"],
  public: ["Import billing, not its insides", "ok"],
};

/** A small 3D scene of what each kind of rule catches, above its verdict. */
export function RuleMini({ kind }: { kind: RuleKind }) {
  const [text, tone] = VERDICTS[kind];
  return (
    <div className="mini" aria-hidden="true">
      <div className="mini-scene">
        <RuleScene kind={kind} />
        <p className={`mini-verdict ${tone}`}>
          {tone === "ok" && <Icon name="check" size={14} />} {text}
        </p>
      </div>
    </div>
  );
}

/** A pull request comment from Voxium, for the examples slider. */
export function PrComment({ rule, file, line, verdict, why, fix }: { rule: string; file: string; line: number; verdict: "bad" | "warn" | "ok"; why: string; fix: string }) {
  return (
    <div className="prc">
      <div className="prc-head">
        <span className="prc-av">
          <Mark size={14} />
        </span>
        <b>voxium</b>
        <span className="prc-bot">bot</span>
        <span className="prc-time">commented on {file}</span>
      </div>
      <div className="prc-body">
        <p>
          <span className={`chip ${verdict}`}>{rule}</span>
          <code>
            {file}:{line}
          </code>
        </p>
        <p>
          <b>Why:</b> {why}
        </p>
        <p>
          <b>Fix:</b> {fix}
        </p>
      </div>
    </div>
  );
}
