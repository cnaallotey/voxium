import type { ImpactView } from "@/lib/impact";

/**
 * The form that runs an impact check, for an Owner or Team Leader: a POST, since it reads the whole branch and counts
 * against the repository's hourly cap. fields say what to check (a draft or a proposal).
 */
export function ImpactForm({ repoId, fields, branch }: { repoId: number; fields: Record<string, string>; branch: string }) {
  return (
    <form method="post" action={`/api/repos/${repoId}/impact`} className="impact-ask">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" className="btn secondary">
        Check what this would break
      </button>{" "}
      <span className="muted small">
        Voxium tries it on the main branch (<code>{branch}</code>). Nothing is changed.
      </span>
    </form>
  );
}

/** What a change would fail on the default branch, by rule, with the first violations named. */
export function ImpactResult({ impact, branch }: { impact: ImpactView; branch: string }) {
  if (!impact.ok) {
    return (
      <div className="card impact" id="impact" role="status">
        <p className="error">{impact.reason}</p>
      </div>
    );
  }
  const { newCount, byRule, listed, preexisting, expired } = impact;
  return (
    <div className="card impact" id="impact" role="status">
      <h3>
        If this change went in today:{" "}
        {newCount === 0 ? (
          <span className="badge ok">nothing new would fail</span>
        ) : (
          <span className="badge bad">
            {newCount} new rule break{newCount === 1 ? "" : "s"}
          </span>
        )}
      </h3>
      {newCount > 0 && <p className="muted small">They would block every pull request until fixed, unless the request accepts them as known issues.</p>}
      {preexisting > 0 && <p className="muted small">{preexisting} already break today&apos;s rules, so they are not counted.</p>}
      {expired > 0 && <p className="error">{expired} exception(s) for these rules have run out, so every check would fail.</p>}
      {(byRule.length > 0 || listed.length > 0) && (
        <details className="viz-table">
          <summary>Show details</summary>
          {byRule.length > 0 && (
            <p className="muted small">
              {byRule.map(([rule, n], i) => (
                <span key={rule}>
                  {i > 0 && " · "}
                  <code>{rule}</code> {n}
                </span>
              ))}
            </p>
          )}
          {listed.length > 0 && (
            <ul className="changes">
              {listed.map((v) => (
                <li key={v.id}>
                  <code>{v.ruleId}</code> {v.file}: {v.message}
                </li>
              ))}
              {newCount > listed.length && <li className="muted">and {newCount - listed.length} more</li>}
            </ul>
          )}
          <p className="muted small">
            Checked on <code>{branch}</code> at <code>{impact.sha.slice(0, 7)}</code>.
          </p>
        </details>
      )}
    </div>
  );
}
