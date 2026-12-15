import { AI_MODEL_NAME, DAILY_CAPS } from "@/lib/ai";
import { ASK_SECONDS, KEPT_DAYS, MAX_QUESTION, MONTH_SHARE, monthlyQuestions } from "@/lib/ask";
import { PLAN_LIMITS } from "@/lib/billing";
import type { Guide } from "./docs";
import { Note } from "./docs-bits";

/** The guide to asking about an architecture. Its limits come from the code that holds them. */
export const askArchitecture: Guide = {
  slug: "ask",
  group: "Working with Voxium",
  icon: "file",
  title: "Ask the architecture",
  summary: "Ask in plain words where code belongs, what may import what, or why a rule changed, and get a short answer with links to what it rests on.",
  sections: [
    ["ask", "Ask a question"],
    ["sources", "What it answers from"],
    ["exact", "What Voxium works out itself"],
    ["sent", "What is sent to Anthropic"],
    ["limits", "Plan and limits"],
    ["stored", "What Voxium keeps"],
    ["trust", "The checks decide, not the answers"],
  ],
  body: (
    <>
      <h2 id="ask">Ask a question</h2>
      <p>
        Open a repository and choose <strong>Ask</strong>. Everyone who may open the repository on Voxium may ask, on GitHub, GitLab and Bitbucket. The
        page is there once the rules are on the main branch, and suggests a few questions that fit the repository.
      </p>
      <ul>
        <li>&ldquo;Where does billing code go?&rdquo;</li>
        <li>&ldquo;May the web layer import from the database?&rdquo;</li>
        <li>&ldquo;Why was LAYER01 relaxed?&rdquo;</li>
      </ul>
      <p>
        A question has up to {MAX_QUESTION} characters and stands on its own: Voxium does not remember the one before it. Use the names of modules and
        rules as your rules file writes them, since that is how Voxium finds what goes with the question.
      </p>

      <h2 id="sources">What it answers from</h2>
      <ul>
        <li>The rules, modules, layers and exceptions on the main branch.</li>
        <li>The last <a href="/docs/rules-map">map</a> of which module imports which.</li>
        <li>For GitHub repositories, the decision log and the change requests, with the reasons people gave.</li>
      </ul>
      <p>
        That is all: one repository, and never its code. Voxium keeps no decision log or change requests for GitLab and Bitbucket, so it cannot say there
        why a rule changed. When the records do not answer a question, the page says so.
      </p>
      <p>
        Each statement of an answer links to the rule, module, exception, decision or change request it rests on. Voxium makes those links itself. A
        statement that names no source, or only sources that do not exist, is left out.
      </p>

      <h2 id="exact">What Voxium works out itself</h2>
      <p>
        Whether one module may import another has an exact answer. Voxium runs the same check as on a pull request and shows the result above the answer,
        marked as its own. The AI is given that result, and an answer that reports the opposite is not shown.
      </p>
      <p>
        This part works on every plan, also when the limits below are used up or the AI does not answer. It judges modules, not single files: rules about
        the folders of services are named but not worked out, and without a map a cycle cannot be seen.
      </p>

      <h2 id="sent">What is sent to Anthropic</h2>
      <p>For each question, Voxium sends Anthropic, where {AI_MODEL_NAME} words the answer:</p>
      <ul>
        <li>your question;</li>
        <li>the rules, modules, layers and exceptions that go with it, with their descriptions, paths and reasons;</li>
        <li>for GitHub, the decisions and change requests that go with it, with their titles and reasons;</li>
        <li>what Voxium worked out about imports, and how often modules import each other.</li>
      </ul>
      <p>
        Not sent: code, who is asking, the repository&apos;s name, and the fields that say who owns, asked for or approved something. The page shows those
        names next to each source instead. A name someone wrote into a reason is part of that reason and is sent with it.
      </p>

      <h2 id="limits">Plan and limits</h2>
      <p>
        Answers in words need the Team plan or the Organization plan, like the other AI features that go beyond the review of a pull request. Each question
        counts as one of the plan&apos;s AI reviews of the month. So that one person cannot use them all:
      </p>
      <ul>
        <li>one person may ask {DAILY_CAPS.ask.user} questions a day;</li>
        <li>everyone in an organization together may ask {DAILY_CAPS.ask.org} a day;</li>
        <li>
          one person may use {MONTH_SHARE * 100}% of the plan&apos;s AI reviews of a month on questions: {monthlyQuestions(PLAN_LIMITS.team.reviews)} on
          Team and {monthlyQuestions(PLAN_LIMITS.org.reviews)} on Organization.
        </li>
      </ul>
      <p>The page says which limit was reached. A question the AI did not answer in time is not counted.</p>

      <h2 id="stored">What Voxium keeps</h2>
      <p>
        Neither the question nor the answer is stored. The answer goes back to your browser in an encrypted cookie that only Voxium can open, for you, on
        that repository, for {ASK_SECONDS / 60} minutes or until the rules change. For the limits, Voxium keeps that you asked a question and when.
        That is removed after {KEPT_DAYS} days, the next time someone in the organization asks.
      </p>

      <h2 id="trust">The checks decide, not the answers</h2>
      <p>
        An answer changes nothing and allows nothing. The AI can misread a rule, and what people wrote in rules, reasons and change requests can mislead
        it. Follow the links before you rely on an answer. What may merge is decided by the check on the pull request.
      </p>
      <Note>
        To ask before you write code, let your <a href="/docs/agents">coding agent</a> use Voxium&apos;s MCP server: its tools give the exact rules
        for a path and check an import without an AI in between.
      </Note>
    </>
  ),
};
