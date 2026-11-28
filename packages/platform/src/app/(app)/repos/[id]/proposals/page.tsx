import { ARCH_FILE_PATH, describeRuleChanges, findProtectedChanges } from "@voxium/core";
import { notFound, redirect } from "next/navigation";
import { ArchitectureEditor } from "@/components/architecture-editor";
import { parseArch } from "@/lib/analysis";
import { currentUser } from "@/lib/auth";
import { getBranchSha, getFileAtRef } from "@/lib/github";
import { openRepo } from "@/lib/open-repo";
import { PROPOSAL_STATUS, rulesHash } from "@/lib/proposals";
import { listProposals } from "@/lib/store";
import { canManage } from "@/lib/access";
import { ADVISORY_MODEL } from "@/lib/advisory";
import { checkDraftRule, decodeDraft, MAX_SENTENCE, MIN_SENTENCE } from "@/lib/rule-draft";
import { Empty, ErrorNotice, PageHeader, ProposalBadge, RepoTabs, Section } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  /** rule and file fill in the exception form, as the page of a failing pull request links to it. */
  /** draft is a rule drafted from words, and sentence what was written, as the draft route sends them back. */
  searchParams: Promise<{ error?: string; rule?: string; file?: string; draft?: string; sentence?: string }>;
}

/** What every proposal says: what should change and why. */
function Words({ reason, title, summary, rationale }: { reason: string; title?: string; summary?: string; rationale?: string }) {
  return (
    <>
      <label>
        Title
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

export default async function ProposalsPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/api/auth/login");
  const open = await openRepo((await params).id);
  if (!open) notFound();
  const { env, repo, token, role, level } = open;
  const manager = canManage(role) && level !== "read";
  const { error, rule: askedRule, file: askedFile, draft: draftParam, sentence: askedSentence } = await searchParams;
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

  const open_ = proposals.filter((p) => p.status === "pending" || p.status === "pr_open").length;
  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Proposals"]]}
        title="Proposals"
        meta={proposals.length > 0 && <span>{open_} open of {proposals.length}</span>}
        lead={
          <>
            Anyone who can open the repository can propose a change to the rules. Agents do it with <code>propose_architecture_change</code>, people
            with <code>voxium propose</code> or the forms below. An Owner or Team Leader turns a proposal into a pull request, and someone other than
            whoever asked approves it in Voxium.
          </>
        }
      />
      <RepoTabs id={repo.id} current="proposals" active={repo.status === "active"} manager={manager} />
      <ErrorNotice error={error} />
      {proposals.length === 0 ? (
        <Empty>No proposals yet.</Empty>
      ) : (
        <div className="list">
          {proposals.map((p) => (
            <div className="item" key={p.id}>
              <span>
                <a className="item-title" href={`/repos/${repo.id}/proposals/${p.id}`}>#{p.id} {p.title}</a> <ProposalBadge status={p.status} label={PROPOSAL_STATUS[p.status]} />
              </span>
              <span className="muted small">
                {p.requester_login} · {p.created_at}
              </span>
            </div>
          ))}
        </div>
      )}

      {!current ? (
        <Empty>Voxium is not set up on {repo.default_branch}, or its rules are invalid, so there is nothing to propose a change to.</Empty>
      ) : (
        <>
          <h2>Propose a change</h2>
          <Section title="Describe a rule in words" hint="drafted by a model, checked by Voxium, proposed by you" open id="describe">
            {canDraft ? (
              <form method="post" action={`/api/repos/${repo.id}/rule-draft`}>
                <label>
                  The rule, in a sentence
                  <textarea
                    name="sentence"
                    required
                    minLength={MIN_SENTENCE}
                    maxLength={MAX_SENTENCE}
                    rows={2}
                    defaultValue={sentence}
                    placeholder="Only the data module may use the pg package."
                  />
                </label>
                <p className="muted small">
                  {ADVISORY_MODEL} turns it into a rule using the modules of {repo.default_branch}. Your sentence and the rules (module names, paths and
                  rule descriptions, never code) are sent to Anthropic; Voxium keeps neither. Nothing changes until you propose the draft and it is
                  approved. <a href="/docs/rules">The rule types</a>
                </p>
                <div className="form-actions">
                  <button type="submit" className={draft ? "secondary" : undefined}>
                    {draft ? "Draft again" : "Draft the rule"}
                  </button>
                </div>
              </form>
            ) : (
              <p className="muted">This Voxium has no model key, so rules cannot be drafted from words. Use the editor below.</p>
            )}
            {draft && (
              <form method="post" action={action} className="draft">
                <input type="hidden" name="kind" value="rule" />
                <input type="hidden" name="against" value={against} />
                <div className="card">
                  <h3>
                    Draft: <code>{draft.rule.id}</code> <span className="badge">{draft.rule.type}</span>{" "}
                    <span className={`badge ${draft.rule.severity === "block" ? "bad" : "warn"}`}>{draft.rule.severity}</span>
                  </h3>
                  {draft.explanation && <p>{draft.explanation}</p>}
                  {draftPreview.length > 0 && (
                    <ul className="changes">
                      {draftPreview.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  )}
                  <p className="muted small">
                    Read it before you propose it: a model wrote it and can be wrong. When it is turned into a pull request, Voxium lists what would
                    newly fail under it.
                  </p>
                </div>
                <label>
                  The rule (edit it if it is not quite right)
                  <textarea name="rule" required rows={8} className="mono" spellCheck={false} defaultValue={JSON.stringify(draft.rule, null, 2)} />
                </label>
                <Words
                  reason="Why the rule should be added"
                  title={`Add rule ${draft.rule.id}`}
                  summary={draft.explanation || draft.rule.description}
                  rationale={draft.rule.rationale}
                />
                <label className="check">
                  <input type="checkbox" name="acceptDebt" /> Accept as debt the violations this rule would make new
                </label>
                <div className="form-actions">
                  <button type="submit">Propose this rule</button>
                </div>
              </form>
            )}
          </Section>

          <Section title="Edit the architecture" hint="modules, layers and rules, with the editor" open={!draft} id="edit">
            <form method="post" action={action}>
              <input type="hidden" name="kind" value="edits" />
              <input type="hidden" name="against" value={against} />
              <Words reason="Why the rules should change" />
              <ArchitectureEditor arch={current} />
              <label className="check">
                <input type="checkbox" name="acceptDebt" /> Accept as debt the violations these rules would make new
              </label>
              <div className="form-actions">
                <button type="submit">Propose</button>
              </div>
            </form>
          </Section>

          <Section title="Propose an exception" hint="one rule, some files, until a date" open={prefill !== null} id="exception">
            <form method="post" action={action}>
              <input type="hidden" name="kind" value="exception" />
              <Words reason="Why it is needed (kept as the reason of the exception)" />
              <label>
                Rule
                <select name="rule" required defaultValue={prefill?.rule}>
                  {current.rules.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id}: {r.description}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Files it covers (a glob, such as src/legacy/**)
                <input type="text" name="file" required maxLength={300} defaultValue={prefill?.file} />
              </label>
              <label>
                Runs out on
                <input type="date" name="expires" required defaultValue={prefill?.expires} />
              </label>
              <div className="form-actions">
                <button type="submit">Propose</button>
              </div>
            </form>
          </Section>

          <Section title="Accept the current violations as debt" hint="only later ones fail">
            <form method="post" action={action}>
              <input type="hidden" name="kind" value="debt" />
              <p className="muted">
                Adds to voxium/baseline.json exactly the violations on {repo.default_branch} that are not accepted yet, so that only later ones fail.
                The pull request lists each of them.
              </p>
              <Words reason="Why they should be accepted" />
              <div className="form-actions">
                <button type="submit">Propose</button>
              </div>
            </form>
          </Section>

          <Section title="Change the architecture as JSON" hint="the whole voxium/architecture.json">
            <form method="post" action={action}>
              <input type="hidden" name="kind" value="architecture" />
              <input type="hidden" name="against" value={against} />
              <Words reason="Why the rules should change" />
              <label>
                voxium/architecture.json as it should be
                <textarea name="architecture" required rows={16} defaultValue={JSON.stringify(current, null, 2)} className="mono" spellCheck={false} />
              </label>
              <label className="check">
                <input type="checkbox" name="acceptDebt" /> Accept as debt the violations these rules would make new
              </label>
              <div className="form-actions">
                <button type="submit">Propose</button>
              </div>
            </form>
          </Section>
        </>
      )}
    </>
  );
}
