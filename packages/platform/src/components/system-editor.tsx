"use client";

import { useMemo, useState } from "react";

type Channel = "http" | "grpc" | "event";
type Kind = "" | "openapi" | "protobuf" | "jsonschema";

interface Service {
  name: string;
  repo: string;
  description?: string;
  paths?: string[];
  clients?: string[];
  domain?: string;
}
interface Pair {
  from: string;
  to: string;
  channels: Channel[];
}
interface Communication {
  betweenDomains: Channel[];
  allow?: Pair[];
}
interface Contract {
  path: string;
  service: string;
  kind?: Exclude<Kind, "">;
  consumers: Array<{ service: string; channel: Channel }>;
}
type DataKind = "table" | "topic" | "bucket";
interface DataItem {
  name: string;
  kind: DataKind;
  owner: string;
  /** Absent: any service may read it. A list, even empty: only the owner and these services may. */
  readers?: string[];
  description?: string;
}
export interface EditorMap {
  services: Service[];
  contracts: Contract[];
  data?: DataItem[];
  communication?: Communication;
}

interface Props {
  map: EditorMap;
  /** The repositories a service can be in: those the viewer can open, and placeholders for those they cannot. */
  repos: Array<{ value: string; label: string }>;
  note?: string;
  action: string;
  maxNote: number;
}

const CHANNELS: Array<[Channel, string]> = [
  ["http", "HTTP"],
  ["grpc", "gRPC"],
  ["event", "Events"],
];
const DATA_KINDS: Array<[DataKind, string]> = [
  ["table", "Table"],
  ["topic", "Topic or queue"],
  ["bucket", "Bucket"],
];
const KINDS: Array<[Kind, string]> = [
  ["", "Work it out from the file"],
  ["openapi", "OpenAPI"],
  ["protobuf", "Protobuf"],
  ["jsonschema", "JSON Schema"],
];

/**
 * The system map as a form: services and the repository each lives in, contracts and the service that serves each one,
 * and who uses them. It sends the whole map as JSON in one field, which the server checks again; nothing here is trusted.
 */
export function SystemEditor({ map, repos, note = "", action, maxNote }: Props) {
  const [services, setServices] = useState<Service[]>(map.services);
  const [contracts, setContracts] = useState<Contract[]>(map.contracts);
  const [data, setData] = useState<DataItem[]>(map.data ?? []);
  // What was typed in each client field, so a trailing comma is not swallowed while typing.
  const [clientText, setClientText] = useState<Record<number, string>>({});
  const [pathText, setPathText] = useState<Record<number, string>>({});
  const [comm, setComm] = useState<Communication | null>(map.communication ?? null);
  const names = useMemo(() => services.map((s) => s.name.trim()).filter(Boolean), [services]);
  const domains = useMemo(() => [...new Set(services.map((s) => s.domain?.trim()).filter((d): d is string => !!d))].sort(), [services]);
  // Channels kept in one order, so the same choice is the same map.
  const ordered = (list: Channel[]) => CHANNELS.map(([c]) => c).filter((c) => list.includes(c));
  const flip = (list: Channel[], c: Channel, on: boolean) => ordered(on ? [...list, c] : list.filter((x) => x !== c));
  const pairs = comm?.allow ?? [];
  const setPairs = (next: Pair[]) => setComm((c) => (c ? { ...c, allow: next } : c));
  const setPair = (i: number, patch: Partial<Pair>) => setPairs(pairs.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  const setService = (i: number, patch: Partial<Service>) => setServices((list) => list.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const removeService = (i: number) => {
    const gone = services[i]?.name;
    setServices((list) => list.filter((_, j) => j !== i));
    setClientText({});
    setPathText({});
    // A removed service no longer serves or uses anything.
    if (gone) setContracts((list) => list.filter((c) => c.service !== gone).map((c) => ({ ...c, consumers: c.consumers.filter((u) => u.service !== gone) })));
    // Its data has no owner until someone picks one, and it reads nothing any more.
    if (gone) setData((list) => list.map((d) => ({ ...(d.owner === gone ? { ...d, owner: "" } : d), ...(d.readers ? { readers: d.readers.filter((r) => r !== gone) } : {}) })));
  };
  const renameService = (i: number, name: string) => {
    const old = services[i]?.name;
    setService(i, { name });
    if (old) setContracts((list) => list.map((c) => ({ ...c, service: c.service === old ? name : c.service, consumers: c.consumers.map((u) => (u.service === old ? { ...u, service: name } : u)) })));
    if (old) setData((list) => list.map((d) => ({ ...d, owner: d.owner === old ? name : d.owner, ...(d.readers ? { readers: d.readers.map((r) => (r === old ? name : r)) } : {}) })));
  };
  const setItem = (i: number, patch: Partial<DataItem>) => setData((list) => list.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  /** Picking an owner takes it off the readers: an owner reads its own data anyway. */
  const setOwner = (i: number, owner: string) => setData((list) => list.map((d, j) => (j === i ? { ...d, owner, ...(d.readers ? { readers: d.readers.filter((r) => r !== owner) } : {}) } : d)));
  const toggleReader = (i: number, service: string, on: boolean) =>
    setData((list) => list.map((d, j) => (j === i ? { ...d, readers: on ? [...(d.readers ?? []), service] : (d.readers ?? []).filter((r) => r !== service) } : d)));
  const setContract = (i: number, patch: Partial<Contract>) => setContracts((list) => list.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const toggleUser = (i: number, service: string, on: boolean) =>
    setContract(i, { consumers: on ? [...contracts[i].consumers, { service, channel: "http" }] : contracts[i].consumers.filter((u) => u.service !== service) });
  const setChannel = (i: number, service: string, channel: Channel) => setContract(i, { consumers: contracts[i].consumers.map((u) => (u.service === service ? { ...u, channel } : u)) });

  const sent = JSON.stringify({
    services: services.map((s) => {
      const out: Service = { name: s.name.trim(), repo: s.repo };
      if (s.description?.trim()) out.description = s.description.trim();
      if (s.paths?.length) out.paths = s.paths;
      if (s.clients?.length) out.clients = s.clients;
      if (s.domain?.trim()) out.domain = s.domain.trim();
      return out;
    }),
    contracts: contracts.map((c) => {
      const out: Contract = { path: c.path.trim(), service: c.service, consumers: c.consumers };
      if (c.kind) out.kind = c.kind;
      return out;
    }),
    ...(data.length
      ? {
          data: data.map((d) => {
            const out: DataItem = { name: d.name.trim(), kind: d.kind, owner: d.owner };
            if (d.readers) out.readers = d.readers.filter((r) => r !== d.owner && names.includes(r));
            if (d.description?.trim()) out.description = d.description.trim();
            return out;
          }),
        }
      : {}),
    ...(comm ? { communication: { betweenDomains: comm.betweenDomains, ...(pairs.length ? { allow: pairs } : {}) } } : {}),
  });

  return (
    <form method="post" action={action} className="sys-editor">
      <input type="hidden" name="action" value="check" />
      <input type="hidden" name="map" value={sent} />

      <h3>Services</h3>
      <p className="muted">Each service your teams run, and the repository its code is in.</p>
      {services.length === 0 && <p className="muted">No services yet.</p>}
      {services.map((s, i) => (
        <fieldset className="card sys-row" key={i}>
          <label>
            Name
            <input type="text" value={s.name} maxLength={64} onChange={(e) => renameService(i, e.target.value)} placeholder="billing" required />
          </label>
          <label>
            Repository
            <select value={s.repo} onChange={(e) => setService(i, { repo: e.target.value })} required>
              <option value="">Pick a repository</option>
              {repos.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Domain (optional)
            <input type="text" list="sys-domains" value={s.domain ?? ""} maxLength={64} onChange={(e) => setService(i, { domain: e.target.value })} placeholder="payments" spellCheck={false} />
          </label>
          <label className="sys-wide">
            What it does (optional)
            <input type="text" value={s.description ?? ""} maxLength={300} onChange={(e) => setService(i, { description: e.target.value })} />
          </label>
          <label className="sys-wide">
            Its folders, when the repository holds several services (optional, separated by commas)
            <input
              type="text"
              value={pathText[i] ?? (s.paths ?? []).join(", ")}
              onChange={(e) => {
                const text = e.target.value;
                setPathText((t) => ({ ...t, [i]: text }));
                setService(i, { paths: text.split(/[\s,]+/).filter(Boolean) });
              }}
              placeholder="services/billing/**"
              spellCheck={false}
            />
            <span className="muted small">
              When two or more services in one repository have folders, code of one may import another&apos;s only where it is listed as using that
              service; otherwise it calls the other&apos;s API.
            </span>
          </label>
          <label className="sys-wide">
            Its client packages (optional, separated by commas)
            <input
              type="text"
              value={clientText[i] ?? (s.clients ?? []).join(", ")}
              onChange={(e) => {
                const text = e.target.value;
                setClientText((t) => ({ ...t, [i]: text }));
                setService(i, { clients: text.split(/[\s,]+/).filter(Boolean) });
              }}
              placeholder="@acme/users-client, github.com/acme/users/gen/go"
              spellCheck={false}
            />
            <span className="muted small">
              The generated client, SDK or protobuf stubs other services import to call it. A service that imports one of these without being listed
              as using one of its contracts fails the check.
            </span>
          </label>
          <div className="sys-actions">
            <button type="button" className="danger" onClick={() => removeService(i)}>
              Remove {s.name || "this service"}
            </button>
          </div>
        </fieldset>
      ))}
      <button type="button" className="secondary" onClick={() => setServices((list) => [...list, { name: "", repo: "" }])}>
        Add a service
      </button>
      <datalist id="sys-domains">
        {domains.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>

      <h3>How domains talk</h3>
      <p className="muted">
        Give services a domain above, such as payments or catalog. Then you can limit how services of different domains talk, for example only
        through events. Services in one domain, and services with no domain, are not limited.
      </p>
      <label className="check">
        <input type="checkbox" checked={!!comm} onChange={(e) => setComm(e.target.checked ? { betweenDomains: ["event"] } : null)} disabled={!comm && domains.length < 2} /> Limit how services
        of different domains talk
      </label>
      {!comm && domains.length < 2 && <p className="muted small">Put services in at least two domains first.</p>}
      {comm && (
        <fieldset className="card sys-row">
          <div className="sys-wide">
            <span className="sys-label">Between any two domains, services may talk over</span>
            <ul className="sys-users">
              {CHANNELS.map(([c, label]) => (
                <li key={c}>
                  <label className="check">
                    <input type="checkbox" checked={comm.betweenDomains.includes(c)} onChange={(e) => setComm({ ...comm, betweenDomains: flip(comm.betweenDomains, c, e.target.checked) })} /> {label}
                  </label>
                </li>
              ))}
            </ul>
            <span className="muted small">
              A use the map lists must keep to this. A client import, URL, address or manifest link between two domains counts as a direct call: it fails
              the check unless the map lists a use over HTTP or gRPC.{comm.betweenDomains.length === 0 ? " With nothing ticked, domains do not talk at all." : ""}
            </span>
          </div>
          <div className="sys-wide">
            <span className="sys-label">Pairs of domains that may do more (one way: services of the first may call services of the second)</span>
            {pairs.length === 0 && <p className="muted small">None.</p>}
            {pairs.map((p, i) => (
              <div className="sys-pair" key={i}>
                <select aria-label="Services of" value={p.from} onChange={(e) => setPair(i, { from: e.target.value })} required>
                  <option value="">Domain</option>
                  {domains.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <span className="muted">may call</span>
                <select aria-label="Services of the domain called" value={p.to} onChange={(e) => setPair(i, { to: e.target.value })} required>
                  <option value="">Domain</option>
                  {domains.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <span className="muted">over</span>
                {CHANNELS.map(([c, label]) => (
                  <label className="check" key={c}>
                    <input type="checkbox" checked={p.channels.includes(c)} onChange={(e) => setPair(i, { channels: flip(p.channels, c, e.target.checked) })} /> {label}
                  </label>
                ))}
                <button type="button" className="danger small-btn" onClick={() => setPairs(pairs.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </div>
            ))}
            <button type="button" className="secondary small-btn" onClick={() => setPairs([...pairs, { from: "", to: "", channels: ["http"] }])} disabled={domains.length < 2}>
              Add a pair of domains
            </button>
          </div>
        </fieldset>
      )}

      <h3>Contracts</h3>
      <p className="muted">
        An API or message file one service offers others, such as an OpenAPI or protobuf file. A change that can break the services using it will need
        approval in the repository that holds it.
      </p>
      {contracts.length === 0 && <p className="muted">No contracts yet.</p>}
      {contracts.map((c, i) => (
        <fieldset className="card sys-row" key={i}>
          <label>
            File in the repository
            <input type="text" value={c.path} maxLength={300} onChange={(e) => setContract(i, { path: e.target.value })} placeholder="api/openapi.yaml" required />
          </label>
          <label>
            Offered by
            <select value={c.service} onChange={(e) => setContract(i, { service: e.target.value, consumers: c.consumers.filter((u) => u.service !== e.target.value) })} required>
              <option value="">Pick a service</option>
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            Format
            <select value={c.kind ?? ""} onChange={(e) => setContract(i, { kind: (e.target.value || undefined) as Contract["kind"] })}>
              {KINDS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <div className="sys-wide">
            <span className="sys-label">Used by (these services may call {c.service || "it"})</span>
            {names.filter((n) => n !== c.service).length === 0 && <p className="muted">Add the services that use it above.</p>}
            <ul className="sys-users">
              {names
                .filter((n) => n !== c.service)
                .map((n) => {
                  const use = c.consumers.find((u) => u.service === n);
                  return (
                    <li key={n}>
                      <label className="check">
                        <input type="checkbox" checked={!!use} onChange={(e) => toggleUser(i, n, e.target.checked)} /> {n}
                      </label>
                      {use && (
                        <select aria-label={`How ${n} uses it`} value={use.channel} onChange={(e) => setChannel(i, n, e.target.value as Channel)}>
                          {CHANNELS.map(([v, l]) => (
                            <option key={v} value={v}>
                              {l}
                            </option>
                          ))}
                        </select>
                      )}
                    </li>
                  );
                })}
            </ul>
          </div>
          <div className="sys-actions">
            <button type="button" className="danger" onClick={() => setContracts((list) => list.filter((_, j) => j !== i))}>
              Remove this contract
            </button>
          </div>
        </fieldset>
      ))}
      <button type="button" className="secondary" onClick={() => setContracts((list) => [...list, { path: "", service: "", consumers: [] }])} disabled={!names.length}>
        Add a contract
      </button>

      <h3>Data</h3>
      <p className="muted">
        Tables, topics and buckets, each with the one service that owns it. Only the owner&apos;s code may write a table, in SQL or through an ORM,
        publish to a topic or queue, or write to a bucket; another service doing so fails the check. You can also limit who reads one: then
        only the owner and the services you tick may read the table, consume from the topic or read the bucket.
      </p>
      {data.length === 0 && <p className="muted">No data yet.</p>}
      {data.map((d, i) => (
        <fieldset className="card sys-row" key={i}>
          <label>
            Name
            <input
              type="text"
              value={d.name}
              maxLength={d.kind === "table" ? 128 : 255}
              onChange={(e) => setItem(i, { name: e.target.value })}
              placeholder={d.kind === "table" ? "orders or billing.invoices" : d.kind === "topic" ? "orders.created" : "acme-receipts"}
              spellCheck={false}
              required
            />
          </label>
          <label>
            Kind
            <select value={d.kind} onChange={(e) => setItem(i, { kind: e.target.value as DataKind })}>
              {DATA_KINDS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            Owned by
            <select value={d.owner} onChange={(e) => setOwner(i, e.target.value)} required>
              <option value="">Pick a service</option>
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="sys-wide">
            What it holds (optional)
            <input type="text" value={d.description ?? ""} maxLength={300} onChange={(e) => setItem(i, { description: e.target.value })} />
          </label>
          <div className="sys-wide">
            <label className="check">
              <input type="checkbox" checked={d.readers !== undefined} onChange={(e) => setItem(i, { readers: e.target.checked ? [] : undefined })} /> Limit who may read it
            </label>
            {d.readers !== undefined && (
              <>
                <span className="sys-label">Read by (besides {d.owner || "its owner"})</span>
                {names.filter((n) => n !== d.owner).length === 0 && <p className="muted">Add the services that read it above.</p>}
                <ul className="sys-users">
                  {names
                    .filter((n) => n !== d.owner)
                    .map((n) => (
                      <li key={n}>
                        <label className="check">
                          <input type="checkbox" checked={d.readers!.includes(n)} onChange={(e) => toggleReader(i, n, e.target.checked)} /> {n}
                        </label>
                      </li>
                    ))}
                </ul>
              </>
            )}
          </div>
          <div className="sys-actions">
            <button type="button" className="danger" onClick={() => setData((list) => list.filter((_, j) => j !== i))}>
              Remove {d.name || "this item"}
            </button>
          </div>
        </fieldset>
      ))}
      <button type="button" className="secondary" onClick={() => setData((list) => [...list, { name: "", kind: "table", owner: "" }])} disabled={!names.length}>
        Add a table, topic or bucket
      </button>

      <label className="sys-note">
        Why are you making this change? (up to {maxNote} characters, saved with the version)
        <input type="text" name="note" maxLength={maxNote} defaultValue={note} required />
      </label>
      <div className="form-actions">
        <button type="submit" className="secondary">
          Preview the changes
        </button>
        <span className="muted small">Nothing is saved yet. You see what changes first.</span>
      </div>
    </form>
  );
}
