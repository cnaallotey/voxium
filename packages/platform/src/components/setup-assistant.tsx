import type { Architecture } from "@voxium/core";
import type { SetupAssistant, SetupSuggestion } from "@/lib/setup-ai";

function What({ s, arch }: { s: SetupSuggestion; arch: Architecture }) {
  switch (s.kind) {
    case "add_rule":
      return (
        <>
          <strong>Add rule {s.rule.id}</strong> <span className={`badge ${s.rule.severity === "block" ? "bad" : "warn"}`}>{s.rule.severity === "block" ? "Blocks" : "Warns"}</span>
          <p>{s.rule.description}</p>
          <details className="small">
            <summary>The rule</summary>
            <pre className="mono">{JSON.stringify(s.rule, null, 2)}</pre>
          </details>
        </>
      );
    case "layer_order":
      return (
        <>
          <strong>Change the layer order</strong>
          <p>
            {s.layers.join(" > ")}
            <span className="muted small"> (now {arch.layers.join(" > ")})</span>
          </p>
        </>
      );
    case "rationale":
      return (
        <>
          <strong>A clearer reason for {s.ruleId}</strong>
          <p>{s.rationale}</p>
        </>
      );
    case "drop_rule":
      return <strong>Drop rule {s.ruleId}</strong>;
  }
}

/**
 * What the AI setup assistant said about a setup draft, each suggestion with its own button, and the form that asks for
 * a review. Outside the editor's form, since forms cannot hold forms.
 */
export function SetupAssistantCard({ repoId, hash, assistant, arch, enabled, locked }: { repoId: number; hash: string; assistant?: SetupAssistant; arch: Architecture; enabled: boolean; locked?: boolean }) {
  if (!enabled && !assistant) return null;
  return (
    <section className="card" id="assistant" aria-label="AI setup assistant">
      <h2>Ask the AI to check the suggestion</h2>
      {!assistant ? (
        <p className="muted small">
          An AI reads the suggested areas, layers and rules, with counts of files and imports and the outside packages each area uses, and suggests
          what to improve. Names, folders and counts are sent to Anthropic, never your code. You apply each suggestion yourself.
        </p>
      ) : (
        <>
          {assistant.overview && <p>{assistant.overview}</p>}
          {assistant.suggestions.length === 0 && <p className="muted">The AI had nothing to suggest.</p>}
          {assistant.suggestions.map((s, i) => (
            <div className="violation" key={i}>
              <What s={s} arch={arch} />
              {s.why && <p className="muted small">{s.why}</p>}
              {s.applied ? (
                <span className="badge ok">Applied</span>
              ) : locked ? null : (
                <form method="post" action={`/api/repos/${repoId}/setup/ai/apply`}>
                  <input type="hidden" name="draft" value={hash} />
                  <input type="hidden" name="index" value={i} />
                  <button type="submit" className="secondary">
                    Apply
                  </button>
                </form>
              )}
            </div>
          ))}
          {assistant.refused.length > 0 && (
            <details className="small">
              <summary>Suggestions Voxium left out</summary>
              <ul>
                {assistant.refused.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </details>
          )}
          <p className="muted small">
            By {assistant.model} for {assistant.by} on {assistant.at} UTC, which can be wrong. Applied suggestions change the draft below; nothing
            reaches your repository until you open the setup pull request.
          </p>
        </>
      )}
      {enabled && !locked && (
        <form method="post" action={`/api/repos/${repoId}/setup/ai`}>
          <input type="hidden" name="draft" value={hash} />
          <button type="submit" className={assistant ? "secondary" : undefined}>
            {assistant ? "Ask again" : "Ask the AI"}
          </button>
        </form>
      )}
    </section>
  );
}
