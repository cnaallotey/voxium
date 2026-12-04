import { at, between, Block, Cylinder, IsoDefs, Tag, Wire, type Box } from "./iso";
import { IsoStage } from "./iso-stage";

/*
 * The isometric pictures of the public site (iso.tsx): the example system map, and one small scene for each kind of
 * rule. Allowed calls carry packets along their wires; a call a rule stops runs into a red barrier. Blocks are drawn
 * back to front.
 */

const box = (X: number, Y: number, w: number, d: number): Box => {
  const [cx, cy] = at(X, Y);
  return { cx, cy, w, d };
};

/** Four services, the calls between them and the table billing owns; the call from web to ledger is stopped. */
export function ServiceMap3D() {
  const S = { w: 120, d: 76 };
  const web = box(0, 0, S.w, S.d);
  const billing = box(-166, 104, S.w, S.d);
  const users = box(166, 104, S.w, S.d);
  const ledger = box(0, 252, S.w, S.d);
  const [tx, ty] = at(178, 262);
  const call = (a: Box, b: Box) => between(a, b, 10);
  const [wb1, wb2] = call(web, billing);
  const [wu1, wu2] = call(web, users);
  const [bu1, bu2] = call(billing, users);
  const [bl1, bl2] = call(billing, ledger);
  const [wl1, wl2] = call(web, ledger);
  const mid = (p: [number, number], q: [number, number]) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] as const;
  const [ibx, iby] = mid(wb1, wb2);
  const [iux, iuy] = mid(wu1, wu2);
  const stop = 0.62;
  return (
    <IsoStage
      className="iso-svc"
      viewBox="-272 -112 544 440"
      label="Example system map: web calls billing and users, billing calls users and ledger, billing owns the invoices table, and a call from web to ledger is blocked"
    >
      <IsoDefs />
      <g className="iso-wires">
        <Wire from={wb1} to={wb2} dur={2.6} />
        <Wire from={wu1} to={wu2} dur={2.9} delay={0.7} />
        <Wire from={bu1} to={bu2} dur={3.4} delay={1.2} />
        <Wire from={bl1} to={bl2} dur={2.4} delay={0.4} />
        <Wire from={wl1} to={wl2} kind="bad" stop={stop} dur={3} delay={0.8} />
      </g>
      <Block {...web} h={30} tone="hot" label="web" sub="acme/web" size={19} i={0} />
      <Block {...billing} h={30} label="billing" sub="acme/billing" size={19} i={1} />
      <Block {...users} h={30} label="users" sub="acme/users" size={19} i={2} />
      <Block {...ledger} h={30} label="ledger" sub="acme/billing" size={19} i={3} />
      <Cylinder cx={tx} cy={ty} r={46} h={34} tone="ok" label="invoices" sub="table · owner billing" i={4} />
      <Tag x={ibx} y={iby} dx={-16} dy={-4} anchor="end">
        GET /invoices
      </Tag>
      <Tag x={iux} y={iuy} dx={16} dy={-4} anchor="start">
        {"GET /users/{id}"}
      </Tag>
      <Tag x={wl1[0] + (wl2[0] - wl1[0]) * stop} y={wl1[1] + (wl2[1] - wl1[1]) * stop} dx={34} dy={-8} tone="bad" anchor="start">
        not in the map
      </Tag>
    </IsoStage>
  );
}

export type RuleKind = "layers" | "deny" | "external" | "cycles" | "naming" | "public";

/** A small scene of what one kind of rule catches. */
export function RuleScene({ kind }: { kind: RuleKind }) {
  switch (kind) {
    case "layers": {
      const s = { cx: 0, cy: 0, w: 120, d: 80, h: 16 };
      const slabs: Array<[string, string, number, "paper" | "hot"]> = [
        ["data", "118 files", 0, "paper"],
        ["services", "236 files", 30, "hot"],
        ["ui", "412 files", 60, "paper"],
      ];
      return (
        <IsoStage className="iso-mini" viewBox="-104 -134 300 196">
          <IsoDefs />
          {slabs.map(([name, , z, tone], k) => (
            <Block key={name} {...s} z={z} tone={tone} i={k} />
          ))}
          <g className="iso-wires">
            <Wire from={[14, 52, 70]} to={[14, 52, 10]} dur={2.2} />
          </g>
          {slabs.map(([name, files, z]) => (
            <g key={name} className="iso-legend">
              <Tag x={68} y={-40} z={z + 4} anchor="start">
                {`${name} · ${files}`}
              </Tag>
            </g>
          ))}
        </IsoStage>
      );
    }
    case "deny": {
      const a = box(-82, 4, 84, 54);
      const b = box(82, 4, 84, 54);
      const [p, q] = between(a, b, 8);
      return (
        <IsoStage className="iso-mini" viewBox="-150 -78 300 140">
          <IsoDefs />
          <Block {...a} h={24} label="checkout" size={14} i={0} />
          <g className="iso-wires">
            <Wire from={p} to={q} kind="bad" stop={0.5} />
          </g>
          <Block {...b} h={24} label="admin" size={14} i={1} />
        </IsoStage>
      );
    }
    case "external": {
      const pg = box(0, -34, 50, 50);
      const data = box(-96, 46, 80, 52);
      const ui = box(96, 46, 80, 52);
      const [d1, d2] = between(data, pg, 8);
      const [u1, u2] = between(ui, pg, 8);
      return (
        <IsoStage className="iso-mini" viewBox="-160 -112 320 186">
          <IsoDefs />
          <Block {...pg} h={34} tone="butter" label="pg" size={15} i={0} />
          <g className="iso-wires">
            <Wire from={d1} to={d2} dur={2.4} />
            <Wire from={u1} to={u2} kind="bad" stop={0.52} delay={0.6} />
          </g>
          <Block {...data} h={22} tone="ok" label="data" size={14} i={1} />
          <Block {...ui} h={22} label="ui" size={14} i={2} />
        </IsoStage>
      );
    }
    case "cycles": {
      const orders = box(-92, -24, 80, 52);
      const billing = box(92, -24, 80, 52);
      const users = box(0, 58, 80, 52);
      const [o1, o2] = between(orders, billing, 8);
      const [b1, b2] = between(billing, users, 8);
      const [u1, u2] = between(users, orders, 8);
      return (
        <IsoStage className="iso-mini" viewBox="-156 -92 312 190">
          <IsoDefs />
          <g className="iso-wires">
            <Wire from={o1} to={o2} dur={2.4} />
            <Wire from={b1} to={b2} dur={2.4} delay={1.2} />
          </g>
          <Block {...orders} h={22} label="orders" size={14} i={0} />
          <Block {...billing} h={22} label="billing" size={14} i={1} />
          <g className="iso-wires">
            <Wire from={u1} to={u2} kind="bad" stop={0.5} delay={2.2} dur={3.2} />
          </g>
          <Block {...users} h={22} label="users" size={14} i={2} />
        </IsoStage>
      );
    }
    case "naming": {
      const files: Array<[string, string, boolean]> = [
        ["UserCard.tsx", "pascal", true],
        ["OrderList.tsx", "pascal", true],
        ["user_menu.tsx", "snake", false],
      ];
      return (
        <IsoStage className="iso-mini" viewBox="-136 -92 272 172">
          {files.map(([name, sub, ok], k) => (
            <Block
              key={name}
              cx={0}
              cy={-58 + k * 58}
              z={ok ? 0 : 8}
              w={118}
              d={36}
              h={6}
              tone={ok ? "paper" : "bad"}
              label={name}
              sub={sub}
              size={12}
              i={k}
              className={ok ? undefined : "iso-odd"}
            />
          ))}
        </IsoStage>
      );
    }
    case "public": {
      const [ix, iy] = at(-46, 30);
      const [tx, ty] = at(-30, -38);
      const [rx, ry] = at(46, -8);
      const [ox, oy] = at(-130, 76);
      const [bx, by] = at(150, -30);
      const dot = (cx: number, cy: number): Box => ({ cx, cy, w: 2, d: 2 });
      const ok = between(dot(ox, oy), { cx: ix, cy: iy, w: 60, d: 36 }, 6);
      const bad = between(dot(bx, by), { cx: rx, cy: ry, w: 56, d: 36 }, 6);
      return (
        <IsoStage className="iso-mini" viewBox="-160 -96 320 180">
          <IsoDefs />
          <Block cx={0} cy={0} w={170} d={130} h={8} i={0} className="iso-tray" />
          <Block cx={tx} cy={ty} z={8} w={56} d={36} h={14} label="tax.ts" sub="internal" size={10} i={1} className="iso-dim" />
          <Block cx={rx} cy={ry} z={8} w={56} d={36} h={14} label="rates.ts" sub="internal" size={10} i={2} className="iso-dim" />
          <g className="iso-wires">
            <Wire from={[bad[0][0], bad[0][1], 10]} to={[bad[1][0], bad[1][1], 10]} kind="bad" stop={0.42} delay={1.1} />
            <Wire from={[ok[0][0], ok[0][1], 0]} to={[ok[1][0], ok[1][1], 10]} dur={2.4} />
          </g>
          <Block cx={ix} cy={iy} z={8} w={60} d={36} h={16} tone="hot" label="index.ts" size={10} i={3} />
          <Tag x={-85} y={-65} z={14} anchor="end">
            billing/
          </Tag>
        </IsoStage>
      );
    }
  }
}
