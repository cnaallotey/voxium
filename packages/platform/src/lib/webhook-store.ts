import type { D1Database } from "./d1";
import type { WebhookEvent } from "./webhook-payloads";

export interface EndpointRow {
  id: number;
  org_id: number;
  name: string;
  url_enc: string;
  url_host: string;
  url_hint: string;
  secret_enc: string;
  events: string;
  active: number;
  failures: number;
  disabled_at: string | null;
  created_at: string;
}

export interface DeliveryRow {
  id: number;
  endpoint_id: number;
  event_id: string;
  event: string;
  body: string | null;
  state: "pending" | "delivered" | "failed";
  attempts: number;
  status_code: number | null;
  error: string | null;
  next_at: string | null;
  created_at: string;
}

/** The most endpoints an organization may have, so that one event is never many requests. */
export const MAX_ENDPOINTS = 5;
/** The delivery log goes back this far. */
export const LOG_DAYS = 14;

export const sqlTime = (d: Date) => d.toISOString().replace("T", " ").slice(0, 19);

export async function listEndpoints(db: D1Database, orgId: number): Promise<EndpointRow[]> {
  return (await db.prepare("SELECT * FROM webhook_endpoints WHERE org_id = ? ORDER BY id").bind(orgId).all<EndpointRow>()).results;
}

/** An endpoint of this organization. Ids of other organizations find nothing. */
export const getEndpoint = (db: D1Database, orgId: number, id: number) => db.prepare("SELECT * FROM webhook_endpoints WHERE org_id = ? AND id = ?").bind(orgId, id).first<EndpointRow>();

/** Add an endpoint, or null when the organization has MAX_ENDPOINTS already. */
export async function insertEndpoint(
  db: D1Database,
  e: Pick<EndpointRow, "org_id" | "name" | "url_enc" | "url_host" | "url_hint" | "secret_enc"> & { events: WebhookEvent[]; created_by: number },
): Promise<number | null> {
  const row = await db
    .prepare(
      `INSERT INTO webhook_endpoints (org_id, name, url_enc, url_host, url_hint, secret_enc, events, created_by)
       SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM webhook_endpoints WHERE org_id = ?) < ? RETURNING id`,
    )
    .bind(e.org_id, e.name, e.url_enc, e.url_host, e.url_hint, e.secret_enc, JSON.stringify(e.events), e.created_by, e.org_id, MAX_ENDPOINTS)
    .first<{ id: number }>();
  return row?.id ?? null;
}

export const setEndpointEvents = (db: D1Database, id: number, events: WebhookEvent[]) => db.prepare("UPDATE webhook_endpoints SET events = ? WHERE id = ?").bind(JSON.stringify(events), id).run();
export const setEndpointSecret = (db: D1Database, id: number, sealed: string) => db.prepare("UPDATE webhook_endpoints SET secret_enc = ? WHERE id = ?").bind(sealed, id).run();
export const deleteEndpoint = (db: D1Database, id: number) => db.prepare("DELETE FROM webhook_endpoints WHERE id = ?").bind(id).run();

/** Turn an endpoint on, forgetting its failures. */
export const enableEndpoint = (db: D1Database, id: number) => db.prepare("UPDATE webhook_endpoints SET active = 1, failures = 0, disabled_at = NULL WHERE id = ?").bind(id).run();

/** Turn an endpoint off, and give up what still waited for it. True when it was on. */
export async function disableEndpoint(db: D1Database, id: number, now: Date): Promise<boolean> {
  const row = await db.prepare("UPDATE webhook_endpoints SET active = 0, disabled_at = ? WHERE id = ? AND active = 1 RETURNING id").bind(sqlTime(now), id).first();
  await db
    .prepare("UPDATE webhook_deliveries SET state = 'failed', body = NULL, next_at = NULL, error = COALESCE(error, 'turned off'), updated_at = ? WHERE endpoint_id = ? AND state = 'pending'")
    .bind(sqlTime(now), id)
    .run();
  return row !== null;
}

/** The newest deliveries of each of an organization's endpoints, without their payloads. */
export async function recentDeliveries(db: D1Database, orgId: number, perEndpoint = 10): Promise<DeliveryRow[]> {
  return (
    await db
      .prepare(
        `SELECT id, endpoint_id, event_id, event, NULL AS body, state, attempts, status_code, error, next_at, created_at FROM (
           SELECT d.*, ROW_NUMBER() OVER (PARTITION BY d.endpoint_id ORDER BY d.id DESC) AS rn
           FROM webhook_deliveries d WHERE d.endpoint_id IN (SELECT id FROM webhook_endpoints WHERE org_id = ?))
         WHERE rn <= ? ORDER BY id DESC`,
      )
      .bind(orgId, perEndpoint)
      .all<DeliveryRow>()
  ).results;
}

export const pruneDeliveries = (db: D1Database, now = new Date()) =>
  db.prepare("DELETE FROM webhook_deliveries WHERE created_at < ?").bind(sqlTime(new Date(now.getTime() - LOG_DAYS * 86_400_000))).run();
