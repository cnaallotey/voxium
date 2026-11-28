import type { ReactNode } from "react";
import { Icon, type IconName } from "./marketing";
import { Mark } from "./mark";

/*
 * Pictures for the marketing pages, drawn with HTML, CSS and SVG. Every number in them is example data and each one says
 * so to screen readers.
 */

const DEBT = [31, 29, 28, 27, 24, 24, 22, 20, 19, 17, 15, 14, 12, 11, 10, 9];
const CHECKS = [42, 55, 38, 61, 70, 52, 66, 81, 74, 90, 68, 85, 96, 88, 79, 102, 94, 110];

function Spark({ values, w = 220, h = 64 }: { values: number[]; w?: number; h?: number }) {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 6 - ((v - min) / (max - min || 1)) * (h - 12)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="sparkFill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w},${h} L0,${h} Z`} fill="url(#sparkFill)" />
      <path d={line} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The hero picture: the Voxium dashboard of an example repository. */
export function ProductMock() {
  return (
    <div className="pm" role="img" aria-label="Example of the Voxium dashboard: checks this week, blocked imports, accepted debt going down, a layer diagram and live pull request checks">
      <div className="pm-top">
        <span className="pm-brand">
          <Mark size={16} /> Voxium
        </span>
        <span className="pm-tabs">
          <b>Overview</b>
          <span>Checks</span>
          <span>Drift</span>
          <span>Diagram</span>
          <span>Proposals</span>
        </span>
        <span className="pm-user">
          <i />
          acme
        </span>
      </div>
      <div className="pm-body">
        <aside className="pm-side">
          <p>Repositories</p>
          <span className="on">
            <Icon name="branch" size={14} /> acme/shop <em>3</em>
          </span>
          <span>
            <Icon name="branch" size={14} /> acme/api
          </span>
          <span>
            <Icon name="branch" size={14} /> acme/web
          </span>
          <span>
            <Icon name="branch" size={14} /> acme/mobile
          </span>
          <p>Organization</p>
          <span>
            <Icon name="shield" size={14} /> Rule set v12
          </span>
          <span>
            <Icon name="file" size={14} /> Audit log
          </span>
        </aside>
        <div className="pm-main">
          <div className="pm-title">
            <div>
              <h4>Architecture overview</h4>
              <p>acme/shop · main · rules v34</p>
            </div>
            <span className="pm-pill">
              <i /> voxium/rules required
            </span>
          </div>
          <div className="pm-kpis">
            <div className="pm-card">
              <p>Checks this week</p>
              <strong>1,284</strong>
              <small>
                <Icon name="arrowUpRight" size={12} /> 18% vs last week
              </small>
              <Spark values={CHECKS} />
            </div>
            <div className="pm-card">
              <p>Imports blocked</p>
              <strong>37</strong>
              <small>before they reached main</small>
              <div className="pm-bars" aria-hidden="true">
                {[4, 7, 3, 9, 6, 2, 8, 5, 6, 3, 7, 4].map((v, i) => (
                  <i key={i} style={{ height: `${v * 10}%` }} />
                ))}
              </div>
            </div>
            <div className="pm-card hot">
              <p>Accepted debt</p>
              <strong>9</strong>
              <small>down from 31 in 16 merges</small>
              <Spark values={DEBT} />
            </div>
            <div className="pm-card glass">
              <p>Waiting for you</p>
              <strong>3</strong>
              <small>rule changes to approve</small>
              <span className="pm-go">
                <Icon name="arrow" size={14} />
              </span>
            </div>
          </div>
          <div className="pm-row">
            <div className="pm-card pm-flow">
              <div className="pm-card-head">
                <p>Layers</p>
                <span>View diagram</span>
              </div>
              <div className="pm-layers">
                {[
                  ["ui", "src/ui/**", "412 files"],
                  ["services", "src/services/**", "236 files"],
                  ["data", "src/data/**", "118 files"],
                ].map(([name, glob, n]) => (
                  <div key={name} className="pm-layer">
                    <b>{name}</b>
                    <span>{glob}</span>
                    <em>{n}</em>
                  </div>
                ))}
                <svg className="pm-edges" viewBox="0 0 40 150" aria-hidden="true">
                  <path d="M20 30 V 70" />
                  <path d="M20 80 V 120" />
                  <path className="bad" d="M30 120 C 44 90, 44 60, 30 30" />
                </svg>
              </div>
            </div>
            <div className="pm-card pm-live">
              <div className="pm-card-head">
                <p>Live checks</p>
                <span>
                  <i /> live
                </span>
              </div>
              <ul>
                <li>
                  <span className="dot bad" /> #482 services/billing.ts → ui/Button <em>Blocked</em>
                </li>
                <li>
                  <span className="dot warn" /> #481 CLAUDE.md block changed <em>Needs approval</em>
                </li>
                <li>
                  <span className="dot ok" /> #479 data/orders.ts uses pg <em>Passes</em>
                </li>
                <li>
                  <span className="dot ok" /> #478 rules v34 approved by a Team Leader <em>Merged</em>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Slabs stacked like layers, the middle one pulled out of line: drift. */
export function LayerStack() {
  return (
    <div className="art-stack" aria-hidden="true">
      <div className="art-stack-scene">
        <div className="slab s1">
          <span>ui</span>
        </div>
        <div className="slab s2 drift">
          <span>services</span>
        </div>
        <div className="slab s3">
          <span>data</span>
        </div>
      </div>
      <div className="art-stack-note">
        <Icon name="x" size={14} /> services/billing.ts imports ui/Button
      </div>
    </div>
  );
}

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

/** Where the rules reach, as glossy tiles under an agent asking a question. */
export function TileField() {
  return (
    <div className="art-tiles">
      <div className="tile-grid" aria-hidden="true">
        {TILES.map(([icon, label], i) => (
          <div key={label} className="tile" style={{ animationDelay: `${(i % 3) * 0.4 + Math.floor(i / 3) * 0.25}s` }}>
            <Icon name={icon} size={30} />
            <span>{label}</span>
          </div>
        ))}
      </div>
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

/** Four sculptural objects for the agent tools. */
export function ToolObject({ kind }: { kind: "cube" | "orb" | "ring" | "prism" }) {
  return (
    <div className={`obj obj-${kind}`} aria-hidden="true">
      <div className="obj-shape">
        <i />
        <i />
        <i />
      </div>
      <div className="obj-base" />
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
