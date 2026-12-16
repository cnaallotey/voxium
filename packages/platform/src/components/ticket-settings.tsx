import type { LinkRow, TargetRow, TrackerRow } from "@/lib/ticket-store";
import { parseSubject, type TrackerKind } from "@/lib/tickets";

/** What a settings page may show of a tracker: never its credential, only its last characters. */
export type TrackerView = Pick<TrackerRow, "kind" | "site" | "account" | "display_name" | "token_hint" | "created_at">;

export const trackerView = (t: TrackerRow): TrackerView => ({ kind: t.kind, site: t.site, account: t.account, display_name: t.display_name, token_hint: t.token_hint, created_at: t.created_at });

const NAME: Record<TrackerKind, string> = { jira: "Jira", linear: "Linear" };

/** The organization's Jira and Linear, on its settings page. */
export function OrgTrackersCard({ orgId, trackers, canConnect, manager }: { orgId: number; trackers: TrackerView[]; canConnect: boolean; manager: boolean }) {
  const jira = trackers.find((t) => t.kind === "jira");
  const linear = trackers.find((t) => t.kind === "linear");
  const action = `/api/orgs/${orgId}/trackers`;
  const connected = (t: TrackerView) => (
    <li key={t.kind}>
      <strong>{NAME[t.kind]}</strong> <a href={t.site}>{new URL(t.site).host + new URL(t.site).pathname.replace(/\/$/, "")}</a>{" "}
      <span className="muted small">
        as {t.display_name}, key {t.token_hint}, since {t.created_at.slice(0, 10)}
      </span>
      {canConnect && (
        <form method="post" action={action} style={{ display: "inline", marginLeft: 8 }}>
          <input type="hidden" name="kind" value={t.kind} />
          <input type="hidden" name="action" value="disconnect" />
          <button type="submit" className="danger">
            Disconnect
          </button>
        </form>
      )}
    </li>
  );
  return (
    <section className="card settings-card" id="tickets">
      <div className="row">
        <h3>Jira and Linear</h3>
        <span className={`badge ${trackers.length ? "ok" : ""}`}>{trackers.length ? trackers.map((t) => NAME[t.kind]).join(", ") : "off"}</span>
      </div>
      <p className="muted small">
        Voxium turns known issues and approved rule changes into tickets, links them back here, and resolves them when the debt is paid. Each repository
        chooses its project or team on its own settings page. <a href="/docs/tickets">How it works</a>
      </p>
      {trackers.length > 0 && <ul className="settings-links">{trackers.map(connected)}</ul>}
      {!manager ? (
        <p className="muted small">Only an Owner or Team Leader can connect Jira or Linear.</p>
      ) : !canConnect ? (
        <p className="muted small">Only an Owner, or a Team Leader of every repository, can connect Jira or Linear.</p>
      ) : (
        <>
          <form method="post" action={action}>
            <input type="hidden" name="kind" value="jira" />
            <input type="hidden" name="action" value="connect" />
            <h4>{jira ? "Replace the Jira API token" : "Connect Jira Cloud"}</h4>
            <label>
              Jira site
              <input type="url" name="site" placeholder="https://your-team.atlassian.net" defaultValue={jira?.site ?? ""} required />
            </label>
            <label>
              Email address of the Atlassian account
              <input type="email" name="email" defaultValue={jira?.account ?? ""} required autoComplete="off" maxLength={200} />
            </label>
            <label>
              API token
              <input type="password" name="token" required autoComplete="off" maxLength={300} />
            </label>
            <div className="form-actions">
              <button type="submit">{jira ? "Replace the token" : "Connect Jira"}</button>
            </div>
          </form>
          <form method="post" action={action}>
            <input type="hidden" name="kind" value="linear" />
            <input type="hidden" name="action" value="connect" />
            <h4>{linear ? "Replace the Linear API key" : "Connect Linear"}</h4>
            <label>
              Personal API key
              <input type="password" name="token" required autoComplete="off" maxLength={300} placeholder="lin_api_…" />
            </label>
            <div className="form-actions">
              <button type="submit">{linear ? "Replace the key" : "Connect Linear"}</button>
            </div>
          </form>
          <p className="muted small">
            Tokens are stored encrypted and only used to make, comment on and resolve Voxium&apos;s own tickets. Use an account made for Voxium, so the
            tickets are not in someone&apos;s name.
          </p>
        </>
      )}
    </section>
  );
}

const subjectLabel = (subject: string) => {
  const s = parseSubject(subject);
  if (!s) return subject;
  return s.kind === "proposal" ? `Proposal #${s.id}` : `${s.rule} in ${s.module ?? "files outside the modules"}`;
};

export interface TicketFlash {
  tickets?: string;
  failed?: string;
  more?: string;
  nodebt?: string;
}

/** A repository's tickets, on its settings page. */
export function RepoTicketsCard({
  repoId,
  orgId,
  trackers,
  target,
  links,
  manager,
  flash,
}: {
  repoId: number;
  orgId: number;
  trackers: TrackerView[];
  target: (TargetRow & { kind: TrackerKind }) | null;
  links: LinkRow[];
  manager: boolean;
  flash: TicketFlash;
}) {
  const action = `/api/repos/${repoId}/tickets`;
  const made = links.filter((l) => l.state !== "creating" && l.url);
  const open = made.filter((l) => l.state === "open").length;
  return (
    <section className="card settings-card" id="tickets">
      <div className="row">
        <h3>Tickets in Jira or Linear</h3>
        <span className={`badge ${target ? "ok" : ""}`}>{target ? `${NAME[target.kind]} ${target.project_key}` : "off"}</span>
      </div>
      <p className="muted small">
        Known issues, by rule and module, and approved rule changes become tickets. Voxium comments as debt is paid down and resolves a ticket when none
        is left. <a href="/docs/tickets">How it works</a>
      </p>
      {flash.tickets !== undefined && (
        <p className="muted small" role="status">
          {Number(flash.tickets) === 1 ? "1 ticket made." : `${Number(flash.tickets) || 0} tickets made.`}
          {flash.failed ? ` ${Number(flash.failed) || 0} could not be made or updated; they are tried again within the hour.` : ""}
          {flash.more ? " There is more: click again, or let the hourly run make the rest." : ""}
          {flash.nodebt ? " The newest analysis of the main branch has no known issues to read: check the main branch on the drift page first." : ""}
        </p>
      )}
      {made.length > 0 && (
        <p className="muted small">
          {made.length} ticket{made.length === 1 ? "" : "s"}, {open} open:{" "}
          {made.slice(-8).map((l, i) => (
            <span key={l.id}>
              {i > 0 && ", "}
              <a href={l.url!}>{l.external_key}</a> <span className="muted">({subjectLabel(l.subject)}{l.state === "resolved" ? ", resolved" : ""})</span>
            </span>
          ))}
        </p>
      )}
      {!trackers.length ? (
        <p className="muted small">
          Connect Jira or Linear on <a href={`/orgs/${orgId}/settings#tickets`}>the organization&apos;s settings</a> first.
        </p>
      ) : manager ? (
        <>
          <form method="post" action={action}>
            <input type="hidden" name="action" value="save" />
            <label>
              Tracker
              <select name="kind" defaultValue={target?.kind ?? trackers[0].kind}>
                {trackers.map((t) => (
                  <option key={t.kind} value={t.kind}>
                    {NAME[t.kind]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Jira project key or Linear team key
              <input type="text" name="project" placeholder="ARCH" defaultValue={target?.project_key ?? ""} required maxLength={20} />
            </label>
            {trackers.some((t) => t.kind === "jira") && (
              <label>
                Jira issue type <span className="muted small">(Jira only)</span>
                <input type="text" name="issue_type" defaultValue={target?.issue_type ?? "Task"} maxLength={60} />
              </label>
            )}
            <fieldset className="checks">
              <legend>Make tickets on their own, each hour</legend>
              <label className="check">
                <input type="checkbox" name="auto_debt" defaultChecked={target?.auto_debt === 1} /> For known issues, by rule and module
              </label>
              <label className="check">
                <input type="checkbox" name="auto_proposals" defaultChecked={target?.auto_proposals === 1} /> For rule changes approved from now on
              </label>
            </fieldset>
            <div className="form-actions">
              <button type="submit">Save</button>
            </div>
          </form>
          {target && (
            <div className="form-actions">
              <form method="post" action={action}>
                <input type="hidden" name="action" value="create" />
                <button type="submit" className="secondary">
                  Make tickets now
                </button>
              </form>
              <form method="post" action={action}>
                <input type="hidden" name="action" value="remove" />
                <button type="submit" className="danger">
                  Stop making tickets
                </button>
              </form>
            </div>
          )}
          <details className="small">
            <summary>Technical details</summary>
            <p className="muted">
              A ticket is made once for each rule and module with known issues in <code>voxium/baseline.json</code>, and once for each proposal approved
              into a pull request. Their ids are kept, so no second ticket is ever made, also when you change project. Status follows the newest complete
              analysis of the main branch, each hour.
            </p>
          </details>
        </>
      ) : (
        <p className="muted small">Only an Owner, or a Team Leader of this repository, with write access can change this.</p>
      )}
    </section>
  );
}
