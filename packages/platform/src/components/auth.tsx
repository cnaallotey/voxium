import type { ReactNode } from "react";
import { getEnv } from "@/lib/env";
import { providerEnabled } from "@/lib/oauth";
import { Icon } from "./marketing";
import { AuthScene } from "./auth-scene";

/** A card for the sign-in pages: a title, what went wrong if anything, and the form. */
export function AuthCard({ title, lead, error, notice, children }: { title: string; lead?: ReactNode; error?: string; notice?: ReactNode; children: ReactNode }) {
  return (
    <div className="mk-auth">
      <AuthScene />
      <div className="mk-auth-side">
      <div className="mk-auth-card">
        <h1>{title}</h1>
        {lead && <p className="mk-auth-lead">{lead}</p>}
        {error && (
          <p className="mk-auth-error" role="alert">
            {error.slice(0, 300)}
          </p>
        )}
        {notice && (
          <p className="mk-auth-notice" role="status">
            {notice}
          </p>
        )}
        {children}
      </div>
      </div>
    </div>
  );
}

/** Google's "G", in its four colours, as Google asks sign-in buttons to show it. */
function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.5z" />
    </svg>
  );
}

/** GitLab's tanuki, in its own oranges. */
function GitlabTanuki() {
  return (
    <svg width="18" height="18" viewBox="0 0 25 24" aria-hidden="true">
      <path fill="#E24329" d="m24.507 9.5-.034-.09L21.082.562a.896.896 0 0 0-1.694.091l-2.29 7.01H7.825L5.535.653a.898.898 0 0 0-1.694-.09L.451 9.411.416 9.5a6.297 6.297 0 0 0 2.09 7.278l.012.01.03.022 5.16 3.867 2.56 1.935 1.554 1.176a1.051 1.051 0 0 0 1.268 0l1.555-1.176 2.56-1.935 5.197-3.89.014-.01A6.297 6.297 0 0 0 24.507 9.5Z" />
      <path fill="#FC6D26" d="m24.507 9.5-.034-.09a11.44 11.44 0 0 0-4.56 2.051l-7.447 5.632 4.742 3.584 5.197-3.89.014-.01A6.297 6.297 0 0 0 24.507 9.5Z" />
      <path fill="#FCA326" d="m7.707 20.677 2.56 1.935 1.555 1.176a1.051 1.051 0 0 0 1.268 0l1.555-1.176 2.56-1.935-4.743-3.584-4.755 3.584Z" />
      <path fill="#FC6D26" d="M5.01 11.461a11.43 11.43 0 0 0-4.56-2.05L.416 9.5a6.297 6.297 0 0 0 2.09 7.278l.012.01.03.022 5.16 3.867 4.745-3.584-7.444-5.632Z" />
    </svg>
  );
}

/** Sign in with GitHub, GitLab or Google: each only when this Voxium has its app. */
export function SocialButtons({ verb = "Continue" }: { verb?: string }) {
  // Read here, not passed in as a prop: in development React records server components' props, and the environment holds
  // bindings and secrets that must not travel anywhere.
  const env = getEnv();
  const out: Array<[string, string, ReactNode]> = [];
  if (env.GITHUB_CLIENT_ID) out.push(["GitHub", "/api/auth/login", <Icon key="i" name="github" size={18} />]);
  if (providerEnabled(env, "gitlab")) out.push(["GitLab", "/api/auth/oauth/gitlab", <GitlabTanuki key="i" />]);
  if (providerEnabled(env, "google")) out.push(["Google", "/api/auth/oauth/google", <GoogleG key="i" />]);
  if (!out.length) return null;
  return (
    <>
      <div className="mk-auth-social">
        {out.map(([name, href, icon]) => (
          <a key={name} className="mk-btn mk-btn-dark" href={href}>
            {icon}
            <span>
              {verb} with {name}
            </span>
          </a>
        ))}
      </div>
      <p className="mk-auth-or">
        <span>or with email</span>
      </p>
    </>
  );
}
