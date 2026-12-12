import { ARCH_FILE_PATH, describeRuleChanges, findProtectedChanges, type ProtectedContents } from "@voxium/core";
import { notFound, redirect } from "next/navigation";
import { canManage, githubStanding, resolveRole } from "@/lib/access";
import { parseArch } from "@/lib/analysis";
import { currentUser } from "@/lib/auth";
import { getBranchSha } from "@/lib/github";
import { openRepo } from "@/lib/open-repo";
import { proposedArchitecture, rulesHash, storedChange } from "@/lib/proposals";
import { readProtected } from "@/lib/repo-job";
import { MAX_REASON } from "@/lib/self-approval";
import { getProposal } from "@/lib/store";
import { ErrorNotice, Notice, PageHeader, ProposalBadge } from "@/components/ui";
import { ImpactForm, ImpactResult } from "@/components/impact";
import { proposalSubject, readImpact, type ImpactView } from "@/lib/impact";
import { readRiskNote, riskProposalSubject, type RiskNote } from "@/lib/ai-review";
import type { Note } from "@/lib/ai";
import { RiskReview } from "@/components/risk-review";
import { proposalLink } from "@/lib/ticket-store";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string; pid: string }>;
  searchParams: Promise<{ error?: string; impact?: string }>;
}

/** A change request's status, in plain words. */
const STATUS_WORDS: Record<string, string> = {
  pending: "Waiting for approval",
  pr_open: "Pull request open",
  merged: "Merged",
  rejected: "Rejected",
};

export default async function ProposalPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  const { id, pid } = await params;
  const open = /^\d{1,10}$/.test(pid) ? await openRepo(id) : null;
  const proposal = open && (await getProposal(open.env.DB, open.repo.id, Number(pid)));
  if (!open || !proposal) notFound();
  const { user, org, repo, role, level, token } = open;
  const { error, impact: askedImpact } = await searchParams;
  const change = storedChange(proposal);
  const pending = proposal.status === "pending";
  const manager = pending && level !== "read" && canManage(resolveRole(await githubStanding(token, org, user), role));

  // What it would do to the rules as they are now.
  let preview: string[] = [];
  let stale = false;
  let impact: ImpactView | null = null;
  let risk: Note<RiskNote> | null = null;
  if (pending && change) {
    const before: ProtectedContents = await readProtected(token, repo.full_name, await getBranchSha(token, repo.full_name, repo.default_branch));
    const current = parseArch(before[ARCH_FILE_PATH]);
    const next = current && proposedArchitecture(current, change);
    if (next) {
      const after = { ...before, [ARCH_FILE_PATH]: `${JSON.stringify(next, null, 2)}\n` };
      preview = describeRuleChanges(before, after, findProtectedChanges(before, before, after));
    }
    const hash = await rulesHash(before[ARCH_FILE_PATH]);
    stale = !!change.architecture && change.against !== hash;
    // The AI risk review of this change, for the rules as they are now: only for whoever may approve it.
    if (manager && !stale) risk = await readRiskNote(open.env.DB, repo.id, riskProposalSubject(proposal.id), hash);
    // What it would fail on the default branch: run by an Owner or Team Leader with the form (it reads the whole branch),
    // and shown here from what that run kept, only to whoever ran it.
    if (manager && current && !stale) impact = await readImpact(open.env.DB, askedImpact, repo.id, user.id, proposalSubject(proposal.id));
  }
  const action = `/api/repos/${repo.id}/proposals/${proposal.id}`;
  const ticket = await proposalLink(open.env.DB, repo.id, proposal.id);
  const asker = proposal.requester_login;
  const pullLink =
    proposal.pr_number !== null ? <a href={`/repos/${repo.id}/pulls/${proposal.pr_number}`}>pull request #{proposal.pr_number}</a> : null;

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Change requests", `/repos/${repo.id}/proposals`], [`#${proposal.id}`]]}
        title={proposal.title}
        meta={
          <>
            <ProposalBadge status={proposal.status} label={STATUS_WORDS[proposal.status] ?? proposal.status} />
            <span>
              Asked by {asker} on {proposal.created_at}, {proposal.source === "pr" ? "in a file of a pull request" : "in Voxium"}
            </span>
            {ticket?.url && (
              <span>
                Ticket <a href={ticket.url}>{ticket.external_key}</a>
                {ticket.state === "resolved" ? " (resolved)" : ""}
              </span>
            )}
          </>
        }
        lead="A request to change the rules of this repository."
      />
      <ErrorNotice error={error} />

      <div className="card">
        <h2>What would change</h2>
        <p className="prewrap">{proposal.summary}</p>
        {pending && (
          <>
            {preview.length > 0 && (
              <ul className="changes">
                {preview.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            )}
            {!change && (
              <p className="muted">
                This request only describes a change in words. To make it real, <a href={`/repos/${repo.id}/proposals`}>request the exact change</a>.
              </p>
            )}
            {change?.acceptDebt && (
              <p>It also turns the rule breaks the new rules would add on the main branch into known issues. The pull request lists each one.</p>
            )}
            {stale && (
              <p className="error">
                The rules changed after this request was made. It would replace all of them, so it can&apos;t go ahead as it is. Reject it and ask
                again.
              </p>
            )}
          </>
        )}
        <h3>Why</h3>
        <p className="prewrap">{proposal.rationale}</p>
      </div>

      {pending && change && !stale && manager &&
        (impact ? (
          <ImpactResult impact={impact} branch={repo.default_branch} />
        ) : (
          <ImpactForm repoId={repo.id} fields={{ proposal: String(proposal.id) }} branch={repo.default_branch} />
        ))}

      {pending && change && !stale && manager && (
        <RiskReview
          repoId={repo.id}
          note={risk}
          canAsk={Boolean(open.env.ANTHROPIC_API_KEY)}
          fields={{ proposal: String(proposal.id), ...(impact && typeof askedImpact === "string" ? { impact: askedImpact } : {}) }}
        />
      )}

      <h2>What happens next</h2>
      {proposal.status === "pending" && (
        <p>
          An Owner or Team Leader can open a pull request with this change. The change counts only once that pull request is approved in Voxium,
          usually by someone other than {asker}, and merged.
        </p>
      )}
      {proposal.status === "pr_open" && (
        <Notice tone="info">
          {pullLink ? <>Voxium opened {pullLink} with the change</> : "Voxium is opening a pull request with the change"}
          {proposal.decided_by && ` (opened by ${proposal.decided_by})`}. It is not approved yet: next, the pull request is approved in Voxium, usually
          by someone other than {asker}, and then merged.
        </Notice>
      )}
      {proposal.status === "merged" && (
        <Notice tone="ok">Merged{pullLink && <> in {pullLink}</>}. The change is part of the rules now. Nothing else to do.</Notice>
      )}
      {proposal.status === "rejected" && (
        <Notice tone="error">
          Rejected{proposal.decided_by && ` by ${proposal.decided_by}`}
          {pullLink && <> ({pullLink})</>}. Nothing changes.
          {proposal.decided_reason && <p className="prewrap">{proposal.decided_reason}</p>}
        </Notice>
      )}

      {manager && change && !stale && (
        <form method="post" action={action} className="form-actions">
          <input type="hidden" name="action" value="open_pr" />
          <button type="submit">Open a pull request with this change</button>
          <span className="muted small">Nothing changes until that pull request is approved and merged.</span>
        </form>
      )}
      {manager && (
        <form className="card" method="post" action={action}>
          <h3>Or reject it</h3>
          <input type="hidden" name="action" value="reject" />
          <label>
            Why not? Everyone who can open this repository will see your reason.
            <textarea name="reason" required minLength={10} maxLength={MAX_REASON} rows={3} />
          </label>
          <button type="submit" className="danger">Reject this change</button>
        </form>
      )}
    </>
  );
}
