import { b64urlDecode, safeEqual } from "./crypto";
import { isEmail, normalEmail } from "./accounts";
import { gitlabBase } from "./gitlab";

/**
 * OpenID Connect with an organization's own provider. Its address is someone's input, and so is everything its
 * discovery document names, so each request goes only over https to a public host name, follows no redirect, and is cut
 * off after a few seconds or too many bytes; the Worker's fetch is strictly public besides. An ID token counts only when
 * one of the provider's published keys signed it, with an asymmetric algorithm, for this client, this sign-in and now.
 */

const TIMEOUT_MS = 8_000;
const MAX_DISCOVERY = 64 * 1024;
const MAX_KEYS = 256 * 1024;
const MAX_TOKEN = 128 * 1024;
/** How far the provider's clock may be off, in seconds. */
const SKEW = 60;
/** An ID token comes straight from the provider for the code just given, so one made longer ago than this is not it. */
const MAX_AGE = 600;

/** What went wrong, in words an Owner can act on. Never holds a secret or a token. */
export class OidcError extends Error {}

/** An https address on a public host name, as an OIDC document may name one, or null. GitLab's check decides the host. */
export function publicHttps(input: unknown): URL | null {
  if (typeof input !== "string" || input.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || (url.port && url.port !== "443")) return null;
  return gitlabBase(`https://${url.hostname}`) ? url : null;
}

/** An issuer as Owners type it: the address itself, with or without the discovery document's path at its end. */
export function issuerAddress(input: string): string | null {
  const url = publicHttps(input);
  if (!url || url.search) return null;
  return gitlabBase(`${url.origin}${url.pathname.replace(/\/\.well-known\/openid-configuration\/?$/, "")}`);
}

/**
 * Providers anyone can have an account with. Their word that an address is verified says who read its mail once, not who
 * works at the company now, so they cannot be an organization's own. Google is one too, but says which Workspace an
 * account belongs to (hd), which verifyIdToken requires.
 */
const PUBLIC_ISSUERS = /^https:\/\/(gitlab\.com|github\.com|token\.actions\.githubusercontent\.com|appleid\.apple\.com|www\.facebook\.com|facebook\.com|www\.linkedin\.com|login\.yahoo\.com|login\.salesforce\.com|sts\.windows\.net\/9188040d-6c67-4c5b-b112-36a304b66dad|login\.microsoftonline\.com\/(common|organizations|consumers|9188040d-6c67-4c5b-b112-36a304b66dad))(\/|$)/i;
export const isPublicIssuer = (issuer: string) => PUBLIC_ISSUERS.test(issuer);
export const isGoogle = (issuer: string) => /^https:\/\/accounts\.google\.com\/?$/.test(issuer);

/** A request to an address from a provider's document, with the limits above. Redirects come back as they are: refused. */
async function ask(url: URL, max: number, what: string, init: RequestInit = {}): Promise<{ status: number; text: string }> {
  if (!publicHttps(url.toString())) throw new OidcError(`The provider's ${what} is not a public https address.`);
  let res: Response;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    // "error" would be simpler, but Workers refuse it.
    res = await fetch(url.toString(), { ...init, headers: { accept: "application/json", ...(init.headers ?? {}) }, redirect: "manual", signal });
  } catch {
    throw new OidcError(`The provider's ${what} could not be reached.`);
  }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) throw new OidcError(`The provider's ${what} redirects elsewhere, which Voxium does not follow. Use its final address.`);
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => {});
        throw new OidcError(`The provider's ${what} is too large.`);
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch (err) {
    throw err instanceof OidcError ? err : new OidcError(`The provider's ${what} could not be read.`);
  }
  return { status: res.status, text: text + decoder.decode() };
}

function object(text: string, what: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // Said below.
  }
  throw new OidcError(`The provider's ${what} is not what OpenID Connect describes.`);
}

export interface Discovery {
  /** Exactly as the provider writes it: an ID token's issuer must be this. */
  issuer: string;
  authorize: URL;
  token: URL;
  keys: URL;
  userinfo: URL | null;
  /** How the provider takes the client secret: in the Authorization header first, when it can. */
  auth: Array<"basic" | "post">;
}

/** Read a provider's discovery document. It must be about the very issuer it was asked for. */
export async function discover(issuer: string): Promise<Discovery> {
  const base = issuer.replace(/\/$/, "");
  const url = publicHttps(`${base}/.well-known/openid-configuration`);
  if (!url) throw new OidcError("The issuer must be an https address on a public host name.");
  const res = await ask(url, MAX_DISCOVERY, "discovery document");
  if (res.status !== 200) throw new OidcError(`There is no discovery document at ${url.toString()}: it answered ${res.status}.`);
  const d = object(res.text, "discovery document");
  if (typeof d.issuer !== "string" || d.issuer.replace(/\/$/, "") !== base) throw new OidcError("The discovery document is for another issuer. Copy the issuer address exactly as your provider shows it.");
  const authorize = publicHttps(d.authorization_endpoint);
  const token = publicHttps(d.token_endpoint);
  const keys = publicHttps(d.jwks_uri);
  if (!authorize || !token || !keys) throw new OidcError("The discovery document does not name public https addresses for signing in, tokens and keys.");
  const methods = Array.isArray(d.token_endpoint_auth_methods_supported) ? d.token_endpoint_auth_methods_supported : ["client_secret_basic"];
  const auth = ([["client_secret_basic", "basic"], ["client_secret_post", "post"]] as const).filter(([m]) => methods.includes(m)).map(([, a]) => a);
  if (!auth.length) throw new OidcError("The provider takes no client secret, which Voxium signs in with.");
  return { issuer: d.issuer, authorize, token, keys, userinfo: publicHttps(d.userinfo_endpoint), auth };
}

// ---- Keys and signatures ----

const ALGS: Record<string, { kty: "RSA" | "EC"; crv?: string; import: RsaHashedImportParams | EcKeyImportParams; verify: AlgorithmIdentifier | RsaPssParams | EcdsaParams }> = {};
for (const bits of [256, 384, 512]) {
  const hash = `SHA-${bits}`;
  ALGS[`RS${bits}`] = { kty: "RSA", import: { name: "RSASSA-PKCS1-v1_5", hash }, verify: { name: "RSASSA-PKCS1-v1_5" } };
  ALGS[`PS${bits}`] = { kty: "RSA", import: { name: "RSA-PSS", hash }, verify: { name: "RSA-PSS", saltLength: bits / 8 } };
}
ALGS.ES256 = { kty: "EC", crv: "P-256", import: { name: "ECDSA", namedCurve: "P-256" }, verify: { name: "ECDSA", hash: "SHA-256" } };
ALGS.ES384 = { kty: "EC", crv: "P-384", import: { name: "ECDSA", namedCurve: "P-384" }, verify: { name: "ECDSA", hash: "SHA-384" } };

export type Jwk = JsonWebKey & { kid?: string };

/** The provider's published keys that can check a signature. */
export async function fetchKeys(d: Discovery): Promise<Jwk[]> {
  const res = await ask(d.keys, MAX_KEYS, "list of keys");
  const keys = res.status === 200 ? object(res.text, "list of keys").keys : null;
  if (!Array.isArray(keys)) throw new OidcError("The provider's list of keys could not be read.");
  return (keys as Jwk[]).filter((k) => k && typeof k === "object" && (k.kty === "RSA" || k.kty === "EC") && (k.use === undefined || k.use === "sig"));
}

const strip = (b64url: string) => b64url.replace(/=+$/, "");

/** The one key a token names, fit for its algorithm. A token that names none is only good when there is just one. */
function keyFor(keys: Jwk[], alg: string, kid: unknown): Jwk | null {
  const want = ALGS[alg];
  const fit = keys.filter((k) => k.kty === want.kty && (!want.crv || k.crv === want.crv) && (k.alg === undefined || k.alg === alg));
  const named = kid === undefined ? fit : fit.filter((k) => k.kid === kid);
  const key = named.length === 1 ? named[0] : null;
  // A key under 2048 bits can be broken: 256 bytes of modulus is 342 characters.
  return key && (key.kty !== "RSA" || strip(key.n ?? "").length >= 342) ? key : null;
}

export interface IdClaims {
  subject: string;
  /** Lower case. Null when the token says none. */
  email: string | null;
  /** False only when the provider says the address is not verified. Some, such as Entra ID, say nothing. */
  emailOk: boolean;
  /** Whether the provider said anything about that at all. */
  emailSaid: boolean;
  /** Google's Workspace domain of the account. */
  hd: string | null;
  name: string | null;
}

const said = (v: unknown) => v === undefined || v === true || v === "true";
const emailOf = (v: unknown) => (typeof v === "string" && isEmail(normalEmail(v)) ? normalEmail(v) : null);

/**
 * Who an ID token says signed in, once every part of it holds: the signature by one of the provider's keys, its issuer,
 * that it is for this client alone, its times, and this sign-in's nonce. Throws OidcError otherwise.
 */
export async function verifyIdToken(jwt: unknown, want: { issuer: string; clientId: string; nonce: string; keys: Jwk[] }, now = Date.now()): Promise<IdClaims> {
  const bad = (why: string) => new OidcError(`The provider's answer was not accepted: ${why}.`);
  const parts = typeof jwt === "string" && jwt.length <= MAX_TOKEN ? jwt.split(".") : [];
  if (parts.length !== 3 || !parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) throw bad("it has no signed ID token");
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    const read = (p: string) => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(b64urlDecode(p)));
    header = read(parts[0]);
    claims = read(parts[1]);
    if (!header || typeof header !== "object" || !claims || typeof claims !== "object" || Array.isArray(claims)) throw new Error();
  } catch {
    throw bad("its ID token cannot be read");
  }
  // The algorithm comes from the token, so only these are taken: never none, and never one keyed by the client secret.
  const alg = typeof header.alg === "string" && Object.hasOwn(ALGS, header.alg) ? header.alg : null;
  if (!alg) throw bad("its ID token is not signed with an algorithm Voxium accepts");
  if (header.crit !== undefined || (header.typ !== undefined && String(header.typ).toUpperCase() !== "JWT")) throw bad("its ID token is of another kind");
  const jwk = keyFor(want.keys, alg, header.kid);
  if (!jwk) throw bad("no published key matches its ID token");
  let signed = false;
  try {
    // Only the public parts: the key's own alg, use and key_ops were looked at above and could make the import fail.
    const bare: JsonWebKey = jwk.kty === "RSA" ? { kty: "RSA", n: jwk.n, e: jwk.e } : { kty: "EC", crv: jwk.crv, x: jwk.x, y: jwk.y };
    const key = await crypto.subtle.importKey("jwk", bare, ALGS[alg].import, false, ["verify"]);
    signed = await crypto.subtle.verify(ALGS[alg].verify, key, b64urlDecode(parts[2]) as BufferSource, new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    // Not signed, then.
  }
  if (!signed) throw bad("the signature of its ID token is wrong");

  if (claims.iss !== want.issuer) throw bad("its ID token is from another issuer");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (aud.length !== 1 || aud[0] !== want.clientId) throw bad("its ID token is for another application");
  if (claims.azp !== undefined && claims.azp !== want.clientId) throw bad("its ID token was asked for by another application");
  const at = now / 1000;
  const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  if (!time(claims.exp) || claims.exp <= at - SKEW) throw bad("its ID token has run out");
  if (!time(claims.iat) || claims.iat > at + SKEW || claims.iat < at - MAX_AGE) throw bad("its ID token was not made just now. Check the provider's clock");
  if (claims.nbf !== undefined && (!time(claims.nbf) || claims.nbf > at + SKEW)) throw bad("its ID token does not count yet");
  if (typeof claims.nonce !== "string" || !safeEqual(claims.nonce, want.nonce)) throw bad("its ID token is from another sign-in");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) throw bad("its ID token does not say who signed in");
  return {
    subject: claims.sub,
    email: emailOf(claims.email),
    emailOk: said(claims.email_verified),
    emailSaid: claims.email_verified !== undefined,
    hd: typeof claims.hd === "string" ? claims.hd.toLowerCase() : null,
    name: typeof claims.name === "string" ? claims.name.replace(/[\p{C}]+/gu, " ").trim().slice(0, 100) || null : null,
  };
}

// ---- The token endpoint ----

export interface Client {
  id: string;
  secret: string;
}

const formEncode = (s: string) => new URLSearchParams({ x: s }).toString().slice(2);

/**
 * Ask the token endpoint, with the client secret as the provider takes it. One that lists both ways may still hold an
 * application to one of them, so a refusal of the client is tried the other way; a code is not spent by it.
 */
async function askToken(d: Discovery, client: Client, fields: Record<string, string>): Promise<{ ok: boolean; refused: boolean; body: Record<string, unknown> }> {
  let out = { ok: false, refused: false, body: {} as Record<string, unknown> };
  for (const how of d.auth) {
    const body = new URLSearchParams({ ...fields, ...(how === "post" ? { client_id: client.id, client_secret: client.secret } : {}) });
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (how === "basic") headers.authorization = `Basic ${btoa(`${formEncode(client.id)}:${formEncode(client.secret)}`)}`;
    const res = await ask(d.token, MAX_TOKEN, "token address", { method: "POST", headers, body: body.toString() });
    let parsed: Record<string, unknown> = {};
    try {
      parsed = object(res.text, "answer");
    } catch {
      // An error page: the status says enough.
    }
    out = { ok: res.status === 200, refused: res.status === 401 || parsed.error === "invalid_client" || parsed.error === "unauthorized_client", body: parsed };
    if (!out.refused) break;
  }
  return out;
}

/** Whether the provider takes this client id and secret, asked with a code that cannot be one. Null when it does. */
export async function clientProblem(d: Discovery, client: Client, redirectUri: string): Promise<string | null> {
  const r = await askToken(d, client, { grant_type: "authorization_code", code: "voxium-connection-test", redirect_uri: redirectUri, code_verifier: "voxium-connection-test-voxium-connection-test" });
  return r.refused ? "The provider did not take that client id and secret." : null;
}

/** Trade a code for the ID token, and check it. Its address, or whether that is verified, may only be in the provider's userinfo. */
export async function exchange(d: Discovery, client: Client, a: { code: string; verifier: string; nonce: string; redirectUri: string }, now = Date.now()): Promise<IdClaims> {
  const r = await askToken(d, client, { grant_type: "authorization_code", code: a.code, redirect_uri: a.redirectUri, code_verifier: a.verifier });
  if (r.refused) throw new OidcError("The provider no longer takes Voxium's client secret. An Owner can set a new one.");
  if (!r.ok) throw new OidcError("The provider did not confirm the sign-in. Try again.");
  const claims = await verifyIdToken(r.body.id_token, { issuer: d.issuer, clientId: client.id, nonce: a.nonce, keys: await fetchKeys(d) }, now);
  if ((claims.email && claims.emailSaid) || !d.userinfo || typeof r.body.access_token !== "string" || !/^[\x21-\x7e]+$/.test(r.body.access_token)) return claims;
  let u: Record<string, unknown>;
  try {
    const res = await ask(d.userinfo, MAX_TOKEN, "userinfo address", { headers: { authorization: `Bearer ${r.body.access_token}` } });
    u = res.status === 200 ? object(res.text, "userinfo") : {};
  } catch {
    u = {};
  }
  // About the same person as the signed token, or it says nothing. The token's own address is never replaced.
  if (u.sub !== claims.subject) return claims;
  return { ...claims, email: claims.email ?? emailOf(u.email), emailOk: claims.emailOk && said(u.email_verified) };
}
