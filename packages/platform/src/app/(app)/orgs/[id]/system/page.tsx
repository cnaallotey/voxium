import { inSystemMap, type SystemMap } from "@voxium/core";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { openManagedOrg } from "@/lib/open-org";
import { MAX_NOTE } from "@/lib/org-rules";
import { snapshotData } from "@/lib/snapshot-view";
import { getSystemDraft, listReposForUser, listSystemMaps, newestSnapshots } from "@/lib/store";
import { describeMapChange, EMPTY_MAP, hiddenRepos, HIDDEN_PREFIX, mapOf, redactMap, systemDraftHash } from "@/lib/system-map";
import { SystemEditor } from "@/components/system-editor";
import { ErrorNotice, Notice, OrgTabs, PageHeader, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

/** A map is due for a look when nobody has saved one for this long: Voxium cannot yet see new callers by itself. */
const REVIEW_DAYS = 90;

/**
 * The organization's system map: its services, the contracts they offer and who uses them, the next version while it is
 * previewed, and which repositories have taken the newest. Repositories this person cannot open are never named.
 */
export default async function SystemPage({ params, searchParams }: Props) {
  const user = await currentUser();
  if (!user) redirect("/signin");
  const open = await openManagedOrg((await params).id);
  if (!open) notFound();
  const { env, org, role } = open;
  const { error } = await searchParams;
  const versions = await listSystemMaps(env.DB, org.id);
  const current = versions[0] ?? null;
  const currentMap = mapOf(current);
  const draft = await getSystemDraft(env.DB, org.id);
  const draftMap = mapOf(draft);
  const fresh = draft && draft.based_on === (current?.version ?? 0) ? draftMap : null;
  const base: SystemMap = fresh ?? currentMap ?? EMPTY_MAP;

  const mine = await listReposForUser(env.DB, user.id, org.id);
  const visible = new Set(mine.map((r) => r.full_name.toLowerCase()));
  const label = (repo: string) => (visible.has(repo.toLowerCase()) ? repo : "a repository you cannot open");
  const hidden = hiddenRepos(base, visible);
  const options = [
    ...mine.map((r) => ({ value: r.full_name, label: r.full_name })),
    ...hidden.map((_, i) => ({ value: `${HIDDEN_PREFIX}${i + 1}`, label: `A repository you cannot open (${i + 1})` })),
  ];
  const preview = draft && draftMap ? describeMapChange(currentMap, draftMap, label) : null;

  const rows = await Promise.all(
    mine.map(async (repo) => {
      const data = snapshotData((await newestSnapshots(env.DB, repo.id)).any);
      const inMap = !!currentMap && inSystemMap(currentMap, repo.full_name);
      return { repo, version: data ? (data.systemVersion ?? null) : undefined, inMap };
    }),
  );
  const listed = rows.filter((r) => r.inMap || typeof r.version === "number");
  const ageDays = current ? Math.floor((Date.now() - Date.parse(`${current.created_at.replace(" ", "T")}Z`)) / 86_400_000) : 0;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["System"]]}
        title="System"
        meta={current ? <span className="badge info">Version {current.version}</span> : <span className="badge">No version yet</span>}
        lead="Your services, the APIs they offer each other, and who uses each one. When a pull request breaks one of these APIs, Voxium names the services it breaks."
      />
      <OrgTabs id={org.id} current="system" role={role} />
      <ErrorNotice error={error} />

      {current && (
        <p className="muted small">
          Version {current.version} was saved on {current.created_at} by {current.login ?? "someone who has left"}. Why: {current.note}
        </p>
      )}
      {current && ageDays >= REVIEW_DAYS && (
        <Notice tone="warn">
          Nobody has changed the map in {ageDays} days. Voxium cannot yet see by itself when a service starts using another one, so check that the
          &quot;Used by&quot; lists are still right.
        </Notice>
      )}
      {current && !currentMap && <Notice tone="error">The saved map cannot be read. Save a new version to replace it.</Notice>}

      <h2>Change the map</h2>
      <noscript>
        <Notice tone="warn">This editor needs JavaScript.</Notice>
      </noscript>
      <SystemEditor map={redactMap(base, visible)} repos={options} note={fresh ? draft!.note : ""} action={`/api/orgs/${org.id}/system`} maxNote={MAX_NOTE} />

      {draft && preview && (
        <div className="card" id="preview">
          <h2>Preview of version {(current?.version ?? 0) + 1} (not saved yet)</h2>
          {draft.based_on !== (current?.version ?? 0) && <Notice tone="error">Someone saved version {current?.version} after this draft was made. Preview your changes again.</Notice>}
          {preview.length ? (
            <ul className="changes">{preview.map((l, i) => <li key={i}>{l}</li>)}</ul>
          ) : (
            <p className="muted">Nothing changes compared with version {current?.version}.</p>
          )}
          <p className="muted">Why: {draft.note}</p>
          <div className="form-actions">
            {draft.based_on === (current?.version ?? 0) && (
              <form method="post" action={`/api/orgs/${org.id}/system`}>
                <input type="hidden" name="action" value="save" />
                <input type="hidden" name="based_on" value={draft.based_on} />
                <input type="hidden" name="draft" value={await systemDraftHash(draft)} />
                <button type="submit">Save as version {draft.based_on + 1}</button>
              </form>
            )}
            <form method="post" action={`/api/orgs/${org.id}/system`}>
              <input type="hidden" name="action" value="discard" />
              <button type="submit" className="secondary">Throw this draft away</button>
            </form>
          </div>
        </div>
      )}

      <h2>Repositories</h2>
      <p className="muted">
        Each repository takes its part of the map through a pull request, which someone other than the person who asked must approve in Voxium. Until
        then, it keeps the version it has. Only repositories you can open are listed.
      </p>
      {listed.length === 0 ? (
        <p className="muted">No repository you can open is in the map yet.</p>
      ) : (
        <TableWrap>
          <table>
            <thead><tr><th>Repository</th><th>Map version</th><th></th></tr></thead>
            <tbody>
              {listed.map(({ repo, version, inMap }) => (
                <tr key={repo.id}>
                  <td><a href={`/repos/${repo.id}`}>{repo.full_name}</a>{!inMap && <span className="muted small"> (no longer in the map)</span>}</td>
                  <td>
                    {version === undefined ? <span className="muted">Not checked yet</span> : version === null ? "Not added yet" : `Version ${version}`}
                    {current && (version ?? 0) < current.version && version !== undefined && <> <span className="badge warn">Out of date</span></>}
                  </td>
                  <td>
                    {current && repo.level !== "read" && (version ?? 0) < current.version && (
                      <form method="post" action={`/api/repos/${repo.id}/system-update`}>
                        <button type="submit" className="secondary">Open a pull request to update</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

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
