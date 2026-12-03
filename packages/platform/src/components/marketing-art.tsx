import type { ReactNode } from "react";
import { Icon, type IconName } from "./marketing";
import { Mark } from "./mark";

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

/** Small interfaces that show what each kind of rule catches. */
export function RuleMini({ kind }: { kind: "layers" | "deny" | "external" | "cycles" | "naming" | "public" }) {
  let body: ReactNode;
  switch (kind) {
    case "layers":
      body = (
        <div className="mini-layers">
          {["ui", "services", "data"].map((l, i) => (
            <div key={l} className={i === 1 ? "on" : ""}>
              <b>{l}</b>
              <span>{["412", "236", "118"][i]} files</span>
            </div>
          ))}
          <p className="mini-verdict ok">
            <Icon name="check" size={14} /> Imports point down
          </p>
        </div>
      );
      break;
    case "deny":
      body = (
        <div className="mini-deny">
          <span className="node">checkout</span>
          <span className="link">
            <Icon name="x" size={16} />
          </span>
          <span className="node">admin</span>
          <p className="mini-verdict bad">DEP02 · checkout may not use admin</p>
        </div>
      );
      break;
    case "external":
      body = (
        <div className="mini-ext">
          <div>
            <code>import {"{ Pool }"} from "pg"</code>
            <span className="chip ok">data</span>
          </div>
          <div>
            <code>import {"{ Pool }"} from "pg"</code>
            <span className="chip bad">ui</span>
          </div>
          <p className="mini-verdict bad">EXT01 · pg only in data</p>
        </div>
      );
      break;
    case "cycles":
      body = (
        <div className="mini-cycle">
          <svg viewBox="0 0 160 110" aria-hidden="true">
            <circle cx="40" cy="30" r="5" />
            <circle cx="120" cy="30" r="5" />
            <circle cx="80" cy="90" r="5" />
            <path d="M47 30 H113" />
            <path d="M117 37 L84 84" />
            <path className="bad" d="M76 84 L43 37" />
          </svg>
          <span className="lbl l1">orders</span>
          <span className="lbl l2">billing</span>
          <span className="lbl l3">users</span>
          <p className="mini-verdict bad">CYC01 · a cycle would close</p>
        </div>
      );
      break;
    case "naming":
      body = (
        <div className="mini-files">
          <span>
            <Icon name="file" size={14} /> UserCard.tsx <em className="ok">pascal</em>
          </span>
          <span>
            <Icon name="file" size={14} /> OrderList.tsx <em className="ok">pascal</em>
          </span>
          <span className="bad">
            <Icon name="file" size={14} /> user_menu.tsx <em>snake</em>
          </span>
          <p className="mini-verdict bad">NAME01 · components use PascalCase</p>
        </div>
      );
      break;
    case "public":
      body = (
        <div className="mini-api">
          <div className="pkg">
            <b>billing</b>
            <span className="entry">index.ts</span>
            <span>internal/tax.ts</span>
            <span>internal/rates.ts</span>
          </div>
          <p className="mini-verdict ok">
            <Icon name="check" size={14} /> Import billing, not its insides
          </p>
        </div>
      );
      break;
  }
  return (
    <div className="mini" aria-hidden="true">
      {body}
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
