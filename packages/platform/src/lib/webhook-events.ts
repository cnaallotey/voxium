import { ownerEmails } from "./billing";
import { toHex } from "./crypto";
import type { D1PreparedStatement } from "./d1";
import type { Env } from "./env";
import { sendMail } from "./mail";
import { openText } from "./notify";
import { webhookUrl } from "./public-url";
import { audit } from "./store";
import { TEST_EVENT, type WebhookEvent } from "./webhook-payloads";
import { signedHeaders } from "./webhook-sign";
import { disableEndpoint, sqlTime, type DeliveryRow, type EndpointRow } from "./webhook-store";

/**
 * Outgoing webhooks: an event is written down for each endpoint that wants it, sent at once, and what was not taken is
 * sent again by the hourly run, with a growing delay. Nothing here throws to its caller or changes a check.
 */

const SEND_TIMEOUT_MS = 5000;
/** How long after each failed attempt the next one is due. After the last, the delivery is given up. */
const RETRY_HOURS = [1, 2, 4, 8, 16];
export const MAX_ATTEMPTS = RETRY_HOURS.length + 1;
/** An endpoint is turned off when this many deliveries in a row were given up. */
export const MAX_GIVEN_UP = 3;
/** Deliveries one hourly run tries again, in all and for one endpoint, so that one that is down cannot hold up the rest. */
export const RETRY_BATCH = 15;
export const RETRY_PER_ENDPOINT = 3;
/** An attempt that never reported back, because the Worker stopped, is taken up again after this. */
const CLAIM_MINUTES = 10;

/** When a delivery is next due after `attempts` failed ones, or null to give it up. A little early, as the run is hourly. */
export function retryAt(attempts: number, now: Date): Date | null {
  const hours = RETRY_HOURS[attempts - 1];
  return hours === undefined ? null : new Date(now.getTime() + hours * 3_600_000 - 5 * 60_000);
}

/** The same event always has the same id, so one raised twice, as when GitHub sends its own webhook again, is sent once. */
export async function eventId(orgId: number, type: string, key: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([orgId, type, key])));
  return `evt_${toHex(hash).slice(0, 32)}`;
}

interface Result {
  ok: boolean;
  status: number | null;
  error: string | null;
}

/**
 * One attempt. The address is judged again, as the rules for it may have changed since it was saved. A redirect is not
 * followed, the receiver has five seconds, and nothing of its answer is read but the status.
 */
async function attempt(env: Env, endpoint: Pick<EndpointRow, "url_enc" | "secret_enc">, d: Pick<DeliveryRow, "event_id" | "body">, now: Date): Promise<Result> {
  const fail = (error: string, status: number | null = null): Result => ({ ok: false, status, error });
  const [url, secret] = await Promise.all([openText(env.SESSION_SECRET, endpoint.url_enc, "hook-url"), openText(env.SESSION_SECRET, endpoint.secret_enc, "hook-secret")]);
  if (!url || !secret || !d.body) return fail("cannot be read");
  if (!webhookUrl(url, env.APP_URL)) return fail("address not allowed");
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "Voxium-Webhooks/1", ...(await signedHeaders(secret, d.event_id, d.body, now)) },
      body: d.body,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      redirect: "manual",
    });
    await res.body?.cancel().catch(() => {});
    if (res.ok) return { ok: true, status: res.status, error: null };
    return fail(res.status >= 300 && res.status < 400 ? "redirect not followed" : "refused", res.status);
  } catch (err) {
    return fail((err as Error).name === "TimeoutError" ? "no answer in time" : "could not connect");
  }
}

/** The log's line for an attempt that was made. A payload is dropped once it was taken or given up. */
function record(env: Env, d: Pick<DeliveryRow, "id" | "attempts">, r: Result, now: Date, last = false): { statement: D1PreparedStatement; gaveUp: boolean } {
  const attempts = d.attempts + 1;
  const next = r.ok || last ? null : retryAt(attempts, now);
  const state = r.ok ? "delivered" : next ? "pending" : "failed";
  return {
    gaveUp: state === "failed",
    statement: env.DB.prepare("UPDATE webhook_deliveries SET state = ?, attempts = ?, status_code = ?, error = ?, next_at = ?, updated_at = ?, body = CASE WHEN ? THEN body END WHERE id = ?").bind(
      state, attempts, r.status, r.error, next && sqlTime(next), sqlTime(now), next ? 1 : 0, d.id,
    ),
  };
}

const payload = (id: string, type: string, org: { id: number; name: string }, data: object, now: Date) =>
  JSON.stringify({ id, type, created_at: now.toISOString(), organization: org, data });

const soon = (now: Date) => sqlTime(new Date(now.getTime() + CLAIM_MINUTES * 60_000));

/**
 * Tell the organization's endpoints about an event. `key` names the event among those of its type: raised again with the
 * same key, it is not sent again. Costs one query when no endpoint wants it. Returns how many took it. Never throws.
 */
export async function emitEvent(env: Env, orgId: number, type: WebhookEvent, key: string, data: object, now = new Date()): Promise<number> {
  try {
    const endpoints = (
      await env.DB.prepare(
        `SELECT e.*, o.account_login FROM webhook_endpoints e JOIN orgs o ON o.id = e.org_id
         WHERE e.org_id = ? AND e.active = 1 AND EXISTS (SELECT 1 FROM json_each(e.events) WHERE value = ?)`,
      )
        .bind(orgId, type)
        .all<EndpointRow & { account_login: string }>()
    ).results;
    if (!endpoints.length) return 0;
    const id = await eventId(orgId, type, key);
    const body = payload(id, type, { id: orgId, name: endpoints[0].account_login }, data, now);
    // Written down before it is sent, so that an event outlives a Worker that stops halfway.
    const rows = (
      await env.DB.prepare(
        `INSERT INTO webhook_deliveries (endpoint_id, event_id, event, body, next_at, created_at, updated_at)
         SELECT value, ?, ?, ?, ?, ?, ? FROM json_each(?) WHERE true ON CONFLICT (endpoint_id, event_id) DO NOTHING RETURNING id, endpoint_id`,
      )
        .bind(id, type, body, soon(now), sqlTime(now), sqlTime(now), JSON.stringify(endpoints.map((e) => e.id)))
        .all<{ id: number; endpoint_id: number }>()
    ).results;
    const done = await Promise.all(
      rows.map(async (row) => {
        const endpoint = endpoints.find((e) => e.id === row.endpoint_id)!;
        const result = await attempt(env, endpoint, { event_id: id, body }, now);
        const statements = [record(env, { id: row.id, attempts: 0 }, result, now).statement];
        if (result.ok && endpoint.failures > 0) statements.push(env.DB.prepare("UPDATE webhook_endpoints SET failures = 0 WHERE id = ?").bind(endpoint.id));
        return { ok: result.ok, statements };
      }),
    );
    if (done.length) await env.DB.batch(done.flatMap((d) => d.statements));
    return done.filter((d) => d.ok).length;
  } catch (err) {
    console.error("webhook event failed", type, (err as Error).message);
    return 0;
  }
}

/** Send a test to one endpoint, turned off or not. Tried once; it counts neither for nor against the endpoint. */
export async function sendTest(env: Env, org: { id: number; account_login: string }, endpoint: EndpointRow, now = new Date()): Promise<Result> {
  const id = `evt_${toHex(crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer)}`;
  const body = payload(id, TEST_EVENT, { id: org.id, name: org.account_login }, { message: "Voxium can reach this endpoint." }, now);
  const result = await attempt(env, endpoint, { event_id: id, body }, now);
  await env.DB.prepare(
    `INSERT INTO webhook_deliveries (endpoint_id, event_id, event, state, attempts, status_code, error, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
  )
    .bind(endpoint.id, id, TEST_EVENT, result.ok ? "delivered" : "failed", result.status, result.error, sqlTime(now), sqlTime(now))
    .run();
  return result;
}

/**
 * The hourly run's part: deliveries that are due, the oldest of each endpoint first, a bounded number. They are claimed
 * in one statement, so that two runs at once never send the same one. An endpoint whose deliveries keep being given up
 * is turned off, and the Owners are told. Returns how many were taken.
 */
export async function retryDeliveries(env: Env, now = new Date()): Promise<number> {
  const due = (
    await env.DB.prepare(
      `UPDATE webhook_deliveries SET next_at = ? WHERE state = 'pending' AND id IN (
         SELECT id FROM (SELECT d.id, ROW_NUMBER() OVER (PARTITION BY d.endpoint_id ORDER BY d.id) AS rn
                         FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id
                         WHERE d.state = 'pending' AND d.next_at <= ? AND e.active = 1)
         WHERE rn <= ? ORDER BY rn, id LIMIT ?) RETURNING *`,
    )
      .bind(soon(now), sqlTime(now), RETRY_PER_ENDPOINT, RETRY_BATCH)
      .all<DeliveryRow>()
  ).results;
  if (!due.length) return 0;
  const endpoints = (
    await env.DB.prepare("SELECT e.*, o.account_login FROM webhook_endpoints e JOIN orgs o ON o.id = e.org_id WHERE e.id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify([...new Set(due.map((d) => d.endpoint_id))]))
      .all<EndpointRow & { account_login: string }>()
  ).results;
  let taken = 0;
  const statements: D1PreparedStatement[] = [];
  const off: typeof endpoints = [];
  await Promise.all(
    endpoints.map(async (e) => {
      const mine = due.filter((d) => d.endpoint_id === e.id);
      const results = await Promise.all(mine.map((d) => attempt(env, e, d, now)));
      const ok = results.filter((r) => r.ok).length;
      const records = mine.map((d, i) => record(env, d, results[i], now));
      const gaveUp = records.filter((r) => r.gaveUp).length;
      taken += ok;
      statements.push(...records.map((r) => r.statement));
      const failures = ok ? 0 : e.failures + gaveUp;
      if (failures !== e.failures) statements.push(env.DB.prepare("UPDATE webhook_endpoints SET failures = ? WHERE id = ?").bind(failures, e.id));
      if (failures >= MAX_GIVEN_UP) off.push(e);
    }),
  );
  await env.DB.batch(statements);
  for (const e of off) if (await disableEndpoint(env.DB, e.id, now)) await tellOwners(env, e);
  return taken;
}

async function tellOwners(env: Env, e: EndpointRow & { account_login: string }): Promise<void> {
  await audit(env.DB, e.org_id, null, "webhook_turned_off", `${e.name} (${e.url_host}): ${MAX_GIVEN_UP} deliveries in a row were given up`);
  const text = [
    `Voxium turned off the webhook "${e.name}" of ${e.account_login}, which sends to ${e.url_host}.`,
    "",
    `Its last ${MAX_GIVEN_UP} deliveries failed, each tried ${MAX_ATTEMPTS} times over more than a day. Nothing is sent to it until an Owner turns it on again, and what happens in the meantime is not sent later.`,
    "",
    `See the delivery log, send a test and turn it on again: ${env.APP_URL}/orgs/${e.org_id}/settings#webhooks`,
    "",
    "You get this email as an Owner of the organization in Voxium.",
  ].join("\n");
  for (const to of await ownerEmails(env.DB, e.org_id)) await sendMail(env, { to, subject: `${e.account_login}: the webhook "${e.name}" was turned off`, text });
}
