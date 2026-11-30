import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { openManagedOrg } from "@/lib/open-org";
import { describeNewVersion, draftHash, MAX_NOTE, parseSetRules, setRules } from "@/lib/org-rules";
import { snapshotData } from "@/lib/snapshot-view";
import { getOrgRuleDraft, listOrgRuleSets, listReposForUser, newestSnapshots } from "@/lib/store";
import { ErrorNotice, Notice, OrgTabs, PageHeader, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

const EXAMPLE = `[
  {
    "id": "ORG-NO-PG",
    "type": "deny_external",
    "module": "*",
    "except": ["data"],
    "packages": ["pg"],
    "severity": "block",
    "description": "Only data code talks to Postgres.",
    "rationale": "One place for queries and connections."
  }
]
`;

/** An organization's rule set: its versions, the next one while it is checked, and where each repository stands. */
export default async function OrgRulesPage({ params, searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const open = await openManagedOrg((await params).id);
  if (!open) notFound();
  const { env, org, role } = open;
  const { error } = await searchParams;
  const versions = await listOrgRuleSets(env.DB, org.id);
  const current = versions[0] ?? null;
  const draft = await getOrgRuleDraft(env.DB, org.id);
  const parsedDraft = draft ? parseSetRules(draft.rules_json) : null;
  const preview = draft && parsedDraft?.ok ? describeNewVersion(setRules(current), current?.version ?? 0, parsedDraft.rules) : null;
  // Only the repositories this person can open, so the page says nothing about others.
  const repos = await Promise.all(
    (await listReposForUser(env.DB, user.id, org.id)).map(async (repo) => {
      const newest = await newestSnapshots(env.DB, repo.id);
      const data = snapshotData(newest.any);
      return { repo, version: data ? data.orgVersion : undefined, overrides: data?.overrides ?? [] };
    }),
  );

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["Organization rules"]]}
        title="Organization rules"
        meta={current ? <span className="badge info">Version {current.version}</span> : <span className="badge">No version yet</span>}
        lead="Rules every repository in this organization follows."
      />
      <OrgTabs id={org.id} current="rules" role={role} />
      <ErrorNotice error={error} />

      {current && (
        <p className="muted small">
          Version {current.version} was saved on {current.created_at} by {current.login ?? "someone who has left"}. Why: {current.note}
        </p>
      )}

      <h2>Change the rules</h2>
      <form method="post" action={`/api/orgs/${org.id}/rules`} className="card">
        <input type="hidden" name="action" value="check" />
        <details open={!current}>
          <summary>Edit the rules (technical, written as JSON)</summary>
          <label>
            Rules, as JSON
            <textarea className="mono" name="rules" rows={16} defaultValue={draft?.rules_json ?? current?.rules_json ?? EXAMPLE} spellCheck={false} />
          </label>
        </details>
        <label>
          Why are you making this change? (up to {MAX_NOTE} characters, saved with the version)
          <input type="text" name="note" maxLength={MAX_NOTE} defaultValue={draft?.note ?? ""} />
        </label>
        <div className="form-actions">
          <button type="submit" className="secondary">Preview the changes</button>
          <span className="muted small">Nothing is saved yet. You see what changes first.</span>
        </div>
      </form>

      {draft && preview && (
        <div className="card" id="preview">
          <h2>Preview of version {(current?.version ?? 0) + 1} (not saved yet)</h2>
          {draft.based_on !== (current?.version ?? 0) && <Notice tone="error">Someone saved version {current?.version} after you started. Preview your changes again.</Notice>}
          {preview.length ? (
            <ul className="changes">{preview.map((l, i) => <li key={i}>{l}</li>)}</ul>
          ) : (
            <p className="muted">Nothing changes compared with version {current?.version}.</p>
          )}
          <p className="muted">Why: {draft.note}</p>
          <form method="post" action={`/api/orgs/${org.id}/rules`}>
            <input type="hidden" name="action" value="save" />
            <input type="hidden" name="based_on" value={draft.based_on} />
            <input type="hidden" name="draft" value={await draftHash(draft)} />
            <button type="submit">Save as version {draft.based_on + 1}</button>
          </form>
        </div>
      )}

      <h2>Repositories</h2>
      <p className="muted">
        Which version each repository follows on its main branch. A repository moves to a new version through a pull request, which someone other than
        the person who asked must approve in Voxium.
      </p>
      <TableWrap>
        <table>
          <thead><tr><th>Repository</th><th>Version</th><th>Exceptions</th><th></th></tr></thead>
          <tbody>
            {repos.map(({ repo, version, overrides }) => (
              <tr key={repo.id}>
                <td><a href={`/repos/${repo.id}`}>{repo.full_name}</a></td>
                <td>
                  {version === undefined ? <span className="muted">Not checked yet</span> : version === null ? "None" : `Version ${version}`}
                  {current && typeof version === "number" && version < current.version && <> <span className="badge warn">Out of date</span></>}
                </td>
                <td>
                  {overrides.length === 0 && <span className="muted">None</span>}
                  {overrides.map((o) => (
                    <div key={o.rule}>
                      <code className="small">{o.rule}</code> {o.action === "disable" ? "switched off" : "warning only"} until {o.expires} {o.expired && <span className="badge bad">Expired</span>}
                    </div>
                  ))}
                </td>
                <td>
                  {current && repo.level !== "read" && (
                    <form method="post" action={`/api/repos/${repo.id}/org-update`}>
                      <label className="muted"><input type="checkbox" name="acceptDebt" /> Treat new rule breaks as known issues</label>{" "}
                      <button type="submit" className="secondary">Open a pull request to update</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <p className="muted small">An exception switches a rule off, or down to a warning, in one repository until a date. Known issues are problems that were there before; they don't block.</p>

      {versions.length > 1 && (
        <>
          <h2>Earlier versions</h2>
          <TableWrap>
            <table>
              <tbody>
                {versions.slice(1).map((v) => (
                  <tr key={v.version}><td>Version {v.version}</td><td className="muted">{v.created_at}</td><td>{v.login ?? "someone who has left"}</td><td>{v.note}</td></tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </>
      )}
    </>
  );
}
