import type { ReactNode } from "react";
import { SignOutButton } from "@/components/sign-out";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { personal, type Who } from "@/lib/session-access";
import { listOrgsForUser, listReposForUser } from "@/lib/store";
import { isAdmin } from "@/lib/admin";
import { AppContent } from "@/components/app-content";
import { Mark } from "@/components/mark";
import { Icon } from "@/components/marketing";
import { ThemeSwitch } from "@/components/theme-switch";
import { requestTheme } from "@/lib/theme";
import "./app.css";

/** The signed-in app is for its users, not for search engines. */
export const metadata = { robots: { index: false, follow: false } };

const DOT: Record<string, string> = { active: "ok", setup_pr_open: "warn" };
const STATUS_WORDS: Record<string, string> = { active: "Protected", setup_pr_open: "Setting up", connected: "Not set up" };
const ROLE: Record<string, string> = { owner: "Owner", team_leader: "Team Leader", member: "Member" };

/** Organizations and repositories for the sidebar: what the dashboard lists, from the access on record. */
async function sidebarData(who: Who) {
  const env = getEnv();
  const orgs = await listOrgsForUser(env.DB, who);
  return Promise.all(orgs.map(async (o) => ({ org: o, repos: await listReposForUser(env.DB, who, o.id) })));
}

/** The signed-in app: a sidebar with every organization and repository, and the page beside it. Light or dark, as chosen. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  // A page must not fail because the shell could not tell who is signed in or list the repositories.
  const user = await currentUser().catch(() => null);
  const orgs = user ? await sidebarData(user).catch(() => []) : [];
  const theme = await requestTheme();

  const nav = (
    <>
      <nav className="side-nav" aria-label="Main">
        {user && (
          <a href="/dashboard" className="side-link">
            <Icon name="layers" size={17} /> Dashboard
          </a>
        )}
        {personal(user) && isAdmin(getEnv(), user) && (
          <a href="/admin" className="side-link">
            <Icon name="lock" size={17} /> Admin
          </a>
        )}
        {orgs.map(({ org, repos }) => {
          const manager = org.role === "owner" || org.role === "team_leader";
          return (
            <div className="side-group" key={org.id}>
              <p className="side-label">
                <span>{org.account_login}</span>
                <em>{ROLE[org.role] ?? org.role}</em>
              </p>
              <a href={`/orgs/${org.id}/overview`} className="side-link">
                <Icon name="chart" size={16} /> Overview
              </a>
              {manager && (
                <a href={`/orgs/${org.id}/rules`} className="side-link">
                  <Icon name="shield" size={16} /> Organization rules
                </a>
              )}
              {org.role === "owner" && (
                <a href={`/orgs/${org.id}`} className="side-link">
                  <Icon name="bot" size={16} /> People
                </a>
              )}
              <a href={`/orgs/${org.id}/analytics`} className="side-link">
                <Icon name="eye" size={16} /> Insights
              </a>
              {org.role === "owner" && (
                <a href={`/orgs/${org.id}/audit`} className="side-link">
                  <Icon name="file" size={16} /> Activity log
                </a>
              )}
              {repos.length > 0 && <p className="side-sub">Repositories</p>}
              {repos.filter((r) => r.status !== "connected").map((r) => (
                <a key={r.id} href={`/repos/${r.id}`} className="side-link repo" title={`${r.full_name}: ${STATUS_WORDS[r.status] ?? "Not set up"}`}>
                  <span className={`side-dot ${DOT[r.status] ?? ""}`} aria-hidden="true" />
                  <span className="side-repo">{r.full_name.split("/")[1] ?? r.full_name}</span>
                  <span className="visually-hidden"> ({STATUS_WORDS[r.status] ?? "Not set up"})</span>
                </a>
              ))}
              {repos.some((r) => r.status === "connected") && (
                <a href={`/dashboard#org-${org.id}`} className="side-link repo side-more">
                  <span className="side-dot" aria-hidden="true" />
                  <span className="side-repo">See all {repos.length} repositories</span>
                </a>
              )}
            </div>
          );
        })}
        <div className="side-group">
          <p className="side-label">
            <span>Help</span>
          </p>
          <a href="/docs" className="side-link">
            <Icon name="file" size={16} /> Guides
          </a>
          <a href="/how-it-works" className="side-link">
            <Icon name="spark" size={16} /> How it works
          </a>
          <a href="/agents" className="side-link">
            <Icon name="terminal" size={16} /> For coding agents
          </a>
          <a href="/security" className="side-link">
            <Icon name="lock" size={16} /> Security
          </a>
        </div>
      </nav>
      <div className="side-theme">
        <span>Theme</span>
        <ThemeSwitch initial={theme} />
      </div>
      <div className="side-user">
        {user ? (
          <>
            <span className="side-avatar" aria-hidden="true">
              {user.login.slice(0, 1).toUpperCase()}
            </span>
            <a href="/settings" className="side-login" title="Your settings">{user.login}</a>
            <SignOutButton className="side-out" />
          </>
        ) : (
          <a className="btn" href="/signin">
            Sign in
          </a>
        )}
      </div>
    </>
  );

  return (
    <div className="app">
      <a className="app-skip" href="#main">Skip to content</a>
      <aside className="side">
        <a href="/" className="side-brand" aria-label="Voxium home">
          <Mark size={20} />
          <span>Voxium</span>
        </a>
        {nav}
      </aside>
      <header className="app-top">
        <a href="/" className="side-brand" aria-label="Voxium home">
          <Mark size={20} />
          <span>Voxium</span>
        </a>
        <details className="app-menu">
          <summary aria-label="Menu">
            <Icon name="menu" size={20} />
          </summary>
          <div className="app-menu-panel">{nav}</div>
        </details>
      </header>
      <main id="main" className="app-main">
        <div className="app-glow" aria-hidden="true" />
        <AppContent>{children}</AppContent>
      </main>
    </div>
  );
}
