import { ARCH_FILE_PATH, describeRuleChanges, isContractLabel, ownedChange } from "@voxium/core";
import { notFound, redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getPull } from "@/lib/github";
import { openRepo } from "@/lib/open-repo";
import { proposalApprovalProblem } from "@/lib/proposals";
import { contractsInView, findApprover, findRuleChanges, readRules } from "@/lib/repo-job";
import { MAX_REASON, selfApprovalProblem } from "@/lib/self-approval";
import { getProposalByPr, getSelfApproval, getPrCheck, type Decision } from "@/lib/store";
import { listRuleDecisions, ruleHistory } from "@/lib/rule-history";
import { DECISION_LABEL } from "@/lib/decisions";
import { agentSummary } from "@/lib/api-tokens";
import type { StoredOutcome } from "@/lib/analysis-types";
import { affectedServices } from "@/lib/system-map";

import { ErrorNotice, Notice, PageHeader } from "@/components/ui";
import { RiskReview } from "@/components/risk-review";
import { pullSubject, readRiskNote } from "@/lib/ai-review";
import { canManage, githubStanding, resolveRole } from "@/lib/access";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string; number: string }>;
  searchParams: Promise<{ error?: string }>;
}

export default async function PullPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const { id, number } = await params;
  const open = /^\d{1,10}$/.test(number) ? await openRepo(id) : null;
  if (!open) notFound();
  const { env, user, org, repo, role, level, token } = open;
  const pull = await getPull(token, repo.full_name, Number(number));
  if (!pull) notFound();
  const { error } = await searchParams;

  const commit = { repoId: repo.id, number: pull.number, headSha: pull.head.sha, baseRef: pull.base.ref };
  const rules = pull.state === "open" ? await readRules(token, { fullName: repo.full_name, ...commit }) : null;
  const changed = rules ? await findRuleChanges(token, repo.full_name, rules, pull.head.sha) : [];
  const changes = rules ? describeRuleChanges(...contractsInView(rules), changed) : [];
  const affected = rules ? await affectedServices(env.DB, org.id, user.id, rules.base[ARCH_FILE_PATH], changed) : { contracts: [], mapVersion: null };
  // The modules whose owners may approve this change instead of an Owner or Team Leader.
  const owned = rules && changed.length ? ownedChange(...contractsInView(rules), changed) : null;
  const approval = changed.length
    ? await findApprover(env, token, { fullName: repo.full_name, authorId: pull.user.id, headRef: pull.head.ref, ...commit }, { repo, org }, rules!.head, owned)
    : null;
  // Voxium wrote the pull request of a proposal, so only an approval given here counts for it.
  const proposal = await getProposalByPr(env.DB, repo.id, pull.number);
  const mine = !proposal && pull.user.id === user.github_id;
  const given = proposal ? await getSelfApproval(env.DB, commit, "proposal") : null;
  const own = proposal ? (given?.user_id === user.id ? given : null) : mine ? await getSelfApproval(env.DB, commit) : null;
  const problem = !changed.length || !rules
    ? null
    : proposal
      ? await proposalApprovalProblem(token, org, repo, user, role, proposal, { authorId: pull.user.id, baseRef: pull.base.ref }, rules.head)
      : mine
        ? await selfApprovalProblem(token, org, repo.full_name, user, role)
        : null;
  // The AI risk review of this commit's change to the rules, for an Owner or Team Leader who may approve it.
  // When GitHub cannot say, the page shows without it.
  const approver =
    changed.length > 0 && level !== "read" && (await githubStanding(token, org, user).then((s) => canManage(resolveRole(s, role)), () => false));
  const risk = approver ? await readRiskNote(env.DB, repo.id, pullSubject(pull.number), pull.head.sha) : null;
  // Directly, however many checks of other pull requests came after it.
  const check = await getPrCheck(env.DB, repo.id, pull.number, pull.head.sha);
  const agents = pull.head.ref ? await agentSummary(env.DB, repo.id, { branch: pull.head.ref }) : { sessions: 0, checked: 0 };
  const outcome = check ? (JSON.parse(check.summary_json) as StoredOutcome) : null;
  // Why each rule this commit breaks exists: its rationale, and the merged change in the decision log that added it.
  const broken = outcome ? [...new Map(outcome.newViolations.map((v) => [v.ruleId, v])).values()] : [];
  // Read for these rules, not as the newest page of the log, which an old rule's origin falls out of.
  const decisions = broken.length ? await listRuleDecisions(env.DB, repo.github_repo_id, broken.map((v) => v.ruleId)) : [];
  const breaks = outcome?.newViolations.length ?? 0;
  const short = pull.head.sha.slice(0, 7);
  // One sentence that says how the check went, in words and not only in colour.
  const verdict = !outcome
    ? { cls: "info", badge: "Waiting", text: "Voxium has not checked the latest commit yet. The result shows here once it has." }
    : outcome.state === "success"
      ? { cls: "ok", badge: "Passed", text: "This pull request follows your architecture rules." }
      : outcome.state === "error"
        ? { cls: "error", badge: "Could not check", text: "Voxium could not finish checking this pull request." }
        : breaks > 0
          ? { cls: "error", badge: "Failed", text: `This pull request breaks ${breaks === 1 ? "1 rule" : `${breaks} rules`}.` }
          : { cls: "error", badge: "Failed", text: "This pull request did not pass the Voxium check." };

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], [`#${pull.number}`]]}
        title={pull.title}
        meta={
          <>
            <span className={`badge ${pull.state === "open" ? "info" : pull.merged ? "ok" : ""}`}>{pull.state === "open" ? "Open" : pull.merged ? "Merged" : "Closed"}</span>
            <span>by {pull.user.login}</span>
          </>
        }
        lead="See if this pull request follows your architecture rules, and how to fix it if not."
        actions={<a className="btn secondary" href={pull.html_url}>Open on GitHub</a>}
      />
      <ErrorNotice error={error} />
      {proposal && (
        <Notice tone="info">
          Voxium wrote this pull request for <a href={`/repos/${repo.id}/proposals/${proposal.id}`}>change request #{proposal.id}</a>, asked for by{" "}
          {proposal.requester_login}.
        </Notice>
      )}

      <section className={`notice ${verdict.cls}`} aria-label="Result">
        <h2>
          <span className={`badge ${verdict.cls === "info" ? "warn" : verdict.cls === "ok" ? "ok" : "bad"}`}>{verdict.badge}</span> {verdict.text}
        </h2>
        {outcome && outcome.state !== "success" && /needs .*approval/i.test(outcome.description) && (
          <p>It also changes the rules, so an Owner or Team Leader has to approve it in Voxium.</p>
        )}
        {outcome && (
          <details className="small">
            <summary>What Voxium posted on GitHub</summary>
            <p className="muted">{outcome.description}</p>
          </details>
        )}
        {outcome && outcome.state !== "success" && (
          <p>
            <strong>How to fix it:</strong>{" "}
            {breaks > 0
              ? "Change the code so it follows each rule below, then push again. If a rule should not apply here, request an exception."
              : changed.length > 0
                ? "This pull request changes the rules, so it needs approval. See Approval below."
                : "Push again to run the check again, or ask an Owner or Team Leader."}
          </p>
        )}
        <details className="small">
          <summary>Technical details</summary>
          <p className="muted">
            Into <code>{pull.base.ref}</code> · commit <code>{short}</code>
          </p>
        </details>
      </section>

      {agents.sessions > 0 && (
        <p className="muted">
          {agents.sessions} coding agent session{agents.sessions === 1 ? "" : "s"} reported on <code>{pull.head.ref}</code>,{" "}
          {agents.checked === agents.sessions ? "all" : agents.checked} of them checked the rules with Voxium.
        </p>
      )}

      {breaks > 0 && (
        <div className="card">
          <h3>What broke</h3>
          {outcome!.newViolations.map((v, i) => (
            <div className="violation" key={i}>
              <div>{v.message}</div>
              <div className="muted small">
                Rule <code>{v.ruleId}</code> in {v.file}
                {v.line ? `:${v.line}` : ""}
              </div>
              {pull.state === "open" && (
                <a className="small" href={`/repos/${repo.id}/proposals?${new URLSearchParams({ rule: v.ruleId, file: v.file })}#exception`}>
                  Request an exception for this
                </a>
              )}
            </div>
          ))}
          <p className="muted small">An exception switches a rule off for some files until a date.</p>
        </div>
      )}

      {broken.length > 0 && (
        <div className="card" id="why">
          <h3>Why these rules exist</h3>
          {broken.map((v) => {
            const { added, changed } = ruleHistory(decisions, v.ruleId);
            const link = (d: Decision) => <a href={`https://github.com/${repo.full_name}/pull/${d.pr_number}`}>#{d.pr_number}</a>;
            return (
              <div className="why" key={v.ruleId}>
                <p>
                  {v.rationale} <span className="muted small">(<code>{v.ruleId}</code>)</span>
                </p>
                <p className="muted small">
                  {added?.kind === "setup" ? (
                    <>
                      There since the setup in {link(added)}, merged {added.merged_at.slice(0, 10)}.
                    </>
                  ) : added ? (
                    <>
                      Added in {link(added)}, {added.approved_by ? `approved by ${added.approved_by}` : DECISION_LABEL[added.kind].toLowerCase()} and merged{" "}
                      {added.merged_at.slice(0, 10)}
                      {added.reason ? <>: “{added.reason}”</> : "."}
                    </>
                  ) : (
                    "Not in the history of rule changes: it was added before Voxium kept one."
                  )}
                  {changed && (
                    <>
                      {" "}Last changed in {link(changed)}
                      {changed.approved_by && `, approved by ${changed.approved_by}`}.
                    </>
                  )}
                </p>
              </div>
            );
          })}
          <p className="muted small">
            If a rule no longer fits, <a href={`/repos/${repo.id}/proposals`}>request a change</a> rather than working around it.
          </p>
        </div>
      )}

      {outcome && (outcome.warnings ?? []).length > 0 && (
        <div className="card">
          <h3>Warnings (these don&apos;t block)</h3>
          {outcome.warnings!.map((v, i) => (
            <div className="violation" key={i}>
              <div>{v.message}</div>
              <div className="muted small">
                Rule <code>{v.ruleId}</code> in {v.file}
                {v.line ? `:${v.line}` : ""}
              </div>
            </div>
          ))}
          {(outcome.warningCount ?? 0) > outcome.warnings!.length && <p className="muted">And {outcome.warningCount! - outcome.warnings!.length} more.</p>}
        </div>
      )}

      {outcome?.warningsUnknown && (
        <div className="card">
          <h3>Warnings (these don&apos;t block)</h3>
          <p className="muted">Voxium could not list them, because it could not read the code this pull request started from.</p>
        </div>
      )}

      {/* A branch name can hold characters a shell runs, so the command is only written for plain names. */}
      {outcome && pull.state === "open" && /^[A-Za-z0-9._/-]{1,200}$/.test(pull.base.ref) && !pull.base.ref.startsWith("-") && (
        <details className="card local-run">
          <summary>Run this check on your machine</summary>
          <p className="muted small">For developers: the same rules, from {pull.base.ref}, against this pull request&apos;s code, before you push again.</p>
          <pre className="mono">
            <code>{`git fetch origin pull/${pull.number}/head:voxium-pr-${pull.number} ${pull.base.ref}
git checkout voxium-pr-${pull.number}
${env.VOXIUM_CLI_PACKAGE ? `npx --yes ${env.VOXIUM_CLI_PACKAGE}` : "voxium"} check --rules-from refs/remotes/origin/${pull.base.ref}`}</code>
          </pre>
          {!env.VOXIUM_CLI_PACKAGE && <p className="muted small">With the Voxium CLI installed. Agents can call the same checks through <a href="/docs/agents">the MCP server</a>.</p>}
        </details>
      )}

      {pull.state === "open" && (
        <>
          <h2>Changes to the rules</h2>
          {!rules && (
            <p className="muted">
              Voxium is not set up on the branch this pull request goes into (<code>{pull.base.ref}</code>).
            </p>
          )}
          {rules && changed.length === 0 && <p className="muted">This pull request does not change the rules or break a contract, so it needs no approval.</p>}
          {changed.length > 0 && (
            <div className="card">
              <p>{changed.every(isContractLabel) ? "This pull request makes a change other services may not be ready for:" : "This pull request changes the rules:"}</p>
              <ul className="changes">
                {changes.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
              {affected.contracts.some((c) => c.services.length > 0) && (
                <div className="affected">
                  <p>Who this can break:</p>
                  <ul>
                    {affected.contracts.flatMap((c) =>
                      c.services.map((s, i) => (
                        <li key={`${c.path}-${i}`}>
                          <strong>{s.name}</strong>
                          {s.channel && <span className="muted"> over {s.channel}</span>}, which uses <code>{c.path}</code>
                          {s.repo ? (
                            <> · <a href={`/repos/${s.repo.id}`}>{s.repo.full_name}</a></>
                          ) : s.missing === "hidden" ? (
                            <span className="muted"> · in a repository you cannot open</span>
                          ) : s.missing === "unknown" ? (
                            <span className="muted"> · not in the organization&apos;s system map</span>
                          ) : null}
                        </li>
                      )),
                    )}
                  </ul>
                  <p className="muted small">
                    From the contracts listed on {pull.base.ref}
                    {affected.mapVersion ? `, with repositories from version ${affected.mapVersion} of the system map` : ""}. A service nobody added to the map is not listed.
                  </p>
                </div>
              )}
              <p className="muted small">
                Files that need approval: {changed.join(", ")}. <a href={`${pull.html_url}/files`}>Read the full change on GitHub</a>
              </p>
            </div>
          )}
          {approver && <RiskReview repoId={repo.id} note={risk} canAsk={Boolean(env.ANTHROPIC_API_KEY)} fields={{ pull: String(pull.number) }} />}
        </>
      )}

      {changed.length > 0 && (
        <>
          <h2>Approval</h2>
          {approval ? (
            <div className="card">
              <span className="badge ok">Approved</span> by {approval.login}
              {approval.kind === "self_approved" && ", for their own pull request"}
              {approval.reason && <p className="prewrap">{approval.reason}</p>}
              {own && (
                <form method="post" action={`/api/repos/${repo.id}/pulls/${pull.number}/approval`}>
                  <input type="hidden" name="action" value="withdraw" />
                  <button type="submit" className="secondary">Withdraw approval</button>
                </form>
              )}
            </div>
          ) : proposal ? (
            problem ? (
              <Notice tone="warn">
                <span className="badge warn">Needs approval</span> GitHub reviews do not count for this pull request, because Voxium wrote it. {problem}
              </Notice>
            ) : (
              <form className="card" method="post" action={`/api/repos/${repo.id}/pulls/${pull.number}/approval`}>
                <p>
                  <span className="badge warn">Needs approval</span> GitHub reviews do not count for this pull request, because Voxium wrote it. Approve
                  it here, with a reason for the history of rule changes.
                </p>
                <p className="muted small">
                  Your approval covers only this version (commit <code>{short}</code>). A new push needs a new approval.
                </p>
                <input type="hidden" name="action" value="approve" />
                <input type="hidden" name="sha" value={pull.head.sha} />
                <input type="hidden" name="base" value={pull.base.ref} />
                <label>
                  Why should the rules change?
                  <textarea name="reason" required minLength={10} maxLength={MAX_REASON} rows={4} />
                </label>
                <button type="submit">Approve this change</button>
              </form>
            )
          ) : !mine ? (
            <Notice tone="info">
              <span className="badge warn">Needs approval</span> An Owner or Team Leader with write access has to approve this commit in a GitHub review
              {owned && pull.base.ref === repo.default_branch ? (
                <>
                  , or the owners of what it changes, one for each:{" "}
                  {owned.map((p, i) => (
                    <span key={p.module}>
                      {i > 0 && "; "}
                      <strong>{p.module}</strong> ({p.owners.join(", ")})
                    </span>
                  ))}
                </>
              ) : null}
              .
            </Notice>
          ) : problem ? (
            <Notice tone="warn">{problem}</Notice>
          ) : (
            <form className="card" method="post" action={`/api/repos/${repo.id}/pulls/${pull.number}/approval`}>
              <p>
                <span className="badge warn">Needs approval</span> You wrote this pull request, and nobody else can approve it. You can, with a reason for
                the history of rule changes.
              </p>
              <p className="muted small">
                Your approval covers only this version (commit <code>{short}</code>). A new push needs a new approval.
              </p>
              <input type="hidden" name="action" value="approve" />
              <input type="hidden" name="sha" value={pull.head.sha} />
              <input type="hidden" name="base" value={pull.base.ref} />
              <label>
                Why should the rules change?
                <textarea name="reason" required minLength={10} maxLength={MAX_REASON} rows={4} />
              </label>
              <button type="submit">Approve this change</button>
            </form>
          )}
        </>
      )}
    </>
  );
}
