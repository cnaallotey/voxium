import { MoreDetails, TableWrap } from "@/components/ui";
import type { D1Database } from "@/lib/d1";
import { listOrgTokens, MAX_ORG_TOKENS, REQUESTS_PER_HOUR, type OrgTokenRow } from "@/lib/org-tokens";
import { isWebhookEvent, TEST_EVENT, WEBHOOK_EVENTS, type WebhookEvent } from "@/lib/webhook-payloads";
import { listEndpoints, LOG_DAYS, MAX_ENDPOINTS, recentDeliveries, type DeliveryRow, type EndpointRow } from "@/lib/webhook-store";

type EndpointView = Pick<EndpointRow, "id" | "name" | "url_host" | "url_hint" | "active" | "disabled_at"> & { events: string[]; log: DeliveryRow[] };

export interface DeveloperSettings {
  endpoints: EndpointView[];
  tokens: OrgTokenRow[];
}

/** What the two cards show, for an Owner: never an address, a secret or a hash. */
export async function developerSettings(db: D1Database, orgId: number): Promise<DeveloperSettings> {
  const endpoints = await listEndpoints(db, orgId);
  const log = endpoints.length ? await recentDeliveries(db, orgId) : [];
  return {
    endpoints: endpoints.map(({ id, name, url_host, url_hint, active, disabled_at, events }) => ({
      id, name, url_host, url_hint, active, disabled_at, events: JSON.parse(events) as string[], log: log.filter((d) => d.endpoint_id === id),
    })),
    tokens: await listOrgTokens(db, orgId),
  };
}

const EVENTS = Object.entries(WEBHOOK_EVENTS) as Array<[WebhookEvent, string]>;

function EventChoice({ chosen }: { chosen: string[] }) {
  return (
    <fieldset className="checks">
      <legend>Events to send</legend>
      {EVENTS.map(([event, label]) => (
        <label className="check" key={event}>
          <input type="checkbox" name="event" value={event} defaultChecked={chosen.includes(event)} /> {label}
        </label>
      ))}
    </fieldset>
  );
}

const eventLabel = (event: string) => (event === TEST_EVENT ? "Test" : isWebhookEvent(event) ? WEBHOOK_EVENTS[event] : event);

function DeliveryLog({ log }: { log: DeliveryRow[] }) {
  if (!log.length) return <p className="muted small">Nothing was sent yet.</p>;
  return (
    <TableWrap>
      <table>
        <thead>
          <tr>
            <th>Time (UTC)</th>
            <th>Event</th>
            <th>Status</th>
            <th>Attempts</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {log.map((d) => (
            <tr key={d.id}>
              <td className="muted nowrap">{d.created_at}</td>
              <td title={d.event}>{eventLabel(d.event)}</td>
              <td>{d.status_code ?? "none"}</td>
              <td>{d.attempts}</td>
              <td>
                <span className={`badge ${d.state === "delivered" ? "ok" : d.state === "failed" ? "bad" : ""}`}>
                  {d.state === "delivered" ? "Delivered" : d.state === "failed" ? "Failed" : d.attempts ? "Will retry" : "Sending"}
                </span>{" "}
                {d.error && <span className="muted small">{d.error}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

/** An organization's webhooks, on its settings page. */
export function WebhooksCard({ orgId, endpoints }: { orgId: number; endpoints: EndpointView[] | null }) {
  const action = `/api/orgs/${orgId}/webhooks`;
  const button = (e: EndpointView, what: string, label: string, kind: "secondary" | "danger") => (
    <form method="post" action={action}>
      <input type="hidden" name="endpoint" value={e.id} />
      <input type="hidden" name="action" value={what} />
      <button type="submit" className={kind}>
        {label}
      </button>
    </form>
  );
  return (
    <section className="card settings-card" id="webhooks">
      <div className="row">
        <h3>Webhooks</h3>
        {endpoints && <span className={`badge ${endpoints.some((e) => e.active) ? "ok" : ""}`}>{endpoints.length ? `${endpoints.filter((e) => e.active).length} on` : "off"}</span>}
      </div>
      <p className="muted small">
        Voxium sends a signed request to your own server when something happens. It names repositories, rules and files, never your code.{" "}
        <a href="/docs/webhooks-api">Events and how to check a signature</a>
      </p>
      {!endpoints ? (
        <p className="muted small">Only an Owner can manage webhooks.</p>
      ) : (
        <>
          {endpoints.map((e) => (
            <div key={e.id}>
              <h4>
                {e.name} <span className={`badge ${e.active ? "ok" : "bad"}`}>{e.active ? "On" : "Off"}</span>
              </h4>
              <p className="muted small">
                Sends to {e.url_host} ({e.url_hint}).{e.disabled_at && ` Off since ${e.disabled_at} UTC. Events are not kept for it while it is off.`}
              </p>
              <div className="form-actions">
                {button(e, "test", "Send a test", "secondary")}
                {e.active ? button(e, "off", "Turn off", "secondary") : button(e, "on", "Turn on", "secondary")}
                {button(e, "secret", "Replace the signing secret", "secondary")}
                {button(e, "remove", "Remove", "danger")}
              </div>
              <MoreDetails summary="Delivery log">
                <DeliveryLog log={e.log} />
                <p className="muted small">The last 10 deliveries. The log goes back {LOG_DAYS} days.</p>
              </MoreDetails>
              <MoreDetails summary="Choose events">
                <form method="post" action={action}>
                  <input type="hidden" name="endpoint" value={e.id} />
                  <input type="hidden" name="action" value="events" />
                  <EventChoice chosen={e.events} />
                  <div className="form-actions">
                    <button type="submit">Save events</button>
                  </div>
                </form>
              </MoreDetails>
            </div>
          ))}
          {endpoints.length < MAX_ENDPOINTS ? (
            <form method="post" action={action}>
              <input type="hidden" name="action" value="create" />
              <h4>Add a webhook</h4>
              <label>
                Name
                <input type="text" name="name" required minLength={2} maxLength={60} placeholder="Deploy dashboard" />
              </label>
              <label>
                Address
                <input type="url" name="url" required maxLength={2000} placeholder="https://example.com/voxium" autoComplete="off" spellCheck={false} />
              </label>
              <EventChoice chosen={EVENTS.map(([event]) => event)} />
              <p className="muted small">The next page shows the signing secret once. The address and the secret are stored encrypted.</p>
              <div className="form-actions">
                <button type="submit">Add webhook</button>
              </div>
            </form>
          ) : (
            <p className="muted small">An organization can have {MAX_ENDPOINTS} webhooks. Remove one to add another.</p>
          )}
        </>
      )}
    </section>
  );
}

/** The tokens of the public API, on an organization's settings page. */
export function ApiTokensCard({ orgId, tokens, repos, now }: { orgId: number; tokens: OrgTokenRow[] | null; repos: Array<{ ref: string; name: string }>; now: string }) {
  const action = `/api/orgs/${orgId}/api-tokens`;
  const dead = (t: OrgTokenRow) => t.revoked_at !== null || t.expires_at <= now;
  return (
    <section className="card settings-card" id="api">
      <h3>API tokens</h3>
      <p className="muted small">
        A token lets your own tools read repositories, checks, rules, proposals and decisions. It cannot read code, change rules or approve anything, and
        it expires. <a href="/docs/webhooks-api#api">How to use the API</a>
      </p>
      {!tokens ? (
        <p className="muted small">Only an Owner can manage API tokens.</p>
      ) : (
        <>
          {tokens.length > 0 && (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Token</th>
                    <th>Reads</th>
                    <th>Created by</th>
                    <th>Last used</th>
                    <th>Expires</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {tokens.map((t) => (
                    <tr key={t.id}>
                      <td>{t.name}</td>
                      <td>
                        <code>{t.prefix}…</code>
                      </td>
                      <td className="muted">{t.all_repos ? "every repository" : `${t.repos} chosen`}</td>
                      <td className="muted">{t.login ?? "someone who left"}</td>
                      <td className="muted">{t.last_used_at ?? "never"}</td>
                      <td>{t.revoked_at ? <span className="badge">Revoked</span> : dead(t) ? <span className="badge bad">Expired</span> : t.expires_at.slice(0, 10)}</td>
                      <td>
                        {!dead(t) && (
                          <form method="post" action={action}>
                            <input type="hidden" name="action" value="revoke" />
                            <input type="hidden" name="token" value={t.id} />
                            <button type="submit" className="danger">
                              Revoke
                            </button>
                          </form>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
          <form method="post" action={action}>
            <input type="hidden" name="action" value="create" />
            <label>
              Name
              <input type="text" name="name" required minLength={2} maxLength={60} placeholder="Where it is used" />
            </label>
            <label>
              Expires after
              <select name="days" defaultValue="90">
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year</option>
              </select>
            </label>
            <fieldset className="checks">
              <legend>What it can read</legend>
              <label className="check">
                <input type="radio" name="scope" value="all" defaultChecked /> Every repository, also ones added later
              </label>
              <label className="check">
                <input type="radio" name="scope" value="chosen" /> Only the repositories chosen below
              </label>
            </fieldset>
            {repos.length > 0 && (
              <MoreDetails summary="Choose repositories">
                <fieldset className="checks">
                  <legend>Repositories</legend>
                  {repos.map((r) => (
                    <label className="check" key={r.ref}>
                      <input type="checkbox" name="repo" value={r.ref} /> {r.name}
                    </label>
                  ))}
                </fieldset>
              </MoreDetails>
            )}
            <p className="muted small">
              Up to {MAX_ORG_TOKENS} tokens, each with {REQUESTS_PER_HOUR} requests an hour.
            </p>
            <div className="form-actions">
              <button type="submit">Create token</button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
