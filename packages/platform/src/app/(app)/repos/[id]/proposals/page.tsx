import { ARCH_FILE_PATH, describeRuleChanges, findProtectedChanges } from "@voxium/core";
import { notFound, redirect } from "next/navigation";
import { ArchitectureEditor } from "@/components/architecture-editor";
import { parseArch } from "@/lib/analysis";
import { currentUser } from "@/lib/auth";
import { getBranchSha, getFileAtRef } from "@/lib/github";
import { openRepo } from "@/lib/open-repo";
import { rulesHash } from "@/lib/proposals";
import { listProposals } from "@/lib/store";
import { canManage } from "@/lib/access";
import { ADVISORY_MODEL } from "@/lib/advisory";
import { checkDraftRule, decodeDraft, MAX_SENTENCE, MIN_SENTENCE } from "@/lib/rule-draft";
import { draftSubject, readImpact } from "@/lib/impact";
import { ImpactForm, ImpactResult } from "@/components/impact";
import { Empty, ErrorNotice, PageHeader, ProposalBadge, RepoTabs, Section } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  /** rule and file fill in the exception form, as the page of a failing pull request links to it. */
  /** draft is a rule drafted from words, and sentence what was written, as the draft route sends them back. */
  searchParams: Promise<{ error?: string; rule?: string; file?: string; draft?: string; sentence?: string; impact?: string; edit?: string }>;
}

/** A change request's status, in plain words. */
const STATUS_WORDS: Record<string, string> = {
  pending: "Waiting for approval",
  pr_open: "Pull request open",
  merged: "Merged",
  rejected: "Rejected",
};

/** What every proposal says: what should change and why. */
function Words({ reason, title, summary, rationale }: { reason: string; title?: string; summary?: string; rationale?: string }) {
  return (
    <>
      <label>
        Short title
        <input type="text" name="title" required maxLength={200} defaultValue={title} />
      </label>
      <label>
        What should change
        <textarea name="summary" required maxLength={2000} rows={2} defaultValue={summary} />
      </label>
      <label>
        {reason}
        <textarea name="rationale" required maxLength={4000} rows={3} defaultValue={rationale} />
      </label>
    </>
  );
}

/** Accepting the rule breaks a change would add, tucked away: most people never need it. */
function AcceptKnown({ what }: { what: string }) {
  return (
    <details className="viz-table">
      <summary>More options</summary>
      <label className="check">
        <input type="checkbox" name="acceptDebt" /> Accept the rule breaks {what} would add as known issues, so they don&apos;t block anyone
      </label>
    </details>
  );
}

export default async function ProposalsPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, token, role, level } = open;
  const manager = canManage(role) && level !== "read";
  const { error, rule: askedRule, file: askedFile, draft: draftParam, sentence: askedSentence, impact: askedImpact, edit: askedEdit } = await searchParams;
  const proposals = await listProposals(env.DB, repo.id);
  const archText = await getFileAtRef(token, repo.full_name, ARCH_FILE_PATH, await getBranchSha(token, repo.full_name, repo.default_branch));
  const current = parseArch(archText);
  const action = `/api/repos/${repo.id}/proposals`;
  const against = await rulesHash(archText);
  // Filled in from a failing pull request: only a rule the rules have, and the file as it was named, in a month by default.
  const prefill =
    current && typeof askedRule === "string" && current.rules.some((r) => r.id === askedRule)
      ? {
          rule: askedRule,
          file: typeof askedFile === "string" ? askedFile.slice(0, 300) : "",
          expires: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
        }
      : null;

  // A drafted rule, from the address: checked again like any rule, so a link can only ever fill in this form.
  const decoded = current && typeof draftParam === "string" ? decodeDraft(draftParam) : null;
  const checkedDraft = current && decoded ? checkDraftRule(current, decoded.rule) : null;
  const draft = decoded && checkedDraft?.ok ? { rule: checkedDraft.rule, explanation: decoded.explanation, sentence: decoded.sentence } : null;
  const draftPreview =
    current && draft
      ? (() => {
          const before = { [ARCH_FILE_PATH]: archText };
          const after = { [ARCH_FILE_PATH]: `${JSON.stringify({ ...current, rules: [...current.rules, draft.rule] }, null, 2)}\n` };
          return describeRuleChanges(before, after, findProtectedChanges(before, before, after));
        })()
      : [];
  const sentence = draft?.sentence ?? (typeof askedSentence === "string" ? askedSentence.slice(0, MAX_SENTENCE) : "");
  const canDraft = Boolean(env.ANTHROPIC_API_KEY);
  // Advisory rules whose description is long enough to draft from, for "Make it checkable".
  const advisory = (current?.rules ?? []).filter((r) => r.type === "advisory" && r.description.trim().length >= MIN_SENTENCE && r.description.length <= MAX_SENTENCE).slice(0, 20);
  // What the draft would fail on the default branch: run by an Owner or Team Leader with the form (it reads the whole
  // branch), and shown here from what that run kept, only to whoever ran it.
  const impact =
    manager && draft && typeof draftParam === "string" ? await readImpact(env.DB, askedImpact, repo.id, open.user.id, await draftSubject(draftParam)) : null;

  const waiting = proposals.filter((p) => p.status === "pending").length;
  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Change requests"]]}
        title="Change requests"
        meta={proposals.length > 0 && <span>{waiting} waiting for approval · {proposals.length} in all</span>}
        lead="Ask to change the rules. An Owner or Team Leader approves it."
      />
      <RepoTabs id={repo.id} current="proposals" active={repo.status === "active"} manager={manager} />
      <ErrorNotice error={error} />
      {proposals.length === 0 ? (
        <Empty>No change requests yet. {current ? "Use the form below to request one." : "You can request one once Voxium is set up here."}</Empty>
      ) : (
        <div className="list">
          {proposals.map((p) => (
            <div className="item" key={p.id}>
              <span>
                <a className="item-title" href={`/repos/${repo.id}/proposals/${p.id}`}>{p.title}</a> <ProposalBadge status={p.status} label={STATUS_WORDS[p.status] ?? p.status} />
              </span>
              <span className="muted small">
                Asked by {p.requester_login} on {p.created_at} · #{p.id}
              </span>
            </div>
          ))}
        </div>
      )}

      {!current ? (
        <Empty>
          Voxium isn&apos;t set up on the main branch yet, or its rule file has a mistake. There are no rules to change until it is.
          {manager && (
            <>
              {" "}
              <a href={`/repos/${repo.id}/setup`}>Set up this repository</a>
            </>
          )}
        </Empty>
      ) : (
        <>
          <h2>Request a change</h2>
          <p className="muted">Pick one way below. Nothing changes until the request is approved.</p>
          <Section title="Describe a rule in your own words" hint="Voxium's AI drafts it, you check it" open id="describe">
            {canDraft ? (
              <form method="post" action={`/api/repos/${repo.id}/rule-draft`}>
                <label>
                  Your rule, in one sentence
                  <textarea
                    name="sentence"
                    required
                    minLength={MIN_SENTENCE}
                    maxLength={MAX_SENTENCE}
                    rows={2}
                    defaultValue={sentence}
                    placeholder="Only the data area may use the pg package."
                  />
                </label>
                <p className="muted small">
                  Your sentence and the names and folders of your rules (never your code) are sent to Anthropic ({ADVISORY_MODEL}). Voxium keeps
                  neither. <a href="/docs/rules">What rules can do</a>
                </p>
                <div className="form-actions">
                  <button type="submit" className={draft ? "secondary" : undefined}>
                    {draft ? "Draft it again" : "Draft the rule"}
                  </button>
                </div>
              </form>
            ) : (
              <p className="muted">Drafting from a sentence is off here: this Voxium has no model key. Use the editor below instead.</p>
            )}
            {canDraft && advisory.length > 0 && (
              <details className="viz-table">
                <summary>Make an advisory rule checkable</summary>
                <p className="muted small">
                  Advisory rules are only read by a model, and never block. Some can be written as a rule Voxium checks itself. Voxium&apos;s AI tries,
                  and the advisory rule stays until you remove it in the editor.
                </p>
                {advisory.map((r) => (
                  <form key={r.id} method="post" action={`/api/repos/${repo.id}/rule-draft`} className="item">
                    <input type="hidden" name="sentence" value={r.description} />
                    <input type="hidden" name="checkable" value="1" />
                    <span>
                      <code>{r.id}</code> {r.description}
                    </span>
                    <button type="submit" className="secondary">
                      Make it checkable
                    </button>
                  </form>
                ))}
              </details>
            )}
            {draft && (
              <form method="post" action={action} className="draft">
                <input type="hidden" name="kind" value="rule" />
                <input type="hidden" name="against" value={against} />
                <div className="card">
                  <h3>
                    Suggested rule{" "}
                    <span className={`badge ${draft.rule.severity === "block" ? "bad" : "warn"}`}>
                      {draft.rule.severity === "block" ? "Blocks pull requests" : "Warns only"}
                    </span>
                  </h3>
                  <p>{draft.explanation || draft.rule.description}</p>
                  {draftPreview.length > 0 && (
                    <ul className="changes">
                      {draftPreview.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  )}
                  <p className="muted small">An AI wrote this draft and can be wrong. Read it before you send it.</p>
                </div>
                {impact ? (
                  <ImpactResult impact={impact} branch={repo.default_branch} />
                ) : (
                  manager && typeof draftParam === "string" && <ImpactForm repoId={repo.id} fields={{ draft: draftParam }} branch={repo.default_branch} />
                )}
                <Words
                  reason="Why should this rule be added?"
                  title={`Add rule ${draft.rule.id}`}
                  summary={draft.explanation || draft.rule.description}
                  rationale={draft.rule.rationale}
                />
                <details className="viz-table">
                  <summary>Technical details</summary>
                  <p className="muted small">
                    Rule <code>{draft.rule.id}</code>, type <code>{draft.rule.type}</code>, {draft.rule.severity}.
                  </p>
                  <label>
                    The rule as JSON (edit it if it is not quite right)
                    <textarea name="rule" required rows={8} className="mono" spellCheck={false} defaultValue={JSON.stringify(draft.rule, null, 2)} />
                  </label>
                  <label className="check">
                    <input type="checkbox" name="acceptDebt" /> Accept the rule breaks this rule would add as known issues, so they don&apos;t block anyone
                  </label>
                </details>
                <div className="form-actions">
                  <button type="submit">Request this rule</button>
                </div>
              </form>
            )}
          </Section>

          <Section title="Change areas, layers and rules" hint="with the editor" open={!draft && askedEdit === "1"} id="edit">
            <p className="muted small">
              Or <a href={`/repos/${repo.id}/diagram/edit`}>change them on the map</a>: drag areas between layers, forbid imports between them, rename or split them.
            </p>
            <form method="post" action={action}>
              <input type="hidden" name="kind" value="edits" />
              <input type="hidden" name="against" value={against} />
              <Words reason="Why should the rules change?" />
              <ArchitectureEditor arch={current} />
              <AcceptKnown what="these rules" />
              <div className="form-actions">
                <button type="submit">Request this change</button>
              </div>
            </form>
          </Section>

          <Section title="Ask for an exception" hint="switch a rule off for some files until a date" open={prefill !== null} id="exception">
            <form method="post" action={action}>
              <input type="hidden" name="kind" value="exception" />
              <label>
                Which rule
                <select name="rule" required defaultValue={prefill?.rule}>
                  {current.rules.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id}: {r.description}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Which files (a folder or pattern, like src/legacy/**)
                <input type="text" name="file" required maxLength={300} defaultValue={prefill?.file} />
              </label>
              <label>
                Until
                <input type="date" name="expires" required defaultValue={prefill?.expires} />
              </label>
              <Words reason="Why is it needed? (kept as the reason for the exception)" />
              <div className="form-actions">
                <button type="submit">Request this exception</button>
              </div>
            </form>
          </Section>

          <details className="viz-table">
            <summary>More ways to request a change (technical)</summary>
            <Section title="Accept today's rule breaks as known issues" hint="only new ones will fail">
              <form method="post" action={action}>
                <input type="hidden" name="kind" value="debt" />
                <p className="muted">
                  Every rule break on the main branch that isn&apos;t a known issue yet becomes one. The pull request lists each of them.
                </p>
                <Words reason="Why should they be accepted?" />
                <div className="form-actions">
                  <button type="submit">Request to accept them</button>
                </div>
              </form>
            </Section>

            <Section title="Edit the rules as JSON" hint="the whole voxium/architecture.json">
              <form method="post" action={action}>
                <input type="hidden" name="kind" value="architecture" />
                <input type="hidden" name="against" value={against} />
                <Words reason="Why should the rules change?" />
                <label>
                  voxium/architecture.json as it should be
                  <textarea name="architecture" required rows={16} defaultValue={JSON.stringify(current, null, 2)} className="mono" spellCheck={false} />
                </label>
                <AcceptKnown what="these rules" />
                <div className="form-actions">
                  <button type="submit">Request this change</button>
                </div>
              </form>
            </Section>
            <p className="muted small">
              Coding agents can request changes with <code>propose_architecture_change</code>, and people with <code>voxium propose</code> on the
              command line. Someone other than whoever asked approves the pull request in Voxium.
            </p>
          </details>
        </>
      )}
    </>
  );
}
