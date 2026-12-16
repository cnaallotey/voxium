import type { Guide } from "./docs";
import { Note } from "./docs-bits";

/** The guide to Bitbucket Cloud: pull request checks, forks, the main branch and the advisory review. */

export const bitbucket: Guide = {
  slug: "bitbucket",
  group: "Working with Voxium",
  icon: "branch",
  title: "Bitbucket",
  summary: "Check pull requests on Bitbucket Cloud, through a repository or workspace access token.",
  sections: [
    ["connect", "Connecting a repository"],
    ["checks", "Pull request checks"],
    ["forks", "Pull requests from forks"],
    ["main", "The main branch"],
    ["advisory", "Advisory review"],
    ["approvals", "Changes to the rules"],
    ["binding", "Making the check binding"],
    ["data", "What Voxium keeps"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <h2 id="connect">Connecting a repository</h2>
      <ol>
        <li>
          Put the rules on the repository&apos;s main branch: run <code>voxium init</code> there and merge <code>voxium/architecture.json</code>.
        </li>
        <li>
          In Bitbucket, under <strong>Repository settings → Security → Access tokens</strong>, create a repository access token with these scopes:{" "}
          <strong>Repositories: Read</strong> and <strong>Admin</strong>, <strong>Pull requests: Write</strong> and{" "}
          <strong>Webhooks: Read and write</strong>. A workspace access token with the same scopes works too, for every repository of the workspace.
        </li>
        <li>
          In Voxium, create a workspace on the onboarding page (or use an organization you have). An Owner or Team Leader opens its{" "}
          <strong>Settings</strong>, and under <strong>Bitbucket repositories</strong> gives the Bitbucket workspace, the repository and the token.
        </li>
      </ol>
      <p>
        Voxium reads the repository with the token, keeps the token encrypted, and creates the repository&apos;s webhook for pushes and pull requests with
        a secret only it knows. Bitbucket signs each delivery with that secret, and Voxium ignores any delivery that is not signed with it.
      </p>
      <Note>
        Voxium uses access tokens rather than an OAuth consumer: a token belongs to the repository, not to a person, needs no app to register, and does
        not expire every two hours.
      </Note>

      <h2 id="checks">Pull request checks</h2>
      <ul>
        <li>
          Each pull request is checked when it is opened or pushed to, by the rules of its <strong>destination</strong> branch, as a pull request on
          GitHub is. It gets the <code>voxium/rules</code> build status on its newest commit, or <code>voxium/rules (branch)</code> into another branch.
          A new check replaces the status rather than adding another.
        </li>
        <li>When it does not pass, one comment explains why, and is edited by each later check rather than posted again.</li>
        <li>
          Bitbucket does not give the hash of each file, so each file is compared with its committed size, which catches what{" "}
          <code>.gitattributes</code> rewrites in an archive. A file that does not match, or cannot be read, fails the check, and says so.
        </li>
      </ul>

      <h2 id="forks">Pull requests from forks</h2>
      <p>
        A pull request from a fork is checked when Voxium&apos;s token can read the fork. A <strong>workspace</strong> access token reads the forks inside its
        workspace. A <strong>repository</strong> access token is made for its own repository only, and no token of yours reads a private fork in
        someone else&apos;s workspace. Voxium then leaves a comment that says the pull request was not checked, and why, and never a passed build.
      </p>
      <ul>
        <li>The rules, and who may approve a change to them, always come from your repository, never from the fork.</li>
        <li>
          The build status goes on the fork&apos;s commit, where Bitbucket may not let the token write. The comment then carries the result, also when the
          check passes.
        </li>
        <li>
          A pull request from a fork with more than 300 commits, or one brought up to date from the base branch more than a few times, may have too much
          history to tell where it branched off. The check then fails and says it could not complete.
        </li>
        <li>To have any of these checked, push the branch to your repository.</li>
      </ul>

      <h2 id="main">The main branch</h2>
      <p>
        After each push to the main branch, at most once a minute, Voxium analyses it. The repository&apos;s page shows its new rule breaks and known
        issues, <strong>Trend</strong> how they change over time, and <strong>Map</strong> the diagram of its modules. When new rule breaks get onto the
        main branch past a check, your organization&apos;s notifications say so. <strong>Coding agents</strong> is the{" "}
        <a href="/docs/coding-agents-report">Coding agents report</a> of its pull requests.
      </p>
      <p>
        A repository connected before this existed has a webhook for pull requests only. Voxium adds pushes to it at the next pull request check, or when an
        Owner or Team Leader clicks <strong>Check the main branch now</strong> on the repository&apos;s page. There is nothing to change in Bitbucket.
      </p>

      <h2 id="advisory">Advisory review</h2>
      <p>
        An Owner or Team Leader can turn on the <a href="/docs/advisory-review">advisory review</a> on the repository&apos;s page, with the same plan and
        limits as on GitHub. It reviews pull requests into the main branch and writes one comment. It has no build status of its own: Bitbucket&apos;s
        merge check counts passed builds, so an advisory one could stand in for a build you ask for.
      </p>

      <h2 id="approvals">Changes to the rules</h2>
      <p>
        A pull request that changes the rules, the baseline or the Voxium block of the agent files fails until someone with the{" "}
        <strong>Admin</strong> permission on the repository, given to them directly, and who did not write it, approves it in Bitbucket. Voxium counts
        an approval for the commit the pull request had at that moment, from the webhook, so a new push needs a new approval. Removing the approval
        stops it counting. Approvals by access tokens and apps never count.
      </p>
      <p>
        <a href="/docs/owners">Module owners</a> do not approve on Bitbucket. Owners are named by username, and Bitbucket accounts have only a nickname,
        which anyone can change to someone else&apos;s, so it does not prove who approved.
      </p>

      <h2 id="binding">Making the check binding</h2>
      <ul>
        <li>
          Under <strong>Repository settings → Branch restrictions</strong>, add a restriction for the main branch with{" "}
          <strong>Check for at least 1 passed build</strong>. On Bitbucket&apos;s Premium plan, turn on <strong>Prevent a merge with unresolved merge checks</strong>{" "}
          so the restriction blocks the merge.
        </li>
        <li>Allow changes to the main branch only through pull requests.</li>
      </ul>

      <h2 id="data">What Voxium keeps</h2>
      <p>
        The repository&apos;s name, the token and the webhook&apos;s secret (both encrypted), and what each check found: rule ids, file paths and
        messages, with the coding agent that opened the pull request and the sign that told it. For the main branch, each analysis keeps counts and the names
        of modules, files and rules. Code is read in memory and never kept. With the advisory review on, the changes in a pull request are sent to
        Anthropic, and Voxium keeps only which commits were reviewed. Disconnecting deletes the webhook and all of it.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>Bitbucket Cloud only, not Bitbucket Data Center.</li>
        <li>Pull requests from forks that the token cannot read are not checked: Voxium says so in a comment.</li>
        <li>Module owners do not approve changes to the rules. A repository admin does.</li>
        <li>Proposals, setup from the browser, the decision log and inline comments are for GitHub repositories only.</li>
      </ul>
    </>
  ),
};
