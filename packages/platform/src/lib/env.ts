import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "./d1";

export interface Env {
  DB: D1Database;
  APP_URL: string;
  GITHUB_APP_ID: string;
  GITHUB_APP_SLUG: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GITHUB_WEBHOOK_SECRET: string;
  GITHUB_APP_PRIVATE_KEY: string;
  SESSION_SECRET: string;
  /** The send_email binding of the weekly digest, and the address it sends from. Without them, no email is sent. */
  EMAIL?: unknown;
  EMAIL_FROM?: string;
  /** Resend's API key, for sign-up, password resets, invitations and the weekly email. */
  RESEND_API_KEY?: string;
  /** The verified addresses of this Voxium's operators, comma separated. They see /admin. */
  ADMIN_EMAILS?: string;
  /** OAuth apps for signing in with Google and GitLab.com. Without them, those buttons are not shown. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITLAB_CLIENT_ID?: string;
  GITLAB_CLIENT_SECRET?: string;
  /** Published CLI that setup pull requests may run, such as "voxium@1.2.3". Empty means none. */
  VOXIUM_CLI_PACKAGE?: string;
  /** Key for the advisory review of pull requests. Without it, no review runs, whatever a repository has turned on. */
  ANTHROPIC_API_KEY?: string;
  /**
   * Chargebee: the site (the name before .chargebee.com) and its API key. Without both, billing is off and no plan
   * limits anything. The webhook user and password are the Basic authentication set on Chargebee's webhook.
   */
  CHARGEBEE_SITE?: string;
  CHARGEBEE_API_KEY?: string;
  CHARGEBEE_WEBHOOK_USER?: string;
  CHARGEBEE_WEBHOOK_PASSWORD?: string;
  /** Ringline's secret key (sk_…), which signs a signed-in person's id. Without it, Ringline sees everyone as anonymous. */
  RINGLINE_SECRET_KEY?: string;
}

/** Only call inside a request handler. Bindings do not exist at build time. */
export function getEnv(): Env {
  return getCloudflareContext().env as unknown as Env;
}

export function waitUntil(p: Promise<unknown>): void {
  getCloudflareContext().ctx.waitUntil(p);
}
