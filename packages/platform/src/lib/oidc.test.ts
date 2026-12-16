import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { b64urlEncode } from "./crypto";
import { clientProblem, discover, exchange, fetchKeys, isPublicIssuer, issuerAddress, publicHttps, verifyIdToken, type Discovery, type Jwk } from "./oidc";

const ISSUER = "https://acme.okta.com";
const NOW = Date.parse("2026-12-15T12:00:00Z");
const at = NOW / 1000;
const b64 = (v: unknown) => b64urlEncode(JSON.stringify(v));

type Pair = { jwk: Jwk; key: CryptoKey };
async function rsa(kid: string, bits = 2048, name = "RSASSA-PKCS1-v1_5"): Promise<Pair> {
  const pair = (await crypto.subtle.generateKey({ name, modulusLength: bits, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const { kty, n, e } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { jwk: { kty, n, e, kid, use: "sig" }, key: pair.privateKey };
}
let good: Pair, other: Pair, weak: Pair, pss: Pair, ec: Pair;
beforeAll(async () => {
  [good, other, weak, pss] = [await rsa("k1"), await rsa("k2"), await rsa("k1", 1024), await rsa("p1", 2048, "RSA-PSS")];
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  ec = { jwk: { kty, crv, x, y, kid: "e1" }, key: pair.privateKey };
}, 60_000);

const CLAIMS = { iss: ISSUER, aud: "client", sub: "u1", exp: at + 300, iat: at, nonce: "n0", email: "Ann@Acme.com", email_verified: true, name: "Ann" };
async function sign(claims: object, header: object = { alg: "RS256", kid: "k1" }, pair = good, how: AlgorithmIdentifier | EcdsaParams | RsaPssParams = { name: "RSASSA-PKCS1-v1_5" }): Promise<string> {
  const data = `${b64(header)}.${b64(claims)}`;
  return `${data}.${b64urlEncode(new Uint8Array(await crypto.subtle.sign(how, pair.key, new TextEncoder().encode(data))))}`;
}
const check = (jwt: unknown, keys: Jwk[] = [good.jwk, other.jwk]) => verifyIdToken(jwt, { issuer: ISSUER, clientId: "client", nonce: "n0", keys }, NOW);
const claims = (over: object) => {
  const c: Record<string, unknown> = { ...CLAIMS, ...over };
  for (const k of Object.keys(c)) if (c[k] === undefined) delete c[k];
  return c;
};

describe("an ID token", () => {
  it("says who signed in when all of it holds", async () => {
    expect(await check(await sign(CLAIMS))).toEqual({ subject: "u1", email: "ann@acme.com", emailOk: true, emailSaid: true, hd: null, name: "Ann" });
    expect((await check(await sign(claims({ aud: ["client"], azp: "client" })))).subject).toBe("u1");
  });

  it("may be signed with PS256 or ES256", async () => {
    expect((await check(await sign(CLAIMS, { alg: "PS256", kid: "p1" }, pss, { name: "RSA-PSS", saltLength: 32 }), [pss.jwk])).subject).toBe("u1");
    expect((await check(await sign(CLAIMS, { alg: "ES256", kid: "e1" }, ec, { name: "ECDSA", hash: "SHA-256" }), [ec.jwk])).subject).toBe("u1");
  });

  it("is refused without a signature, or one made with the client secret or the public key as a secret", async () => {
    const body = b64(CLAIMS);
    await expect(check(`${b64({ alg: "none" })}.${body}.`)).rejects.toThrow("no signed ID token");
    await expect(check(`${b64({ alg: "none" })}.${body}.AAAA`)).rejects.toThrow("algorithm");
    for (const secret of ["client-secret", JSON.stringify(good.jwk)]) {
      const data = `${b64({ alg: "HS256", kid: "k1" })}.${body}`;
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const mac = b64urlEncode(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))));
      await expect(check(`${data}.${mac}`, [good.jwk, { kty: "oct", kid: "k1", k: b64urlEncode(secret) }])).rejects.toThrow("algorithm");
    }
    for (const alg of ["constructor", "__proto__", "rs256", 5]) await expect(check(`${b64({ alg })}.${body}.AAAA`)).rejects.toThrow("algorithm");
  });

  it("is refused when its signature is another key's, or it was changed after signing", async () => {
    await expect(check(await sign(CLAIMS, { alg: "RS256", kid: "k1" }, other))).rejects.toThrow("signature");
    const [h, , s] = (await sign(CLAIMS)).split(".");
    await expect(check(`${h}.${b64({ ...CLAIMS, sub: "u2" })}.${s}`)).rejects.toThrow("signature");
  });

  it("is refused when no published key fits it", async () => {
    await expect(check(await sign(CLAIMS, { alg: "RS256", kid: "nope" }))).rejects.toThrow("no published key");
    // Without a name, only a single key will do.
    await expect(check(await sign(CLAIMS, { alg: "RS256" }))).rejects.toThrow("no published key");
    expect((await check(await sign(CLAIMS, { alg: "RS256" }), [good.jwk])).subject).toBe("u1");
    await expect(check(await sign(CLAIMS, undefined, weak), [weak.jwk])).rejects.toThrow("no published key");
    await expect(check(await sign(CLAIMS), [{ ...good.jwk, alg: "RS512" }])).rejects.toThrow("no published key");
    await expect(check(await sign(CLAIMS, { alg: "ES256", kid: "k1" }))).rejects.toThrow("no published key");
    // The token cannot bring its own key.
    await expect(check(await sign(CLAIMS, { alg: "RS256", kid: "k9", jwk: other.jwk }, other))).rejects.toThrow("no published key");
  });

  const wrong: Array<[string, object, string]> = [
    ["from another issuer", { iss: "https://evil.example.com" }, "another issuer"],
    ["from the issuer with a slash more", { iss: `${ISSUER}/` }, "another issuer"],
    ["for another client", { aud: "someone-else" }, "another application"],
    ["for this client and another", { aud: ["client", "someone-else"] }, "another application"],
    ["for nobody", { aud: undefined }, "another application"],
    ["asked for by another client", { azp: "someone-else" }, "another application"],
    ["run out", { exp: at - 61 }, "run out"],
    ["without an end", { exp: undefined }, "run out"],
    ["with an end that is no number", { exp: "9999999999" }, "run out"],
    ["made in the future", { iat: at + 120 }, "just now"],
    ["made long ago", { iat: at - 700 }, "just now"],
    ["without a time", { iat: undefined }, "just now"],
    ["not valid yet", { nbf: at + 120 }, "count yet"],
    ["of another sign-in", { nonce: "n1" }, "another sign-in"],
    ["without a nonce", { nonce: undefined }, "another sign-in"],
    ["about nobody", { sub: "" }, "who signed in"],
    ["about a number", { sub: 7 }, "who signed in"],
  ];
  it.each(wrong)("is refused %s", async (_name, over, why) => {
    await expect(check(await sign(claims(over)))).rejects.toThrow(why);
  });

  it("is refused when it is of another kind, or no token at all", async () => {
    await expect(check(await sign(CLAIMS, { alg: "RS256", kid: "k1", typ: "at+jwt" }))).rejects.toThrow("another kind");
    await expect(check(await sign(CLAIMS, { alg: "RS256", kid: "k1", crit: ["b64"], b64: false }))).rejects.toThrow("another kind");
    for (const t of [undefined, null, 5, "", "a.b", "a.b.c.d", "!.!.!", `${b64("x")}.${b64("y")}.AAAA`, "x".repeat(200_000)]) await expect(check(t)).rejects.toThrow();
  });

  it("says when its address is unverified or not an address", async () => {
    expect((await check(await sign(claims({ email_verified: false })))).emailOk).toBe(false);
    expect((await check(await sign(claims({ email_verified: "false" })))).emailOk).toBe(false);
    expect(await check(await sign(claims({ email_verified: undefined })))).toMatchObject({ emailOk: true, emailSaid: false });
    for (const email of ["a@acme.com, b@evil.com", "a@evil.com\u0000@acme.com", "acme.com", ["a@acme.com"], 'x"@acme.com']) expect((await check(await sign(claims({ email })))).email).toBeNull();
  });
});

describe("a provider's addresses", () => {
  it("are public https host names only", () => {
    for (const bad of ["http://acme.okta.com", "https://localhost", "https://127.0.0.1", "https://2130706433", "https://0x7f.1", "https://[::1]", "https://10.0.0.1", "https://169.254.169.254/latest", "https://idp.internal", "https://idp.local", "https://u:p@acme.okta.com", "https://acme.okta.com:8443", "https://intranet", "ftp://acme.okta.com", "https://acme.okta.com#x", "", null, 5]) {
      expect(publicHttps(bad), String(bad)).toBeNull();
    }
    expect(publicHttps("https://b2c.example.com/token?p=policy")?.search).toBe("?p=policy");
    expect(issuerAddress(" https://Acme.okta.com/ ")).toBe(ISSUER);
    expect(issuerAddress(`${ISSUER}/oauth2/default/.well-known/openid-configuration`)).toBe(`${ISSUER}/oauth2/default`);
    expect(issuerAddress(`${ISSUER}?x=1`)).toBeNull();
  });

  it("are not those of a provider anyone can join", () => {
    for (const i of ["https://gitlab.com", "https://login.microsoftonline.com/common/v2.0", "https://login.microsoftonline.com/organizations/v2.0", "https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0", "https://appleid.apple.com"]) expect(isPublicIssuer(i), i).toBe(true);
    for (const i of [ISSUER, "https://accounts.google.com", "https://login.microsoftonline.com/6f7f0c2e-1111-4222-8333-444455556666/v2.0", "https://gitlab.com.acme.com"]) expect(isPublicIssuer(i), i).toBe(false);
  });
});

describe("asking a provider", () => {
  let answers: Record<string, () => Response | Promise<Response>>;
  let asked: Array<{ url: string; init: RequestInit }>;
  const json = (v: unknown, status = 200) => () => new Response(JSON.stringify(v), { status });
  const doc = (over: object = {}) => ({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: "https://keys.example.com/jwks", userinfo_endpoint: `${ISSUER}/userinfo`, ...over });
  const WELL = `${ISSUER}/.well-known/openid-configuration`;
  beforeEach(() => {
    asked = [];
    answers = { [WELL]: json(doc()) };
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      asked.push({ url, init });
      if (!answers[url]) throw new Error(`unexpected ${url}`);
      return answers[url]();
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads its discovery document, with a time limit and no redirects", async () => {
    const d = await discover(ISSUER);
    expect([d.issuer, d.token.href, d.keys.href, d.auth]).toEqual([ISSUER, `${ISSUER}/token`, "https://keys.example.com/jwks", ["basic"]]);
    expect(asked[0].init.redirect).toBe("manual");
    expect(asked[0].init.signal).toBeInstanceOf(AbortSignal);
    answers[WELL] = () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example.com" } });
    await expect(discover(ISSUER)).rejects.toThrow("does not follow");
    expect(asked).toHaveLength(2);
  });

  it("refuses a document that is too large, about another issuer, or names private addresses", async () => {
    answers[WELL] = () => new Response("x".repeat(70_000));
    await expect(discover(ISSUER)).rejects.toThrow("too large");
    answers[WELL] = json(doc({ issuer: "https://login.example.com" }));
    await expect(discover(ISSUER)).rejects.toThrow("another issuer");
    for (const over of [{ token_endpoint: "http://acme.okta.com/token" }, { jwks_uri: "https://169.254.169.254/keys" }, { authorization_endpoint: "javascript:alert(1)" }, { jwks_uri: undefined }]) {
      answers[WELL] = json(doc(over));
      await expect(discover(ISSUER)).rejects.toThrow("public https");
    }
    answers[WELL] = json(doc({ token_endpoint_auth_methods_supported: ["private_key_jwt"] }));
    await expect(discover(ISSUER)).rejects.toThrow("client secret");
    answers[WELL] = () => new Response("<html>");
    await expect(discover(ISSUER)).rejects.toThrow("not what OpenID Connect");
    answers[WELL] = json({}, 404);
    await expect(discover(ISSUER)).rejects.toThrow("404");
  });

  const found = async (over: object = {}): Promise<Discovery> => {
    answers[WELL] = json(doc(over));
    return discover(ISSUER);
  };

  it("takes only keys that check signatures", async () => {
    const d = await found();
    answers["https://keys.example.com/jwks"] = json({ keys: [good.jwk, { ...other.jwk, use: "enc" }, { kty: "oct", k: "AAAA" }, null] });
    expect((await fetchKeys(d)).map((k) => k.kid)).toEqual(["k1"]);
    answers["https://keys.example.com/jwks"] = json({});
    await expect(fetchKeys(d)).rejects.toThrow("keys");
  });

  it("gives the secret the way the provider takes it, and says when it is refused", async () => {
    const d = await found({ token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"] });
    answers[`${ISSUER}/token`] = json({ error: "invalid_client" }, 401);
    expect(await clientProblem(d, { id: "client", secret: "s:é" }, "https://vx.test/cb")).toContain("did not take");
    const [, basic, post] = asked;
    expect(new Headers(basic.init.headers).get("authorization")).toBe(`Basic ${btoa("client:s%3A%C3%A9")}`);
    expect(String(basic.init.body)).not.toContain("secret");
    expect(new URLSearchParams(String(post.init.body)).get("client_secret")).toBe("s:é");
    // It knows the client, and only the made-up code is wrong.
    answers[`${ISSUER}/token`] = json({ error: "invalid_grant" }, 400);
    expect(await clientProblem(d, { id: "client", secret: "s" }, "https://vx.test/cb")).toBeNull();
  });

  it("reads an address the token leaves out from userinfo, about the same person only", async () => {
    const d = await found();
    const go = () => exchange(d, { id: "client", secret: "s" }, { code: "c", verifier: "v", nonce: "n0", redirectUri: "https://vx.test/cb" }, NOW);
    answers["https://keys.example.com/jwks"] = json({ keys: [good.jwk] });
    answers[`${ISSUER}/token`] = json({ id_token: await sign(claims({ email: undefined, email_verified: undefined })), access_token: "at" });
    answers[`${ISSUER}/userinfo`] = json({ sub: "u1", email: "ann@acme.com", email_verified: true });
    expect(await go()).toMatchObject({ email: "ann@acme.com", emailOk: true });
    answers[`${ISSUER}/userinfo`] = json({ sub: "u2", email: "boss@acme.com" });
    expect((await go()).email).toBeNull();
    // Said there only, an unverified address is still unverified, and never replaces the token's.
    answers[`${ISSUER}/token`] = json({ id_token: await sign(claims({ email_verified: undefined })), access_token: "at" });
    answers[`${ISSUER}/userinfo`] = json({ sub: "u1", email: "boss@acme.com", email_verified: false });
    expect(await go()).toMatchObject({ email: "ann@acme.com", emailOk: false });
    answers[`${ISSUER}/token`] = json({ error: "invalid_grant" }, 400);
    await expect(go()).rejects.toThrow("did not confirm");
  });
});
