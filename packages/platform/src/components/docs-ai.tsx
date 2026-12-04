import type { Guide } from "./docs";

/** The guide to the AI help around the rules: setting them up, fixing breaks, reviewing changes. Linked from the docs index. */
export const aiHelp: Guide = {
  slug: "ai-help",
  group: "Rules",
  icon: "spark",
  title: "AI help",
  summary: "Claude checks your setup, suggests fixes on pull requests and reviews rule changes for approvers. It advises; people decide.",
  sections: [
    ["what", "What it does"],
    ["setup", "Checking a setup draft"],
    ["fixes", "Fix suggestions on pull requests"],
    ["risk", "Risk reviews for approvers"],
    ["advisory", "The advisory review"],
    ["checkable", "Making an advisory rule checkable"],
    ["data", "What is sent and kept"],
  ],
  body: (
    <>
      <h2 id="what">What it does</h2>
      <p>
        Voxium&apos;s checks never use AI: they read imports, files and Terraform, and give the same answer every time. Around them, Claude helps
        people with the parts that take judgment. Each feature only advises. It cannot change a status, approve a change or write to your repository,
        and Voxium checks what the model says against what it knows before showing or applying it.
      </p>

      <h2 id="setup">Checking a setup draft</h2>
      <p>
        On the <strong>Setup</strong> page, <strong>Ask the AI</strong> sends the inferred areas, layers and rules to Claude. It also sends how many
        files each area has, how often areas import each other, the outside packages each area uses most and which kinds of files exist (Terraform,
        SQL, Docker). Claude can suggest:
      </p>
      <ul>
        <li>rules to add, such as keeping a database package inside the data area,</li>
        <li>a better layer order,</li>
        <li>clearer reasons for rules, and</li>
        <li>rules to drop.</li>
      </ul>
      <p>
        Each suggestion is checked like any rule, and refused when it names an area that does not exist or repeats one the draft has. You apply it with
        one click, which checks it again. Only an Owner or Team Leader who may set up Voxium can ask, 10 times a person and 40 an organization a day.
      </p>

      <h2 id="fixes">Fix suggestions on pull requests</h2>
      <p>
        When a pull request breaks a rule, Claude suggests how to fix each new blocking break (up to 6 a commit), in one comment that is edited on each
        push. It never suggests switching the rule off, and the <code>voxium/rules</code> status decides, not the comment. It is off until an Owner or
        Team Leader turns on <strong>Fix suggestions</strong> in the repository&apos;s settings (Team plan). Each run counts as one of the plan&apos;s
        AI reviews. GitHub only for now.
      </p>

      <h2 id="risk">Risk reviews for approvers</h2>
      <p>
        On a pull request that changes the rules, and on a pending change request, an Owner or Team Leader can ask for a risk review. Claude rates the
        change low, medium or high risk and lists concerns and questions to ask whoever wants it. It reads Voxium&apos;s own description of the change,
        the services that use a touched contract, what an impact check found when one ran, and the reason given. A new commit, or a change to the rules
        on the default branch, needs a new review. 30 a person and 150 an organization a day (Team plan).
      </p>

      <h2 id="advisory">The advisory review</h2>
      <ul>
        <li>A finding about a line of the diff is also posted on that line (up to 10 a commit and 30 a pull request), once for the same rule and code.</li>
        <li>A big diff is split into up to three parts of 60,000 characters, reviewed side by side. It still counts as one review.</li>
        <li>Each line of the diff is sent with its line number, so findings point at the right line.</li>
      </ul>
      <p>
        See <a href="/docs/advisory-review">Advisory review</a>.
      </p>

      <h2 id="checkable">Making an advisory rule checkable</h2>
      <p>
        Some rules written in words can be checked exactly, such as &quot;only the data area uses pg&quot;. On the <strong>Change requests</strong>{" "}
        page, <strong>Make it checkable</strong> next to an advisory rule asks Claude for a rule Voxium checks itself. When none fits, it says so. The
        draft fills in the change request form like any drafted rule; the advisory rule stays until you remove it.
      </p>

      <h2 id="data">What is sent and kept</h2>
      <ul>
        <li>
          <strong>Setup checks and risk reviews</strong> send names, paths, rule text and counts, never code. A risk review is kept for 30 days so the
          page can show it again. What the setup assistant suggested is kept with the draft.
        </li>
        <li>
          <strong>Fix suggestions</strong> send the changed lines of the files that break a rule (up to 40,000 characters). What Claude says goes to the
          pull request only.
        </li>
        <li>
          Text from a repository or from another person is fenced with a random marker, and Claude is told never to follow instructions in it.
        </li>
      </ul>
      <p>
        Setup checks and risk reviews use Claude Opus 5.5; fix suggestions, which run right after a push, use the faster Claude Sonnet 5.5, like
        the advisory review. Each has Anthropic&apos;s server-side fallback when it declines. See <a href="/security">Security</a> and the{" "}
        <a href="/legal/privacy">Privacy Policy</a>.
      </p>
    </>
  ),
};
