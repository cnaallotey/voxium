import type { ReactNode } from "react";
import { bandOf, changeText, NO_SCORE_TEXT, REASON_TEXT, topActions, type Health, type ReasonKey } from "@/lib/health";
import type { RepoHealth, ScoreHistory } from "@/lib/health-store";
import { badgePath, type BadgeRow } from "@/lib/health-badge";
import { LineChart, RankBars } from "./charts";
import { SERIES } from "./chart-colors";

/** The architecture health score on the pages of a repository and an organization. */

const BAND = { good: "ok", fair: "warn", poor: "bad" } as const;
const BAND_WORD = { good: "Good", fair: "Fair", poor: "Poor" } as const;

export function ScoreBadge({ score }: { score: number }) {
  const band = bandOf(score);
  return <span className={`badge ${BAND[band]}`}>{BAND_WORD[band]}</span>;
}

/** Where each reason is dealt with, and what to do there. Paying down with AI is for Owners and Team Leaders. */
const ACTION: Record<ReasonKey, { text: string; to: (repo: string, manager: boolean) => string }> = {
  fresh: { text: "Fix the new rule breaks", to: (r) => `${r}/drift#by-rule` },
  known: { text: "Fix known issues", to: (r, manager) => `${r}/drift#${manager ? "paydown" : "by-rule"}` },
  cycles: { text: "Break the cycles between modules", to: (r) => `${r}/diagram` },
  expired: { text: "Renew or remove the expired exceptions", to: (r) => `${r}/drift#exceptions` },
  warnings: { text: "Clear the warnings", to: (r) => `${r}/drift#by-rule` },
  opaque: { text: "Write out the hidden imports", to: (r) => `${r}/drift#by-rule` },
  unread: { text: "Fix or leave out the files that could not be read", to: (r) => `${r}/drift#analyses` },
  rise: { text: "Stop the rise in issues", to: (r) => `${r}/drift` },
};

const points = (n: number) => `${n} ${n === 1 ? "point" : "points"}`;

/** A repository's score: the number, its change over a week, what cost points, and what would raise it most. */
export function HealthCard({ repoId, of, manager, history, children }: { repoId: number; of: RepoHealth; manager: boolean; history?: ScoreHistory | null; children?: ReactNode }) {
  const { health, at, change } = of;
  const repo = `/repos/${repoId}`;
  if (!health.ok) {
    return (
      <section className="card health" id="health">
        <div className="row">
          <h2>Architecture health</h2>
          <span className="badge">No score</span>
        </div>
        <p>{NO_SCORE_TEXT[health.why]}</p>
        <p className="muted small">
          Voxium shows no number until it has enough to go on. <a href="/docs/health-score#missing">When there is no score</a>
        </p>
        {children}
      </section>
    );
  }
  const actions = topActions(health);
  // Today's end of the line is the number above it, which an exception that ran out since the analysis can have changed.
  const values = history && [...history.values.slice(0, -1), health.score];
  return (
    <section className="card health" id="health">
      <div className="row">
        <h2>Architecture health</h2>
        <ScoreBadge score={health.score} />
      </div>
      <div className="health-grid">
        <div>
          <p className="health-score">
            <strong>{health.score}</strong> <span className="muted">out of 100</span>
          </p>
          <p className="muted small">
            {change === null ? "No change to show yet: that needs a score from a week ago." : `${changeText(change).replace(/^./, (c) => c.toUpperCase())}.`} From the
            analysis of {at?.slice(0, 10)}. <a href="/docs/health-score">How it is worked out</a>
          </p>
          {actions.length > 0 && (
            <>
              <h3>What would raise it most</h3>
              <ol className="health-actions">
                {actions.map((a) => (
                  <li key={a.key}>
                    <a href={ACTION[a.key].to(repo, manager)}>{ACTION[a.key].text}</a>{" "}
                    {a.gain > 0 && <span className="muted small">up to {points(a.gain)} more</span>}
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
        <div>
          <h3>Points lost</h3>
          {health.reasons.length === 0 ? (
            <p className="muted small">None: the last analysis found nothing that breaks the rules.</p>
          ) : (
            <RankBars unit="points lost" color={SERIES.alert} items={health.reasons.map((r) => ({ name: REASON_TEXT[r.key](r.count), value: r.lost, href: ACTION[r.key].to(repo, manager) }))} />
          )}
        </div>
      </div>
      {history && values && (
        <>
          <h3>The score over time</h3>
          <LineChart
            days={history.days}
            max={100}
            series={[{ name: "Health score", color: SERIES.calm, values }]}
            label={`The health score went from ${values[0]} to ${health.score} between ${history.days[0]} and ${history.days.at(-1)}.`}
          />
          {history.older && <p className="muted small">Earlier scores came from an older formula and cannot be compared, so the line leaves them out. They are in the table below.</p>}
        </>
      )}
      {children}
    </section>
  );
}

/** A score in a table, with its change over a week. */
export function ScoreCell({ of }: { of: RepoHealth | undefined }) {
  if (!of?.health.ok) return <span className="muted" title={of && !of.health.ok ? NO_SCORE_TEXT[of.health.why] : undefined}>No score</span>;
  const { health, change } = of;
  return (
    <>
      <strong>{health.score}</strong> {change !== null && change !== 0 && <span className="muted small nowrap">{changeText(change)}</span>}
    </>
  );
}

/** The README badge, on a repository's settings page. Its address is shown only to those who may turn it off. */
export function BadgeCard({ repoId, appUrl, badge, health, manager }: { repoId: number; appUrl: string; badge: BadgeRow | null; health: Health; manager: boolean }) {
  const url = badge && `${appUrl}${badgePath(badge.token)}`;
  const button = (action: string, label: string, cls?: string) => (
    <form method="post" action={`/api/repos/${repoId}/badge`}>
      <input type="hidden" name="action" value={action} />
      <button type="submit" className={cls}>{label}</button>
    </form>
  );
  return (
    <section className="card settings-card" id="badge">
      <div className="row">
        <h3>Health score badge</h3>
        <span className={`badge ${badge ? "ok" : ""}`}>{badge ? "On" : "Off"}</span>
      </div>
      <p className="muted small">
        A small picture of this repository&apos;s <a href="/docs/health-score">architecture health score</a> for its README. Anyone who has its address
        sees the score, also when the repository is private. It shows nothing else.
      </p>
      {manager && url && (
        <>
          <p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={badgePath(badge.token)} alt={health.ok ? `Architecture health: ${health.score} out of 100` : "Architecture health: no score yet"} height={20} />
          </p>
          <label>
            Markdown for the README
            <input type="text" readOnly value={`![Architecture health](${url})`} />
          </label>
          <p className="muted small">
            On since {badge.created_at.slice(0, 10)}. Turning it off, or giving it a new address, stops the old address at once; a README may show the old
            picture for some minutes more.
          </p>
        </>
      )}
      {manager && (
        <div className="form-actions">
          {badge ? (
            <>
              {button("renew", "Give it a new address", "secondary")}
              {button("off", "Turn the badge off", "danger")}
            </>
          ) : (
            button("on", "Turn the badge on")
          )}
        </div>
      )}
    </section>
  );
}
