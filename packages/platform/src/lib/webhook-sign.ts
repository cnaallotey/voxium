import { safeEqual } from "./crypto";

/**
 * How Voxium signs what it sends, after the Standard Webhooks specification (standardwebhooks.com), so that receivers
 * can use its libraries: HMAC-SHA256 over "id.timestamp.body" with the secret's bytes, as "v1," and base64. The id
 * stays the same when a delivery is tried again; the timestamp, in seconds, is that of the attempt.
 */
export const ID_HEADER = "webhook-id";
export const TIMESTAMP_HEADER = "webhook-timestamp";
export const SIGNATURE_HEADER = "webhook-signature";
export const SECRET_PREFIX = "whsec_";
/** A receiver should refuse a timestamp further off than this, so that a delivery someone recorded cannot be sent again later. */
export const TOLERANCE_S = 300;

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

/** A new signing secret: 32 random bytes. */
export const newSigningSecret = () => `${SECRET_PREFIX}${b64(crypto.getRandomValues(new Uint8Array(32)))}`;

export async function signature(secret: string, id: string, timestamp: number, body: string): Promise<string> {
  const raw = Uint8Array.from(atob(secret.slice(SECRET_PREFIX.length)), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  return `v1,${b64(new Uint8Array(mac))}`;
}

export async function signedHeaders(secret: string, id: string, body: string, now: Date): Promise<Record<string, string>> {
  const timestamp = Math.floor(now.getTime() / 1000);
  return { [ID_HEADER]: id, [TIMESTAMP_HEADER]: String(timestamp), [SIGNATURE_HEADER]: await signature(secret, id, timestamp, body) };
}

/** What a receiver does. Voxium itself only uses it in tests, which hold the docs' recipe to what is sent. */
export async function verifySignature(secret: string, headers: Headers, body: string, now: Date): Promise<boolean> {
  const id = headers.get(ID_HEADER);
  const timestamp = Number(headers.get(TIMESTAMP_HEADER));
  const given = headers.get(SIGNATURE_HEADER);
  if (!id || !given || !Number.isInteger(timestamp) || Math.abs(now.getTime() / 1000 - timestamp) > TOLERANCE_S) return false;
  const expected = await signature(secret, id, timestamp, body);
  return given.split(" ").some((s) => safeEqual(s, expected));
}
