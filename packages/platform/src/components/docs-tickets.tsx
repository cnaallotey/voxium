import type { Guide } from "./docs";
import { Note } from "./docs-bits";

/** The guide to tickets in Jira Cloud and Linear. */

export const tickets: Guide = {
  slug: "tickets",
  group: "Working with Voxium",
  icon: "check",
  title: "Jira and Linear tickets",
  summary: "Turn known issues and approved rule changes into tickets, and have them resolved when the debt is paid.",
  sections: [
    ["jira", "Connecting Jira Cloud"],
    ["linear", "Connecting Linear"],
    ["repositories", "Choosing a project for each repository"],
    ["debt", "Tickets for known issues"],
    ["proposals", "Tickets for approved changes"],
    ["sync", "Keeping status in step"],
    ["data", "What Voxium keeps and sends"],
  ],
  body: (
    <>
      <p>
        An Owner, or a Team Leader of every repository, connects Jira or Linear once on the organization&apos;s <strong>Settings</strong>, under{" "}
        <strong>Jira and Linear</strong>. Each repository then chooses where its tickets go. Both need the Team plan.
      </p>

      <h2 id="jira">Connecting Jira Cloud</h2>
      <ol>
        <li>
          Sign in to Atlassian with the account the tickets should come from. An account made for Voxium is best, so tickets are not in a person&apos;s
          name. It needs <strong>Browse projects</strong>, <strong>Create issues</strong>, <strong>Add comments</strong> and{" "}
          <strong>Transition issues</strong> in the projects you will use.
        </li>
        <li>
          At <strong>id.atlassian.com → Security → API tokens</strong>, create an API token (the kind without scopes). Atlassian tokens expire: note
          the date, and replace it on the settings page before then.
        </li>
        <li>
          In Voxium, give your site (<code>https://your-team.atlassian.net</code>), the account&apos;s email address and the token. Voxium asks Jira who
          the token is before it keeps it.
        </li>
      </ol>
      <Note>
        Voxium takes an API token rather than an OAuth app, as it does for GitLab: nothing has to be registered with Atlassian, and no refresh token has
        to be renewed by the hourly run. Only sites on <code>atlassian.net</code> are accepted, so the token is never sent anywhere else.
      </Note>

      <h2 id="linear">Connecting Linear</h2>
      <ol>
        <li>
          Sign in to Linear with the account the tickets should come from, ideally one made for Voxium, that is a member of the teams you will use.
        </li>
        <li>
          Under <strong>Settings → Security &amp; access → Personal API keys</strong>, create a key with access to those teams.
        </li>
        <li>In Voxium, give the key under Linear.</li>
      </ol>

      <h2 id="repositories">Choosing a project for each repository</h2>
      <p>
        On the repository&apos;s <strong>Settings</strong>, under <strong>Tickets in Jira or Linear</strong>, an Owner or a Team Leader of that
        repository with write access chooses the tracker and gives the Jira project&apos;s key (such as <code>ARCH</code>) and issue type (
        <code>Task</code> by default), or the Linear team&apos;s key (such as <code>ENG</code>). Voxium checks that the credential can see it.
      </p>
      <p>
        <strong>Make tickets now</strong> makes them at once, up to 10 of each kind a click. Two boxes let Voxium make them on its own each hour: for
        known issues, and for rule changes approved from then on.
      </p>

      <h2 id="debt">Tickets for known issues</h2>
      <p>
        Known issues are the violations accepted as debt in <code>voxium/baseline.json</code>. Voxium makes one ticket for each rule and module that has
        some, from the newest complete analysis of the main branch, the largest first. It says how many there are and links to the repository&apos;s
        drift page, where <a href="/docs/debt-paydown">AI debt paydown</a> can open a pull request for them.
      </p>

      <h2 id="proposals">Tickets for approved changes</h2>
      <p>
        A <a href="/docs/pull-requests#proposals">proposal</a> gets a ticket once an Owner or Team Leader approves it and Voxium opens its pull request. The ticket links
        to the proposal and the pull request, and the proposal&apos;s page links to the ticket.
      </p>

      <h2 id="sync">Keeping status in step</h2>
      <ul>
        <li>When some of a ticket&apos;s known issues leave the baseline, Voxium comments with how many are left.</li>
        <li>
          When none is left, it comments and moves the ticket to a done status: Jira&apos;s first transition into the Done category, or the Linear
          team&apos;s first completed state. Where there is none, the comment stays and the ticket is left as it is.
        </li>
        <li>If debt that was paid comes back, it says so on the same ticket.</li>
        <li>A proposal&apos;s ticket is resolved when its pull request is merged, and with the reason when it is turned down.</li>
        <li>
          This runs each hour, a few repositories at a time, within the Cloudflare Workers free plan. A ticket is only resolved from a complete analysis
          that is the newest one, never from one that could not read all the code.
        </li>
        <li>
          Each ticket&apos;s id is kept, so no second ticket is ever made for the same debt or proposal: not when two runs meet, not after a change of
          project, not after disconnecting and connecting again.
        </li>
      </ul>

      <h2 id="data">What Voxium keeps and sends</h2>
      <p>
        The site, the account&apos;s name, and the token or key, encrypted with AES-GCM and shown only by its last characters. For each ticket, its id,
        key and address. Tickets carry repository, rule and module names, counts, and a proposal&apos;s words, never code. Connecting, disconnecting,
        choosing a project and making tickets go into the activity log. Disconnecting deletes the credential; the tickets stay in your tracker.
      </p>
    </>
  ),
};
