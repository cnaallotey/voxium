import type { Note } from "@/lib/ai";
import type { RiskNote } from "@/lib/ai-review";

const RISK: Record<RiskNote["risk"], { cls: string; label: string }> = {
  low: { cls: "ok", label: "Low risk" },
  medium: { cls: "warn", label: "Medium risk" },
  high: { cls: "bad", label: "High risk" },
};

/**
 * The AI risk review of a change to the rules, for the people who approve it, and the form that asks for one. The note
 * is only shown for the version of the change it was made for.
 */
export function RiskReview({ repoId, note, fields, canAsk }: { repoId: number; note: Note<RiskNote> | null; fields: Record<string, string>; canAsk: boolean }) {
  if (!note && !canAsk) return null;
  const risk = note ? RISK[note.body.risk] : null;
  return (
    <section className="card" id="risk" aria-label="AI risk review">
      <div className="row">
        <h3>AI risk review</h3>
        {risk && <span className={`badge ${risk.cls}`}>{risk.label}</span>}
      </div>
      {note ? (
        <>
          <p>{note.body.summary}</p>
          {note.body.concerns.length > 0 && (
            <>
              <h4>Concerns</h4>
              <ul>
                {note.body.concerns.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </>
          )}
          {note.body.questions.length > 0 && (
            <>
              <h4>Questions to ask</h4>
              <ul>
                {note.body.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </>
          )}
          <p className="muted small">
            By {note.body.model} on {note.createdAt}, which can be wrong. It only advises: approving is your decision.
          </p>
        </>
      ) : (
        <p className="muted small">
          An AI reads what this change does to the rules and what it would fail, and says how risky it looks and what to ask. Voxium&apos;s sentences
          about the change, rule names, paths and the reason given are sent to Anthropic, never code. The answer is kept for 30 days.
        </p>
      )}
      {canAsk && (
        <form method="post" action={`/api/repos/${repoId}/ai-review`}>
          {Object.entries(fields).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          <button type="submit" className="secondary">
            {note ? "Review it again" : "Ask for a risk review"}
          </button>
        </form>
      )}
    </section>
  );
}
