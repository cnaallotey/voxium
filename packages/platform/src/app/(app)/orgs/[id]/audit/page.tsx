import { notFound, redirect } from "next/navigation";
import { AUDIT_PAGE, isAction } from "@/lib/audit-export";
import { currentUser } from "@/lib/auth";
import { openOwnedOrg } from "@/lib/open-org";
import { auditActions, listAudit } from "@/lib/store";
import { Empty, ErrorNotice, OrgTabs, PageHeader, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ before?: string; action?: string; error?: string }>;
}

/** Each action the log records, in plain words. The raw name stays visible, small, next to it. */
const ACTION: Record<string, string> = {
  access_removed: "Lost access",
  advisory_disabled: "Turned off the advisory review",
  advisory_enabled: "Turned on the advisory review",
  ai_fixes_disabled: "Turned off AI fix suggestions",
  ai_fixes_enabled: "Turned on AI fix suggestions",
  ai_risk_review: "Asked the AI for a risk review of a rule change",
  ai_setup_applied: "Applied an AI suggestion to a setup draft",
  ai_setup_review: "Asked the AI to review a setup draft",
  api_token_created: "Created an API token",
  api_token_revoked: "Revoked an API token",
  audit_exported: "Downloaded the activity log",
  bitbucket_connected: "Connected a Bitbucket repository",
  bitbucket_disconnected: "Disconnected a Bitbucket repository",
  decisions_pr: "Opened pull request for the history of rule changes",
  fix_imports_pr: "Opened pull request with suggested fixes",
  gitlab_connected: "Connected a GitLab project",
  gitlab_disconnected: "Disconnected a GitLab project",
  invite_revoked: "Cancelled an invitation",
  member_invited: "Invited someone",
  member_joined: "Joined",
  member_removed: "Removed someone",
  notifications_changed: "Changed notifications",
  org_rules_saved: "Saved organization rules",
  org_update_proposed: "Requested an organization rules update",
  proposal_approved: "Approved a change request",
  proposal_created: "Requested a rule change",
  proposal_imported: "Picked up a change request from a pull request",
  proposal_pr: "Opened pull request for a change request",
  proposal_rejected: "Rejected a change request",
  regenerate_pr: "Opened pull request to update the agent files",
  role_changed: "Role changed",
  rule_drafted: "Drafted a rule from plain words",
  score_badge_off: "Turned off the health score badge",
  score_badge_on: "Turned on the health score badge",
  score_badge_renewed: "Gave the health score badge a new address",
  self_approval_withdrawn: "Took back own approval",
  self_approved: "Approved own rule change",
  setup_drafted: "Drafted the setup",
  setup_pr: "Opened setup pull request",
  setup_reviewed: "Reviewed the suggested setup",
  sign_in: "Signed in",
  sso_connected: "Connected single sign-on",
  sso_disabled: "Turned off single sign-on",
  sso_domain_added: "Listed an email domain",
  sso_domain_removed: "Removed an email domain",
  sso_domain_verified: "Proved an email domain",
  sso_enabled: "Turned on single sign-on",
  sso_linked: "Connected a company account",
  sso_not_required: "Stopped requiring single sign-on",
  sso_recovered: "Stopped requiring single sign-on, signed in without it",
  sso_removed: "Removed single sign-on",
  sso_replaced: "Connected another single sign-on provider",
  sso_required: "Required single sign-on",
  sso_secret_changed: "Changed the single sign-on secret",
  sso_tested: "Tested single sign-on",
  sso_unlinked: "Disconnected a company account",
  snapshot_run: "Checked the main branch",
  token_created: "Created an access token",
  token_revoked: "Revoked an access token",
  tickets_created: "Made Jira or Linear tickets",
  tickets_target_changed: "Chose where a repository's tickets go",
  tracker_connected: "Connected Jira or Linear",
  tracker_disconnected: "Disconnected Jira or Linear",
  webhook_changed: "Changed a webhook",
  webhook_created: "Added a webhook",
  webhook_removed: "Removed a webhook",
  webhook_turned_off: "Turned off a webhook that kept failing",
  workspace_created: "Created the workspace",
};

const label = (action: string) => ACTION[action] ?? `${action.charAt(0).toUpperCase()}${action.slice(1).replace(/_/g, " ")}`;

/** Who did what and when in an organization. For its Owners only, as GitHub confirms them now. */
export default async function AuditPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openOwnedOrg((await params).id);
  if (!open) notFound();
  const { env, org } = open;
  const q = await searchParams;
  const action = isAction(q.action) ? q.action : undefined;
  const before = /^\d{1,15}$/.test(q.before ?? "") ? Number(q.before) : undefined;
  const rows = await listAudit(env.DB, org.id, { before, action, limit: AUDIT_PAGE + 1 });
  const page = rows.slice(0, AUDIT_PAGE);
  const actions = await auditActions(env.DB, org.id);
  const more = rows.length > AUDIT_PAGE ? `?${new URLSearchParams({ before: String(page.at(-1)!.id), ...(action ? { action } : {}) })}` : null;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["Activity log"]]}
        title="Activity log"
        lead="See who did what in this organization, and when. Newest first."
      />
      <OrgTabs id={org.id} current="audit" role="owner" />
      <ErrorNotice error={q.error} />
      <div className="row">
        <form method="get" className="form-actions">
          <select name="action" defaultValue={action ?? ""} aria-label="Show one kind of activity">
            <option value="">All activity</option>
            {actions.map((a) => (
              <option key={a} value={a}>{label(a)}</option>
            ))}
          </select>
          <button type="submit" className="secondary">Show</button>
        </form>
        <form method="post" action={`/api/orgs/${org.id}/audit`} className="form-actions">
          {action && <input type="hidden" name="action" value={action} />}
          <button type="submit" name="format" value="csv" className="secondary">Download as CSV</button>
          <button type="submit" name="format" value="json" className="secondary">Download as JSON</button>
        </form>
      </div>
      <TableWrap>
        <table>
          <thead><tr><th>When</th><th>Who</th><th>What happened</th><th>Details</th></tr></thead>
          <tbody>
            {page.map((r) => (
              <tr key={r.id}>
                <td className="muted nowrap">{r.created_at}</td>
                <td>{r.login ?? <span className="muted">Voxium</span>}</td>
                <td>
                  <span title={r.action}>{label(r.action)}</span>
                </td>
                <td className="muted small">{r.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      {page.length === 0 && (
        <Empty>
          {action ? (
            <>
              Nothing of this kind logged yet. <a href={`/orgs/${org.id}/audit`}>Show all activity</a>
            </>
          ) : (
            "Nothing logged yet. Sign-ins, rule changes and approvals appear here as they happen."
          )}
        </Empty>
      )}
      {more && <p><a className="btn secondary" href={more}>Older entries</a></p>}
    </>
  );
}
