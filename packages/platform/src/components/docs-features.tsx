import type { Guide } from "./docs";
import { Code, Note } from "./docs-bits";

/** The guides to changing the rules on the map, to owners and scoped Team Leaders, to paying down debt with AI, and to the Coding agents report. */

export const rulesMap: Guide = {
  slug: "rules-map",
  group: "Rules",
  icon: "layers",
  title: "Changing the rules on the map",
  summary: "Drag modules between layers, forbid or allow imports, rename or split a module. It goes out as a proposal, never straight to your branch.",
  sections: [
    ["open", "Opening the map"],
    ["layers", "Moving modules between layers"],
    ["imports", "Forbidding and allowing imports"],
    ["rename", "Renaming a module"],
    ["split", "Splitting a module"],
    ["send", "Sending the proposal"],
  ],
  body: (
    <>
      <h2 id="open">Opening the map</h2>
      <p>
        On a repository&apos;s <strong>Map</strong> page, <strong>Change the rules on the map</strong> opens the rules of the default branch as their
        layers, top to bottom, with the imports of the newest check of the main branch drawn between the modules:
      </p>
      <ul>
        <li>grey where your draft allows them,</li>
        <li>red where it forbids them,</li>
        <li>dashed for a rule that forbids imports there are none of yet.</li>
      </ul>
      <p>
        Anyone who can open the repository can use it, since what it makes is a proposal. The editor on the <strong>Proposals</strong> page links to
        it too. On phones the arcs are left out and the list of layers stays.
      </p>

      <h2 id="layers">Moving modules between layers</h2>
      <p>
        Drag a module along the layers, out of them or into them, or use its arrow buttons. A module above another may import from it; a module below
        may not.
      </p>
      <p>The description of the layers rule follows the new order when it is the one Voxium wrote; one you wrote yourself is kept as it is.</p>

      <h2 id="imports">Forbidding and allowing imports</h2>
      <p>Pick two modules to see the imports between them, each way. Then you can:</p>
      <ul>
        <li>
          <strong>forbid</strong> them, which adds a <code>deny_dependency</code> rule (<code>NODEP01</code> and on) with the reason you give, blocking
          or warning;
        </li>
        <li>
          <strong>allow</strong> them, which removes the <code>deny_dependency</code> rule that forbids them, never a rule of your organization;
        </li>
        <li>or, when it is the layer order that forbids them, move the one that imports above the other.</li>
      </ul>

      <h2 id="rename">Renaming a module</h2>
      <p>
        A new name is changed everywhere the rules name the module: in the layers, in <code>deny_dependency</code>, <code>deny_external</code> and its{" "}
        <code>except</code>, <code>naming</code>, <code>placement</code> and <code>public_api</code>, and as the <code>owner</code> of contracts. A
        name made only of digits is refused, since it would be placed ahead of every other module.
      </p>

      <h2 id="split">Splitting a module</h2>
      <p>
        Give the new module a name and the paths it takes, such as <code>src/billing/invoices/**</code>. It is placed just before the module it is split
        from, with the same owners, and one layer above it. The first module whose paths match a file takes it, so the files that match the new paths
        move to the new module.
      </p>
      <Note tone="warn">
        Paths must stay inside the repository: no absolute paths, no <code>..</code> and no wildcard in the first part. The same limits apply to every
        proposal, so a crafted one is refused too.
      </Note>

      <h2 id="send">Sending the proposal</h2>
      <p>
        Every step can be undone. The changes fill in the proposal&apos;s summary; add a title and a reason, and send it. It goes out as an edited{" "}
        <code>voxium/architecture.json</code> with the hash of the rules it started from, so it is refused if the rules changed meanwhile. The server
        checks it as it checks any proposal, and an Owner or Team Leader approves it before it becomes a pull request.
      </p>
      <p>
        The browser keeps the draft for the session, so a refused proposal goes back to the map with the draft as it was. Without JavaScript, use the
        editor on the Proposals page.
      </p>
    </>
  ),
};

export const owners: Guide = {
  slug: "owners",
  group: "Working with Voxium",
  icon: "shield",
  title: "Owners and scoped approval",
  summary: "Name the owners of each module so they approve changes to their own part, and limit Team Leaders to the repositories they lead.",
  sections: [
    ["modules", "Owners of a module"],
    ["approve", "What owners can approve"],
    ["safe", "Why a pull request cannot make its author an owner"],
    ["leaders", "Team Leaders for some repositories"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <h2 id="modules">Owners of a module</h2>
      <p>A module can name its owners in <code>voxium/architecture.json</code>, at most 20:</p>
      <Code>{`"modules": {
  "billing": {
    "paths": ["src/billing/**"],
    "owners": ["alice", "@acme/payments"]
  }
}`}</Code>

      <ul>
        <li>On GitHub, a login (<code>alice</code>) or a team of the organization (<code>@acme/payments</code>).</li>
        <li>
          On GitLab, a username or a group with its full path (<code>@acme/web/payments</code>). Only a group under the project&apos;s own top-level group
          counts, and only its direct members.
        </li>
      </ul>

      <h2 id="approve">What owners can approve</h2>
      <p>
        For a pull request on GitHub or a merge request on GitLab, into the default branch, that changes only their part of the rules, an approval from
        an owner of each part it touches is enough. Their part is:
      </p>
      <ul>
        <li>
          a rule about their module alone: <code>naming</code>, <code>public_api</code>, or <code>deny_external</code> for that module without{" "}
          <code>except</code>, never an organization rule;
        </li>
        <li>their module&apos;s description;</li>
        <li>
          a breaking change to a contract whose <code>owner</code> is their module.
        </li>
      </ul>
      <p>
        Anything else, and any change to owners, paths, layers or other modules, still needs an Owner or Team Leader, or on GitLab a Maintainer of the project. So the people who know a module
        can tighten its rules without waiting on someone who leads every repository.
      </p>

      <h2 id="safe">Why a pull request cannot make its author an owner</h2>
      <p>
        Owners are read from the rules on the base branch, never from the pull request. Who approved is asked from the code host at the moment of the
        check, and an answer that is missing or unclear counts as no:
      </p>
      <ul>
        <li>
          GitHub confirms that an owner still has write access and, in an organization, is a member; for a team, that the reviewer is an active member of
          that team in the same organization.
        </li>
        <li>
          GitLab confirms the person&apos;s current username, that they are a person and not an access token or service account, and that they have at
          least the Developer role on the project; for a group, that they are a direct member. The access token must be able to see the group: a project
          access token does not see a private group, so name its people instead.
        </li>
      </ul>
      <p>The author&apos;s own approval never counts as an owner&apos;s.</p>

      <h2 id="leaders">Team Leaders for some repositories</h2>
      <p>
        On the People page, an Owner can limit a Team Leader to chosen repositories under <strong>Repositories they lead</strong>. There they are a Team
        Leader; in every other repository of the organization they are a Member, for opening pages, approving and every other action.
      </p>
      <ul>
        <li>Removing all of their repositories leaves them leading none, never all, until an Owner chooses again.</li>
        <li>Changing someone&apos;s role clears the choice.</li>
        <li>
          Every change is in the audit log as <code>leader_repos_changed</code>.
        </li>
      </ul>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>Proposals in Voxium are still approved by Owners and Team Leaders.</li>
        <li>
          Bitbucket pull requests do not use owners: Bitbucket has no usernames, only nicknames that anyone can change, so an entry cannot be matched
          to a person safely. A repository admin approves there.
        </li>
        <li>A service of the system map has no owners of its own: limit a Team Leader to its repository instead.</li>
      </ul>
    </>
  ),
};

export const paydown: Guide = {
  slug: "debt-paydown",
  group: "Working with Voxium",
  icon: "spark",
  title: "Paying down debt with AI",
  summary: "Claude fixes known issues accepted as debt. Voxium checks every fix by its own rules and opens one pull request for a person to merge.",
  sections: [
    ["start", "Starting a run"],
    ["sent", "What is sent"],
    ["checked", "How each fix is checked"],
    ["pr", "The pull request"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <h2 id="start">Starting a run</h2>
      <p>
        On a repository&apos;s <strong>Trend</strong> page, <strong>Pay down known issues with AI</strong> lists the rules with known issues: violations
        accepted as debt in the baseline, not those covered by an exception. Tick the rules to work on and choose <strong>Plan fixes and open a pull request</strong>; it takes a minute or two. It is for an Owner or Team Leader with
        write access, confirmed with GitHub at that moment, on the Team plan or above.
      </p>

      <h2 id="sent">What is sent</h2>
      <p>
        Voxium reads the default branch and sends Claude up to 10 known issues of those rules, in at most 8 files of under 30,000 characters each,
        with the modules, the layers and those rules, all marked as data. Files Voxium protects, such as the rules and the agent files, and the
        contracts your rules list are never sent or changed.
      </p>
      <p>
        Claude answers only with edits that replace text found exactly once in those files. It cannot create, delete or rename a file. A file with any
        edit that does not match is left out whole, and so is one where an edit would add characters that change how code reads.
      </p>

      <h2 id="checked">How each fix is checked</h2>
      <p>
        Voxium checks the whole branch again by its own rules, adding the files one at a time. It keeps a file only when, with the files kept before
        it, more known issues are gone and nothing new breaks:
      </p>
      <ul>
        <li>no new violation of any rule, blocking or warning;</li>
        <li>no file it can no longer read;</li>
        <li>no new import it cannot see.</li>
      </ul>

      <h2 id="pr">The pull request</h2>
      <p>
        What holds up goes into one pull request on <code>voxium/pay-down-debt</code>, on top of the commit Voxium read, with the paid issues taken
        out of <code>voxium/baseline.json</code>, which needs no approval. Its description lists what was paid, what was not and why, and says that
        the code was not built or run: your tests and your reviewers decide. Nothing is merged for you. A new run replaces the branch.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>Five runs a person and 20 an organization a day. Each run counts as one of the plan&apos;s AI reviews.</li>
        <li>GitHub repositories only.</li>
        <li>
          Voxium keeps neither the files nor Claude&apos;s answer, only the count for the daily limit and the audit log entries{" "}
          <code>ai_debt_paydown</code> and <code>ai_debt_paydown_pr</code>.
        </li>
      </ul>
    </>
  ),
};

export const agentReport: Guide = {
  slug: "coding-agents-report",
  group: "Working with Voxium",
  icon: "chart",
  title: "The Coding agents report",
  summary: "See which coding agents open pull requests that break your rules, which rules they break, and whether they are getting better.",
  sections: [
    ["open", "Opening the report"],
    ["read", "Reading it"],
    ["detect", "How the agent is told"],
    ["limits", "What it does not see"],
  ],
  body: (
    <>
      <h2 id="open">Opening the report</h2>
      <p>
        A repository&apos;s <strong>Coding agents</strong> tab shows its own pull requests. The organization&apos;s <strong>Coding agents</strong> tab
        adds up every set-up repository you can open, and nothing from one you cannot. GitLab projects and Bitbucket repositories have the same tab, and
        count in the organization&apos;s report for the members of the organization. All cover the last 12 weeks of checked pull requests and merge requests.
      </p>

      <h2 id="read">Reading it</h2>
      <ul>
        <li>
          <strong>Each agent</strong>: its pull requests, how many broke a rule, the rate, and the rules it broke most. A pull request counts once, under
          the agent that opened it. It broke a rule when any of its checks found a new rule break, even if a later push fixed it: the report is about what
          the agent wrote, not what was merged.
        </li>
        <li>
          <strong>Last 4 weeks</strong>: the rate of the newest four weeks against the four before. <em>Getting better</em> or <em>Getting worse</em> needs
          a change of five points or more, and at least three pull requests in each span; otherwise it says <em>Too few to tell</em>.
        </li>
        <li>
          <strong>Each week</strong>: pick an agent, or all coding agents together, to see their pull requests each week, those that kept to the rules and
          those that broke one.
        </li>
        <li>
          <strong>Rules broken most</strong>: by how many pull requests broke each. A rule that one agent keeps breaking is often a rule its instructions
          explain badly: see <a href="/docs/agents#agent-files">the agent rules</a>.
        </li>
      </ul>

      <h2 id="detect">How the agent is told</h2>
      <p>When a pull request is checked, Voxium looks at it in this order, strongest sign first, and the first that names an agent wins:</p>
      <ol>
        <li>
          The account that opened it, such as <code>copilot-swe-agent[bot]</code>, <code>devin-ai-integration[bot]</code> or{" "}
          <code>google-labs-jules[bot]</code>. This is for GitHub only, where agents have known accounts.
        </li>
        <li>
          Its commits: written by such an account, or carrying a trailer such as <code>Co-Authored-By: Claude &lt;noreply@anthropic.com&gt;</code>.
          When several agents appear, the one in the most commits.
        </li>
        <li>
          The branch name&apos;s prefix: <code>claude/</code>, <code>cursor/</code>, <code>codex/</code>, <code>copilot/</code>, <code>devin/</code> and others.
        </li>
        <li>A marker in the description, such as &ldquo;Generated with Claude Code&rdquo; or a link to the agent&apos;s run.</li>
      </ol>
      <p>
        Other bots, such as Dependabot and Renovate, and access tokens on GitLab and Bitbucket, count as <em>Other bots</em>, and everything else as <em>Human / unknown</em>. Voxium reads names and
        text only, never your code, and stores only the agent and which sign told it.
      </p>
      <Note>Anyone can name a branch or paste a trailer, so the report is a good guess, not proof. Use it to find patterns, not to blame people.</Note>

      <h2 id="limits">What it does not see</h2>
      <ul>
        <li>Pull requests checked before the report existed have no agent and are left out.</li>
        <li>An agent that works on someone&apos;s machine without leaving a trailer, a branch prefix or a marker counts as Human / unknown.</li>
        <li>Pull requests from forks that Voxium cannot read on Bitbucket are not checked, so they are not counted.</li>
      </ul>
    </>
  ),
};
