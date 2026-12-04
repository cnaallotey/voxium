import { channelsInWords, domainsOf, inSystemMap, onlyInWords, type DraftEvidence, type SystemMap } from "@voxium/core";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { needPlan } from "@/lib/billing";
import { openManagedOrg } from "@/lib/open-org";
import { MAX_NOTE } from "@/lib/org-rules";
import { snapshotData } from "@/lib/snapshot-view";
import { getSystemDraft, listReposForUser, listSystemMaps, newestSnapshots } from "@/lib/store";
import { describeMapChange, EMPTY_MAP, hiddenRepos, HIDDEN_PREFIX, layoutSystem, mapOf, redactMap, systemDraftHash } from "@/lib/system-map";
import { SystemDiagram } from "@/components/system-diagram";
import { SystemEditor } from "@/components/system-editor";
import { MAX_DRAFT_REPOS } from "@/lib/system-draft-job";
import { ErrorNotice, Notice, OrgTabs, PageHeader, TableWrap } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

/** A map is due for a look when nobody has saved one for this long: Voxium does not see every way of calling a service. */
const REVIEW_DAYS = 90;
/** Above this many services the picture would be unreadable, so only the table is shown. */
const MAX_DRAWN = 60;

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
  // Starting a map needs the Organization plan; one that exists can always be changed.
  const planNeeded = current ? null : await needPlan(env, org.id, "org", "Starting a system map");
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
  // Evidence names the repository it was found in: only what this person can open is shown.
  const allEvidence = draft?.evidence_json ? (JSON.parse(draft.evidence_json) as DraftEvidence[]) : [];
  const evidence = allEvidence.filter((e) => !e.repo || visible.has(e.repo.toLowerCase()));
  const hiddenEvidence = allEvidence.length - evidence.length;

  const rows = await Promise.all(
    mine.map(async (repo) => {
      const data = snapshotData((await newestSnapshots(env.DB, repo.id)).any);
      const inMap = !!currentMap && inSystemMap(currentMap, repo.full_name);
      return { repo, version: data ? (data.systemVersion ?? null) : undefined, inMap, calls: data?.serviceCalls ?? [] };
    }),
  );
  // Calls found on the main branch of repositories this person can open. A call from a file in no service is the
  // repository's own when the map has exactly one service there.
  const calls = rows.flatMap(({ repo, calls }) => {
    const here = (currentMap?.services ?? []).filter((x) => x.repo.toLowerCase() === repo.full_name.toLowerCase()).map((x) => x.name);
    return calls.flatMap((c) => {
      const from = c.from ?? (here.length === 1 ? here[0] : null);
      return from ? [{ from, to: c.to, count: c.count, known: c.known }] : [];
    });
  });
  const picture = currentMap && currentMap.services.length ? layoutSystem(currentMap, calls) : null;
  const listed = rows.filter((r) => r.inMap || typeof r.version === "number");
  const ageDays = current ? Math.floor((Date.now() - Date.parse(`${current.created_at.replace(" ", "T")}Z`)) / 86_400_000) : 0;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [org.account_login, `/orgs/${org.id}/overview`], ["System"]]}
        title="System"
        meta={current ? <span className="badge info">Version {current.version}</span> : <span className="badge">No version yet</span>}
        lead="Your services, the APIs they offer each other, who uses each one, and who owns which data. When a pull request breaks one of these APIs, or writes another service's table, Voxium says so."
      />
      <OrgTabs id={org.id} current="system" role={role} />
      <ErrorNotice error={error} />
      {planNeeded && !error && (
        <Notice tone="info">
          {planNeeded.replace("An Owner can subscribe on the organization's settings page.", "")}
          <a href={`/orgs/${org.id}/settings#billing`}>See plans</a>
        </Notice>
      )}

      {current && (
        <p className="muted small">
          Version {current.version} was saved on {current.created_at} by {current.login ?? "someone who has left"}. Why: {current.note}
        </p>
      )}
      {current && ageDays >= REVIEW_DAYS && (
        <Notice tone="warn">
          Nobody has changed the map in {ageDays} days. Voxium sees calls through client packages, URLs, config and manifests, but not every way a service can start using another one, so check that the
          &quot;Used by&quot; lists are still right.
        </Notice>
      )}
      {current && !currentMap && <Notice tone="error">The saved map cannot be read. Save a new version to replace it.</Notice>}

      {picture && (
        <>
          <h2>Your services</h2>
          {currentMap!.services.length <= MAX_DRAWN ? (
            <p className="muted small">
              An arrow means one service uses another&apos;s API, as version {current!.version} of the map lists it. Red dashed arrows are calls Voxium found
              on the main branch that the map does not list, in repositories you can open.
            </p>
          ) : (
            <p className="muted small">There are too many services to draw clearly, so they are listed instead.</p>
          )}
          {currentMap!.services.length <= MAX_DRAWN ? (
            <SystemDiagram nodes={picture.nodes} edges={picture.edges} height={picture.height} repoLabel={label} />
          ) : (
            <SystemDiagram nodes={[]} edges={picture.edges} height={0} repoLabel={label} />
          )}
        </>
      )}

      {currentMap && domainsOf(currentMap).length > 0 && (
        <>
          <h2>How domains talk</h2>
          <p className="muted small">
            {currentMap.communication ? (
              <>
                Services of different domains talk {onlyInWords(currentMap.communication.betweenDomains)}
                {currentMap.communication.allow?.length ? ", except for the pairs below" : ""}. A client import, URL, address or manifest link between them
                fails the check unless the map lists a use over HTTP or gRPC that the rule allows. Services in one domain, and services with no domain, are
                not limited.
              </>
            ) : (
              <>Services are grouped into domains, but no rule limits how domains talk yet. Add one under Change the map.</>
            )}
          </p>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Domain</th>
                  <th>Services</th>
                </tr>
              </thead>
              <tbody>
                {domainsOf(currentMap).map((d) => (
                  <tr key={d}>
                    <td>{d}</td>
                    <td>{currentMap.services.filter((s) => s.domain === d).map((s) => s.name).sort().join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          {currentMap.communication?.allow?.length ? (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Services of</th>
                    <th>May also call services of</th>
                    <th>How</th>
                  </tr>
                </thead>
                <tbody>
                  {currentMap.communication.allow.map((a) => (
                    <tr key={`${a.from}\u0000${a.to}`}>
                      <td>{a.from}</td>
                      <td>{a.to}</td>
                      <td>{channelsInWords(a.channels).replace(/^over /, "")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : null}
        </>
      )}

      {currentMap?.data?.length ? (
        <>
          <h2>Who owns which data</h2>
          <p className="muted small">
            Only the owner&apos;s code may write a table, publish to a topic or write to a bucket: repositories that take version {current!.version} fail
            a pull request that writes another service&apos;s.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Owner</th>
                  <th>Tables</th>
                  <th>Topics</th>
                  <th>Buckets</th>
                </tr>
              </thead>
              <tbody>
                {[...new Set(currentMap.data.map((d) => d.owner))].sort().map((owner) => {
                  const of = (kind: string) =>
                    currentMap.data!
                      .filter((d) => d.owner === owner && d.kind === kind)
                      .map((d) => d.name)
                      .join(", ") || "—";
                  return (
                    <tr key={owner}>
                      <td>{owner}</td>
                      <td>
                        <code>{of("table")}</code>
                      </td>
                      <td>
                        <code>{of("topic")}</code>
                      </td>
                      <td>
                        <code>{of("bucket")}</code>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {currentMap.data.some((d) => d.readers) ? (
            <>
              <h3>Who may read it</h3>
              <p className="muted small">Data with a list of readers may be read only by its owner and those services. Anything else may be read by any service.</p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Owner</th>
                      <th>Also read by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {currentMap.data
                      .filter((d) => d.readers)
                      .map((d) => (
                        <tr key={`${d.kind}:${d.name}`}>
                          <td>
                            {d.kind} <code>{d.name}</code>
                          </td>
                          <td>{d.owner}</td>
                          <td>{d.readers!.length ? d.readers!.join(", ") : "No other service"}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </>
      ) : null}

      <div className="card">
        <h2>Let Voxium draft it</h2>
        <p className="muted">
          Voxium reads the repositories you can open (up to {MAX_DRAFT_REPOS}) and suggests services, the API files they offer, their client packages,
          who uses whom, from dependencies and docker-compose files, and which service owns each table, from the SQL files that create it. It adds to the map below without changing what is there. Nothing is saved
          until you review it and save; nothing is enforced until a repository takes it through a pull request.
        </p>
        <form method="post" action={`/api/orgs/${org.id}/system`}>
          <input type="hidden" name="action" value="draft" />
          <button type="submit" className="secondary">Draft a map from my repositories</button>
        </form>
      </div>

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
          {evidence.length > 0 && (
            <details open>
              <summary>What Voxium found ({evidence.length})</summary>
              <ul className="changes">
                {evidence.map((e, i) => (
                  <li key={i}>
                    <span className={`badge ${e.confidence === "high" ? "ok" : "warn"}`}>{e.confidence === "high" ? "Sure" : "Check this"}</span> {e.text}
                    {e.repo && <span className="muted small"> · {e.repo}</span>}
                  </li>
                ))}
              </ul>
              {hiddenEvidence > 0 && <p className="muted small">{hiddenEvidence} more came from repositories you cannot open.</p>}
            </details>
          )}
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
        then, it keeps the version it has. The pull request lists any calls to services the repository is not listed as using, and imports between
        services that share it; ticking the box keeps them as known issues, so only new ones fail. Only repositories you can open are listed.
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
                        <label className="muted"><input type="checkbox" name="acceptDebt" /> Treat calls that are there today as known issues</label>{" "}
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
