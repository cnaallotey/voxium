import type { Guide } from "./docs";
import { Note } from "./docs-bits";

/** The guide to checking pull requests on Bitbucket Cloud. */

export const bitbucket: Guide = {
  slug: "bitbucket",
  group: "Working with Voxium",
  icon: "branch",
  title: "Bitbucket",
  summary: "Check pull requests on Bitbucket Cloud, through a repository or workspace access token.",
  sections: [
    ["connect", "Connecting a repository"],
    ["checks", "Pull request checks"],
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
        Voxium reads the repository with the token, keeps the token encrypted, and creates the repository&apos;s webhook for pull requests with a
        secret only it knows. Bitbucket signs each delivery with that secret, and Voxium ignores any delivery that is not signed with it.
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

      <h2 id="approvals">Changes to the rules</h2>
      <p>
        A pull request that changes the rules, the baseline or the Voxium block of the agent files fails until someone with the{" "}
        <strong>Admin</strong> permission on the repository, given to them directly, and who did not write it, approves it in Bitbucket. Voxium counts
        an approval for the commit the pull request had at that moment, from the webhook, so a new push needs a new approval. Removing the approval
        stops it counting. Approvals by access tokens and apps never count.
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
        messages, never code. Disconnecting deletes the webhook and all of it.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>Bitbucket Cloud only, not Bitbucket Data Center.</li>
        <li>Pull requests from forks are not checked yet: Voxium says so in a comment.</li>
        <li>The main branch is not analysed after each push yet, and the advisory review is for GitHub and GitLab.</li>
        <li>Proposals, setup from the browser, the decision log and inline comments are for GitHub repositories only.</li>
      </ul>
    </>
  ),
};
