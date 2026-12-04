import { notFound, redirect } from "next/navigation";
import { ArchitectureEditor } from "@/components/architecture-editor";
import { SetupAssistantCard } from "@/components/setup-assistant";
import { currentUser } from "@/lib/auth";
import { draftHash, openSetup, type StoredDraft } from "@/lib/setup";
import { getSetupDraft } from "@/lib/store";

import { Empty, ErrorNotice, Notice, PageHeader, RepoTabs } from "@/components/ui";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

/** The inferred architecture, for an Owner or Team Leader to review and edit before Voxium opens the setup pull request. */
export default async function SetupPage({ params, searchParams }: Props) {
  if (!(await currentUser())) redirect("/signin");
  // The draft names files and folders, and only someone who may set up Voxium may change it.
  const access = await openSetup((await params).id);
  if (!access.ok) notFound();
  const { env, repo } = access.open;
  const { error } = await searchParams;
  const row = await getSetupDraft(env.DB, repo.id);
  const draft = row && (JSON.parse(row.draft_json) as StoredDraft);
  const hash = row ? await draftHash(row) : "";
  const infer = (label: string) => (
    <form method="post" action={`/api/repos/${repo.id}/setup/draft`}>
      <button type="submit" className={draft ? "secondary" : undefined}>{label}</button>
    </form>
  );

  return (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [repo.full_name, `/repos/${repo.id}`], ["Setup"]]}
        title="Set up Voxium"
        lead="Here is what Voxium suggests. Check it, then open the setup pull request. Nothing changes in your repository until you do."
        meta={
          row &&
          draft && (
            <>
              <span>Voxium read {draft.summary.files} files</span>
              <span>{(draft.summary.confidence * 100).toFixed(0)}% sure of the layer order</span>
            </>
          )
        }
        actions={row && draft && infer("Suggest again from the latest code")}
      />
      <RepoTabs id={repo.id} current="setup" active={repo.status === "active"} manager />
      <ErrorNotice error={error} />
      {repo.status === "active" && (
        <Notice tone="info">
          Voxium is already set up here. To change the rules, <a href={`/repos/${repo.id}/proposals`}>request a change</a> instead.
        </Notice>
      )}

      <ol className="steps-list">
        <li>
          <strong>Voxium suggests rules.</strong> It reads your main branch and proposes areas of your code, layers and rules.
        </li>
        <li>
          <strong>You check them.</strong> Change anything that looks wrong. Each part shows how sure Voxium is.
        </li>
        <li>
          <strong>You open the setup pull request.</strong> Once it is merged on GitHub, Voxium checks every pull request.
        </li>
      </ol>

      {!row || !draft ? (
        <Empty>
          <p>Voxium has not suggested rules for this repository yet. Start with step 1.</p>
          {infer("Suggest rules for this repository")}
        </Empty>
      ) : (
        <>
          {draft.opening && (
            <Notice tone="info">
              {draft.opening.by} sent this on {draft.opening.at}. Voxium is opening the pull request now. Reload the page in a moment.
            </Notice>
          )}
          {draft.submitted && (
            <Notice tone="ok">
              {draft.submitted.by} opened the setup pull request from this draft on {draft.submitted.at}. Sending it again replaces the files in that
              pull request.
            </Notice>
          )}
          {(draft.errors ?? []).map((e) => (
            <Notice tone="error" key={e}>{e}</Notice>
          ))}
          <SetupAssistantCard repoId={repo.id} hash={hash} assistant={draft.assistant} arch={draft.architecture} enabled={Boolean(env.ANTHROPIC_API_KEY)} locked={Boolean(draft.opening)} />
          <form method="post" action={`/api/repos/${repo.id}/setup`}>
            <input type="hidden" name="draft" value={hash} />
            <h2>Step 2: Check Voxium&apos;s suggestion</h2>
            <p className="muted">
              Areas of your code are called modules. Layers go top to bottom; each may only use the ones below it.
            </p>
            <ArchitectureEditor arch={draft.architecture} edits={draft.edits} proposals={draft.proposals} violations={draft.violations} />
            <h2>Step 3: Open the setup pull request</h2>
            {draft.warnings?.length ? (
              <Notice tone="warn">
                <strong>Please check</strong>
                <ul>
                  {draft.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
                <label className="check">
                  <input type="checkbox" name="confirm" /> Open the pull request anyway
                </label>
              </Notice>
            ) : null}
            <p className="muted">
              Voxium counts the known issues again from the latest code when you send this. Known issues are problems that were already there; they
              don&apos;t block anyone.
            </p>
            <div className="form-actions">
              <button type="submit">Open the setup pull request</button>
            </div>
          </form>
          <details className="small">
            <summary>Technical details</summary>
            <p className="muted">
              Suggested from commit <code>{row.commit_sha.slice(0, 12)}</code> on {repo.default_branch}, {row.updated_at}.
            </p>
            {draft.summary.notes.map((n) => (
              <p className="muted" key={n}>
                Note: {n}
              </p>
            ))}
          </details>
        </>
      )}
    </>
  );
}
