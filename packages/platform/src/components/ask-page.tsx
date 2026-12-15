import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AI_MODEL_NAME, DAILY_CAPS } from "@/lib/ai";
import { ASK_COOKIE, ASK_SECONDS, MAX_QUESTION, MIN_QUESTION, openAnswer, type Asked } from "@/lib/ask";
import { factInWords, importFacts, type Verdict } from "@/lib/ask-facts";
import { openAsk, readRecords, sealFor, type AskHost } from "@/lib/ask-open";
import { exampleQuestions, sourcesOf, type Place, type Records, type Source } from "@/lib/ask-sources";
import { currentUser } from "@/lib/auth";
import { needPlan } from "@/lib/billing";
import { HostTabs } from "./host-pages";
import { Empty, ErrorNotice, Notice, PageHeader, RepoTabs } from "./ui";

/**
 * The Ask page of a repository, on any host: a plain form, and the last answer its reader got, opened from their own
 * browser. Verdicts about imports and every link are made here again from what Voxium has now, never taken from the model.
 */

const VERDICT: Record<Verdict, { cls: string; label: string }> = {
  allowed: { cls: "ok", label: "Allowed" },
  warned: { cls: "warn", label: "Warned about" },
  forbidden: { cls: "bad", label: "Not allowed" },
};

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}

export async function AskPage({ host, params, searchParams }: { host: AskHost } & Props) {
  if (!(await currentUser())) redirect("/signin");
  const open = await openAsk(host, (await params).id);
  if (!open) notFound();
  const { env, place, manager } = open;
  const { error } = await searchParams;
  const header = (
    <>
      <PageHeader
        crumbs={[["Dashboard", "/dashboard"], [open.name, place.base], ["Ask"]]}
        title="Ask the architecture"
        lead="Ask where code belongs, what may import what, or why a rule changed. Every answer links to what it rests on."
      />
      {host === "github" ? <RepoTabs id={open.id} current="ask" active={open.active} manager={manager} /> : <HostTabs host={host} id={open.id} current="ask" />}
      <ErrorNotice error={error} />
    </>
  );

  let records: Records | null;
  try {
    records = await readRecords(open);
  } catch (err) {
    console.error("voxium could not read the rules for a question", open.name, (err as Error).message);
    return (
      <>
        {header}
        <Empty>The rules could not be read from the main branch just now. Load this page again in a moment.</Empty>
      </>
    );
  }
  if (!records) {
    return (
      <>
        {header}
        <Empty>
          There are no rules to ask about yet: Voxium isn&apos;t set up on the main branch, or its rule file has a mistake.
          {host === "github" && manager && !open.active && (
            <>
              {" "}
              <a href={`${place.base}/setup`}>Set up this repository</a>
            </>
          )}
        </Empty>
      </>
    );
  }

  const answer = await openAnswer(env.SESSION_SECRET, sealFor(open, records), (await cookies()).get(ASK_COOKIE)?.value);
  const plan = env.ANTHROPIC_API_KEY ? await needPlan(env, open.orgId, "team", "An answer in words") : "This Voxium has no AI key, so it cannot answer in words.";
  const action = `/api/ask/${host}/${open.id}`;
  return (
    <>
      {header}
      <form method="post" action={action}>
        <label>
          Your question
          <input type="text" name="question" required minLength={MIN_QUESTION} maxLength={MAX_QUESTION} defaultValue={answer?.question} placeholder="Where does this kind of code go?" />
        </label>
        <div className="form-actions">
          <button type="submit">Ask</button>
          <span className="muted small">An answer can take up to a minute.</span>
        </div>
      </form>

      {answer && <Answer answer={answer} records={records} place={place} />}

      <h2>Try one of these</h2>
      <div className="form-actions">
        {exampleQuestions(records).map((q) => (
          <form method="post" action={action} key={q} className="inline">
            <input type="hidden" name="question" value={q} />
            <button type="submit" className="secondary">{q}</button>
          </form>
        ))}
      </div>

      {plan && !answer?.note && <Notice>{plan} Questions about whether one module may import another are still answered, by Voxium&apos;s own check.</Notice>}
      <p className="muted small">
        Voxium picks the rules, modules and exceptions{host === "github" ? ", decisions and change requests" : ""} that go with your question, and sends them with it to
        Anthropic, where {AI_MODEL_NAME} words the answer. Never code. Neither the question nor the answer is stored: your browser keeps the last answer
        for {ASK_SECONDS / 60} minutes. Up to {DAILY_CAPS.ask.user} questions a person a day, each counted as one of the plan&apos;s AI reviews.{" "}
        <a href="/docs/ask">How it works</a>
      </p>
      {host !== "github" && (
        <p className="muted small">Voxium keeps no history of rule changes for {host === "gitlab" ? "GitLab" : "Bitbucket"}, so it cannot say here why a rule changed.</p>
      )}
    </>
  );
}

function Links({ ids, byId }: { ids: string[]; byId: Map<string, Source> }) {
  const found = ids.flatMap((id) => byId.get(id) ?? []);
  return (
    <span className="small">
      {found.map((s, i) => (
        <span key={s.id}>
          {i > 0 && " · "}
          <a href={`#source-${s.id}`}>{s.label}</a>
        </span>
      ))}
    </span>
  );
}

function Answer({ answer, records, place }: { answer: Asked; records: Records; place: Place }) {
  const byId = new Map(sourcesOf(records, place).map((s) => [s.id, s]));
  const facts = importFacts(records.arch, records.map, answer.pairs);
  // A source that is gone since, such as a withdrawn change request, takes the sentence that rested on it alone with it.
  const statements = answer.statements.filter((s) => s.sources.some((id) => byId.has(id)));
  const ruleIds = records.arch.rules.map((r) => r.id);
  const day = new Date().toISOString().slice(0, 10);
  // The rules a verdict names, and the exceptions it counts.
  const behind = (f: (typeof facts)[number]) => [
    ...[...f.broken.map((b) => b.rule), ...(f.entries ? [f.entries.rule] : [])].map((id) => `R${ruleIds.indexOf(id) + 1}`),
    ...records.arch.exceptions.flatMap((e, i) => (e.expires >= day && f.broken.some((b) => b.rule === e.rule) ? [`X${i + 1}`] : [])),
  ];
  const cited = [...new Set([...facts.flatMap(behind), ...statements.flatMap((s) => s.sources)])].flatMap((id) => byId.get(id) ?? []);
  let rest: ReactNode = null;
  if (answer.note) rest = <Notice tone="warn">{answer.note}</Notice>;
  else if (!statements.length) {
    rest = (
      <p>
        {facts.length ? "Voxium's records say no more about this." : "Voxium's records do not answer this."}{" "}
        <span className="muted">They hold the rules, modules, exceptions and {place.host === "github" ? "history of rule changes" : "map"} of this repository, not its code.</span>
      </p>
    );
  }
  return (
    <section className="card" id="answer" aria-label="Answer">
      <h2>{answer.question}</h2>
      {facts.map((f) => (
        <div className="violation" key={`${f.from}\u0000${f.to}`}>
          <p>
            <span className={`badge ${VERDICT[f.verdict].cls}`}>{VERDICT[f.verdict].label}</span> {factInWords(f)}
          </p>
          <p className="muted small">Worked out by Voxium&apos;s own check, not by the AI.</p>
        </div>
      ))}
      {statements.map((s, i) => (
        <p key={i}>
          {s.text} <Links ids={s.sources} byId={byId} />
        </p>
      ))}
      {rest}
      {cited.length > 0 && (
        <>
          <h3>What this rests on</h3>
          <ul className="changes">
            {cited.map((s) => (
              <li key={s.id} id={`source-${s.id}`}>
                <a href={s.href()}>{s.label}</a> <span className="small">{s.text}</span>
                {s.people && <span className="muted small"> {s.people}.</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {statements.length > 0 && (
        <p className="muted small">Worded by {AI_MODEL_NAME}, which can be wrong. The check on your pull request decides what may merge, not this answer.</p>
      )}
    </section>
  );
}
