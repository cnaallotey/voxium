/*
 * Ringline (ringline.clientra.tech): shows the team who is on the site and what page they are on, and lets the team
 * offer them a voice call in the browser. The public key is safe in a page. The secret key (RINGLINE_SECRET_KEY) stays
 * on the server and only signs a signed-in person's id, so Ringline can trust who they are.
 */

export const RINGLINE_PUBLIC_KEY = "pk_live_0afda12f4009ee73459577c1";
export const RINGLINE_API = "https://api.ringline.clientra.tech";
export const RINGLINE_SCRIPT = "https://ringline.clientra.tech/ringline.js";

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The signature Ringline.identify needs: an HMAC-SHA256 of the user id, keyed with the SHA-256 of the secret key
 * written as hex. Web Crypto, so it runs in the Workers runtime.
 */
export async function ringlineSignature(secretKey: string, userId: string): Promise<string> {
  const enc = new TextEncoder();
  const keyHex = hex(await crypto.subtle.digest("SHA-256", enc.encode(secretKey)));
  const key = await crypto.subtle.importKey("raw", enc.encode(keyHex), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(userId)));
}

/** JSON that is safe inside an inline <script>: a name such as "</script>" cannot end the script early. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export type RinglineIdentity = { id: string; name: string; signature: string };

/**
 * The inline part of the snippet: the queue, init, identify for a signed-in person, and shutdown when someone signs
 * out, so the next person on this browser starts fresh.
 */
export function ringlineBootstrap(identity: RinglineIdentity | null): string {
  const lines = [
    "window.Ringline = window.Ringline || { q: [] };",
    '["init", "identify", "track", "setPreferences", "shutdown"].forEach(function (m) {',
    "  window.Ringline[m] = window.Ringline[m] || function () { window.Ringline.q.push([m, [].slice.call(arguments)]); };",
    "});",
    `Ringline.init(${scriptJson({ publicKey: RINGLINE_PUBLIC_KEY, apiBase: RINGLINE_API })});`,
  ];
  if (identity) lines.push(`Ringline.identify(${scriptJson(identity.id)}, ${scriptJson({ name: identity.name })}, ${scriptJson(identity.signature)});`);
  lines.push(
    "document.addEventListener('submit', function (e) {",
    "  var f = e.target; if (f && f.getAttribute && f.getAttribute('action') === '/api/auth/logout') Ringline.shutdown();",
    "}, true);",
  );
  return lines.join("\n");
}
