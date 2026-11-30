import { b64urlEncode } from "./crypto";
import type { Env } from "./env";
import type { Provider } from "./accounts";

/**
 * Signing in with Google and GitLab.com: OAuth's authorization code flow with PKCE, and a state that is a random value in
 * a short-lived, http-only cookie, which also says whether this is a sign-in or a link to the account already signed in.
 * Only the person's id at the provider, name and email are read.
 */

export const OAUTH_COOKIE = "voxium_oauth";
export type OAuthMode = "login" | "link";

interface ProviderConfig {
  authorize: string;
  token: string;
  scope: string;
  clientId: (env: Env) => string | undefined;
  clientSecret: (env: Env) => string | undefined;
}

const PROVIDERS: Record<Provider, ProviderConfig> = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scope: "openid email profile",
    clientId: (e) => e.GOOGLE_CLIENT_ID,
    clientSecret: (e) => e.GOOGLE_CLIENT_SECRET,
  },
  gitlab: {
    authorize: "https://gitlab.com/oauth/authorize",
    token: "https://gitlab.com/oauth/token",
    scope: "read_user",
    clientId: (e) => e.GITLAB_CLIENT_ID,
    clientSecret: (e) => e.GITLAB_CLIENT_SECRET,
  },
};

export const isProvider = (p: string): p is Provider => p === "google" || p === "gitlab";
export const providerEnabled = (env: Env, p: Provider) => !!PROVIDERS[p].clientId(env) && !!PROVIDERS[p].clientSecret(env);
export const callbackUrl = (env: Env, p: Provider) => `${env.APP_URL}/api/auth/oauth/${p}/callback`;

async function challenge(verifier: string): Promise<string> {
  return b64urlEncode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
}

/** Where to send the browser, and the cookie that remembers this attempt. */
export async function startOAuth(env: Env, p: Provider, mode: OAuthMode): Promise<{ url: string; cookie: string }> {
  const cfg = PROVIDERS[p];
  const state = b64urlEncode(crypto.getRandomValues(new Uint8Array(24)));
  const verifier = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
  const url = new URL(cfg.authorize);
  url.searchParams.set("client_id", cfg.clientId(env)!);
  url.searchParams.set("redirect_uri", callbackUrl(env, p));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", cfg.scope);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", await challenge(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  if (p === "google") url.searchParams.set("prompt", "select_account");
  return { url: url.toString(), cookie: [p, mode, state, verifier].join(".") };
}

/** The attempt the cookie remembers, when the provider sent back its state. */
export function readOAuthCookie(cookie: string | undefined, p: Provider, state: string | null): { mode: OAuthMode; verifier: string } | null {
  const [cp, mode, s, verifier] = (cookie ?? "").split(".");
  if (cp !== p || (mode !== "login" && mode !== "link") || !s || !verifier || !state || s.length !== state.length) return null;
  let diff = 0;
  for (let i = 0; i < s.length; i++) diff |= s.charCodeAt(i) ^ state.charCodeAt(i);
  return diff === 0 ? { mode, verifier } : null;
}

export interface OAuthProfile {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
  username: string;
  avatar: string | null;
}

/** Trade the code for a token, and read who signed in. Throws when the provider does not confirm it. */
export async function finishOAuth(env: Env, p: Provider, code: string, verifier: string): Promise<OAuthProfile> {
  const cfg = PROVIDERS[p];
  const res = await fetch(cfg.token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: callbackUrl(env, p),
      client_id: cfg.clientId(env)!,
      client_secret: cfg.clientSecret(env)!,
      code_verifier: verifier,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const token = ((await res.json()) as { access_token?: string }).access_token;
  if (!res.ok || !token) throw new Error(`${p} did not give a token`);
  const auth = { authorization: `Bearer ${token}`, accept: "application/json" };
  if (p === "google") {
    const u = (await (await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: auth, signal: AbortSignal.timeout(10_000) })).json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    if (!u.sub) throw new Error("google did not say who signed in");
    return { subject: u.sub, email: u.email?.toLowerCase() ?? null, emailVerified: u.email_verified === true, name: u.name ?? null, username: u.email?.toLowerCase().split("@")[0] ?? "google", avatar: u.picture ?? null };
  }
  const u = (await (await fetch("https://gitlab.com/api/v4/user", { headers: auth, signal: AbortSignal.timeout(10_000) })).json()) as {
    id?: number;
    username?: string;
    name?: string;
    email?: string;
    confirmed_at?: string | null;
    avatar_url?: string;
  };
  if (!u.id || !u.username) throw new Error("gitlab did not say who signed in");
  return { subject: String(u.id), email: u.email?.toLowerCase() ?? null, emailVerified: !!u.email && !!u.confirmed_at, name: u.name ?? null, username: u.username, avatar: u.avatar_url ?? null };
}
