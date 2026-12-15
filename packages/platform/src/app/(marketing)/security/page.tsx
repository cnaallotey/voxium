import { currentUser } from "@/lib/auth";
import { Mail } from "@/components/site";
import { CtaBand, Icon, PageHero, SectionHead, type IconName } from "@/components/marketing";
import { FeltScene } from "@/components/felt";
import { JungleCanopy, JungleDefs } from "@/components/jungle";
import { LEGAL } from "@/lib/legal";
import "./security.css";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "Security", description: "How Voxium handles your code, access and data: code is read in memory and never stored, approvals are per exact commit, agents can never approve, secrets are sealed, and who else sees what.", path: "/security", image: "security" });

const PERMISSIONS: Array<[string, string, string]> = [
  ["Metadata", "read", "List the repositories the app is installed on."],
  ["Contents", "write", "Read a commit's files for a check, and write branches and commits for the pull requests Voxium opens. Never the default branch itself."],
  ["Pull requests", "write", "Open the setup, proposal and regenerate pull requests, read reviews, and comment on violations."],
  ["Commit statuses", "write", "Publish the voxium/rules status that branch protection requires."],
  ["Workflows", "write", "Add the CI workflow to a pull request, when you choose a pinned CLI version."],
  ["Members", "read", "Confirm who is an Owner and who belongs to the organization, at the moment it matters."],
];

const STORED: Array<[string, string]> = [
  ["Your account", "Your email address and name, the GitHub, GitLab or Google accounts you sign in with, and your roles and repository access as GitHub reports them at each sign in."],
  ["Analysis results", "Module names, globs, rule ids, counts, and violations with their file and line. Never the contents of a file."],
  ["Rules and their history", "Setup drafts, proposals with their words, approvals with their reasons, the decision log and organization rule sets."],
  ["Audit log", "Who did what and when, for Owners to read and export."],
  ["Advisory review, if you turn it on", "Off by default, per repository. A pull request's diff goes to Anthropic for the review, and the findings go to the pull request. Voxium keeps neither, only which commit was reviewed."],
  ["Your password, if you set one", "Only a hash: PBKDF2-SHA256 with 100,000 rounds and a salt of its own. That is the most our host, Cloudflare Workers, allows, and fewer than the 600,000 OWASP advises, so use a long password that you use nowhere else. Reset links work once, within an hour, and sign you out everywhere else."],
  ["GitLab projects, if you connect one", "The project's path, its access token, encrypted, and a hash of its webhook's secret. Code is read in memory for each check and never kept."],
  ["Bitbucket repositories, if you connect one", "The repository's name, its access token and its webhook's secret, both encrypted: Bitbucket signs each delivery with the secret, so Voxium needs it to verify one. Code is read in memory for each check and never kept."],
  ["Notifications, if you set them up", "An organization's Slack, Microsoft Teams and Discord webhooks, encrypted, and the address of each person who asked for the weekly email. The channels receive repository, rule and file names, never code."],
  ["Webhooks, if you add one", "The endpoint's address and its signing secret, both encrypted, and what each event says until it is delivered or given up. The log of deliveries is kept for 14 days. Events name repositories, rules, modules, files, lines, proposals and the logins of people, never code."],
  ["API tokens, if you make one", "Only a hash and the first characters, the repositories it may read, when it was last used and when it expires. A token reads results; it changes nothing and returns no code."],
  ["Single sign-on, if you set it up", "Your provider's address, the client id, the client secret, encrypted, and your domains. For each person, their id at the provider, email address and last sign in. Voxium keeps no token from your provider."],
  ["The health score", "The score, the numbers behind it and, if you turn on the README badge, its address and who turned it on. The address is random and can be revoked; anyone who has it sees the score and nothing else."],
  ["Questions about the architecture, when you ask", "The question and the rules, modules, exceptions, decisions and change requests that go with it go to Anthropic, never code or the repository's name. Voxium stores neither the question nor the answer, only who asked, in which organization and when, for the limits: your browser keeps the answer, sealed, for 10 minutes."],
  ["Jira and Linear, if you connect them", "The site, the name of the account and its API token or key, encrypted, and for each ticket Voxium made its id, key and address. Tickets name repositories, rules and modules, with counts and a proposal's words, never code."],
  ["Repository tokens, if you make one", "Only a SHA-256 hash and the first characters, to tell tokens apart; the token itself is shown once. Each expires within a year and does one job: report agent sessions and, if you allow it, use the hosted MCP server."],
  ["Which coding agent opened a pull request", "Told from the author, the commit messages, the branch name and the description when the pull request is checked. Voxium keeps only the agent's name and which of those told it, never the messages or the description."],
  ["Nothing from your editor", "The VS Code extension and the JetBrains plugin read the rules and your files on your machine and check them there. They send nothing to Voxium or anyone else."],
  ["Agent sessions, if you report them", "Which Voxium tools an agent called, and when. Never what it was asked or answered, and never code."],
  ["Your system map, if you draw one", "Your services, the repositories they live in, the API contracts between them and who owns each table, topic and bucket. A repository's name is shown only to people who can open it."],
  ["Billing, on a paid plan", "The organization's plan, the status of its subscription and when its period ends. Card details, billing addresses and invoices stay with Chargebee, our billing provider."],
  ["AI fix suggestions, if you turn them on", "Off by default, per repository. The rules a pull request breaks and the changed lines of those files go to Anthropic, and the suggestions go to the pull request. Voxium keeps neither, only which commit got them."],
  ["AI checks of setup drafts and rule changes, when you ask", "Names, folders, rules and counts, never code, go to Anthropic. The suggestions for a setup draft stay with the draft; a risk review of a rule change is kept for 30 days."],
  ["Debt paid down with AI, when you ask", "On the Team plan, for an Owner or Team Leader. Up to 8 files with known issues, and the rules concerned, go to Anthropic, and the fixes that hold up go to a pull request for a person to merge. Voxium keeps neither, only that a run was made, for the daily limit and the audit log."],
  ["A rule drafted from words, when you ask for one", "The sentence you write and the repository's rules (module names, paths and rule descriptions, never code) go to Anthropic, and the draft comes back to your form. Voxium keeps neither, only that a draft was made, for the daily limit."],
];

const INTEGRITY: Array<[IconName, string, string, boolean?]> = [
  ["branch", "Rules from the base branch", "A pull request is judged by the rules it would merge into, so editing its own rules does not help it pass.", true],
  ["lock", "Protected files", "The rules, the baseline, the check's workflows and the rules block in agent files need an approval of that exact commit."],
  ["eye", "Unreadable is an error", "Code or config that cannot be read to its end makes the check an error, never a pass. Imports are read with a real parser."],
  ["bot", "Agents cannot approve", "Approving takes a signed in browser session, so a GitHub token, such as an agent's, can propose but never approve."],
  ["shield", "Access checked at the moment", "Opening a repository, approving or changing rules asks GitHub again right then. If GitHub cannot answer, access is refused."],
  ["package", "Nothing unpinned runs", "Generated files run the voxium CLI from npm only at an exact version, never latest, so a new release reaches a repository only through a pull request."],
  ["lock", "Secrets are sealed", "Channel and webhook addresses, signing secrets, GitLab and Bitbucket tokens, Jira and Linear keys and single sign-on secrets are encrypted with AES-GCM, each kind with its own key. Repository and API tokens are kept only as hashes. A copy of the database alone opens none of them."],
  ["spark", "Tokens do one job", "A repository token can report agent sessions or use the hosted MCP server, and expires within a year. It can never approve, read code or change the rules."],
  ["package", "Webhooks are signed", "Each delivery carries an HMAC-SHA256 signature and a time, so your system can tell that it came from Voxium and is not an old one sent again. Redirects are never followed."],
  ["chart", "Plans come from Chargebee", "A billing webhook only names a subscription. Voxium reads it back from Chargebee with its own key, so a forged or replayed event cannot give a plan."],
];

const PROCESSORS: Array<[string, string, string]> = [
  ["GitHub", "Always", "Voxium reads repositories through the GitHub App and writes pull requests, statuses and comments to them."],
  ["Cloudflare", "Always", "Hosts the service and its database. Its request logs, with IP addresses, are deleted after a short period, currently 7 days."],
  ["Resend", "Emails", "Sends sign up and password emails, invitations, and the weekly email to those who ask for it."],
  ["Chargebee", "Paid plans", "Runs subscriptions. It receives the organization's name, the Owner's email and the payment details entered in its own checkout."],
  ["Anthropic", "If used", "Reviews pull request diffs for the advisory review, suggests fixes, pays down debt, checks setup drafts and rule changes, drafts a rule from your words, and answers questions about your architecture. It does not train on them and deletes them within 30 days."],
  ["Slack, Microsoft Teams and Discord", "If connected", "Receive notifications that name repositories, rules and files, never code."],
  ["Your own webhook endpoints", "If added", "Receive the events you choose, which name repositories, rules, modules, files and people's logins, never code."],
  ["Your identity provider", "If connected", "Confirms who someone is when they sign in through it. It receives the address they typed."],
  ["Bitbucket", "If connected", "Serves the repositories you connect; Voxium writes build statuses and comments to them."],
  ["Atlassian (Jira) and Linear", "If connected", "Receive the tickets Voxium makes, comments and status changes, which name repositories, rules and modules, never code."],
  ["GitLab and Google", "If used", "Tell Voxium who you are when you sign in with them; GitLab also serves the projects you connect."],
];

const SESSIONS: Array<[string, string]> = [
  ["Ways to sign in", "An email address and a password, or GitHub, GitLab or Google. Those three use OAuth with PKCE and a one-time state, and an address the provider has not verified is not taken."],
  ["Sessions", "Last 8 hours, in a cookie that is HTTP-only, Secure and SameSite=Lax. Signing out, changing your password or resetting it ends every other session."],
  ["Single sign-on", "On the Organization plan, over OpenID Connect with PKCE, for addresses in domains you proved by DNS. Such a session opens your organization and nothing else. An Owner can require it; someone removed at the provider can stay signed in for up to 8 hours unless you also remove them in Voxium."],
  ["Accounts never merge by email", "Signing in with a provider whose address matches an account is refused; the owner signs in and links it in their settings."],
  ["Limits on guessing", "Sign in attempts are limited per address and per IP, and a missing account takes as long to refuse as a wrong password."],
  ["Roles come from GitHub", "Owners are the organization's admins on GitHub, read again at each sign in and asked again before anything that matters. Nobody becomes an Owner by signing in first."],
];

export default async function Security() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  return (
    <>
      <JungleDefs />
      <PageHero
        label="Security"
        scene={<FeltScene name="security" set="jungle" cast={["bit", "tag", "vox", "loop"]} className="mk-page-scene" />}
        title={
          <>
            Read what it needs. Keep only results. <span className="soft-text">Write only through pull requests.</span>
          </>
        }
        sub="Teams have to trust a tool with their repositories. Here is what Voxium can access, what it keeps, who else sees what, and what stops anyone, people or agents, from getting around the rules."
      >
        <div className="mk-actions center">
          <a className="mk-btn mk-btn-ghost" href="#disclosure">
            Report a vulnerability
          </a>
          <a className="mk-btn mk-btn-ghost" href="/legal/privacy">
            Privacy Policy
          </a>
        </div>
      </PageHero>

      <section className="mk-section">
        <JungleCanopy seed={41} fly />
        <div className="mk-wrap">
          <div className="mk-stats" data-reveal style={{ marginTop: 0 }}>
            <div>
              <p>Lines of your code stored</p>
              <strong>0</strong>
            </div>
            <div>
              <p>Hours a session lasts</p>
              <strong>8</strong>
            </div>
            <div>
              <p>Commit per approval</p>
              <strong>1</strong>
            </div>
          </div>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={42} sparse narrow dart />
        <div className="mk-wrap mk-split">
          <SectionHead
            n="01"
            label="Storage"
            title="Your code is not stored."
            sub="A check reads the repository archive into memory, works out the result and drops the code when it is done. Every file read is compared with its git hash, so the check sees exactly what is committed."
          />
          <div className="mk-table" data-reveal>
            {STORED.map(([what, text]) => (
              <div key={what}>
                <span className="k">{what}</span>
                <span className="v">{text}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={43} narrow fly />
        <div className="mk-wrap">
          <SectionHead
            n="02"
            label="Access"
            title="What the GitHub App may do."
            sub="You choose the repositories when you install it. Everything Voxium writes arrives as a pull request for you to review."
          />
          <div className="mk-table three" data-reveal>
            {PERMISSIONS.map(([name, level, why]) => (
              <div key={name}>
                <span className="k">{name}</span>
                <span>
                  <span className={`chip ${level === "read" ? "ok" : "warn"}`}>{level}</span>
                </span>
                <span className="v">{why}</span>
              </div>
            ))}
          </div>
          <p className="mk-note left">
            GitLab instead takes a project access token with the Maintainer role and the api scope, which creating the project&apos;s webhook needs. It is kept
            encrypted, and removed with the project. Jira takes an API token of an Atlassian account and Linear a personal API key, used only for
            Voxium&apos;s own tickets, and only on atlassian.net and api.linear.app.
          </p>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={44} dart />
        <div className="mk-wrap">
          <SectionHead n="03" label="Integrity" title="Checks that cannot be talked around." />
          <div className="mk-cards">
            {INTEGRITY.map(([icon, title, text, hot]) => (
              <article key={title} className={`mk-card${hot ? " hot" : ""}`} data-reveal>
                <span className="ic">
                  <Icon name={icon} size={22} />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={45} sparse narrow />
        <div className="mk-wrap">
          <SectionHead
            n="04"
            label="Providers"
            title="Who else sees what."
            sub="We do not sell data. These are the services that run parts of Voxium, and when they see anything at all."
          >
            <a className="mk-btn mk-btn-ghost" href="/legal/privacy">
              Privacy Policy <Icon name="arrow" size={16} />
            </a>
          </SectionHead>
          <div className="mk-table three mk-processors" data-reveal>
            {PROCESSORS.map(([name, when, what]) => (
              <div key={name}>
                <span className="k">{name}</span>
                <span>
                  <span className={`chip ${when === "Always" ? "" : "ok"}`}>{when}</span>
                </span>
                <span className="v">{what}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mk-section">
        <JungleCanopy seed={46} fly />
        <div className="mk-wrap mk-split">
          <SectionHead n="05" label="Sessions" title="Signing in, and staying signed in." />
          <div className="mk-table" data-reveal>
            {SESSIONS.map(([what, text]) => (
              <div key={what}>
                <span className="k">{what}</span>
                <span className="v">{text}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mk-section" id="disclosure">
        <JungleCanopy seed={47} sparse dart />
        <div className="mk-wrap mk-split">
          <SectionHead n="06" label="Disclosure" title="Reporting a vulnerability." />
          <div className="mk-disclosure" data-reveal>
            <p className="mk-sub" style={{ marginTop: 0 }}>
              Write to <Mail value={LEGAL.securityEmail} /> with what you found, how to reproduce it and what it lets someone do. We will confirm we have
              it, keep you told as we fix it, and say when it is fixed.
            </p>
            <ul>
              <li>In scope: this site, its API and MCP server, the Voxium GitHub App and the voxium CLI on npm.</li>
              <li>Test only against your own accounts, organizations and repositories, and stop once you can show the problem.</li>
              <li>No denial of service, spam, social engineering, or reading or changing other people&apos;s data.</li>
              <li>Give us a reasonable time to fix it before you publish. Good faith research reported this way is welcome.</li>
            </ul>
            <p className="mk-note left">
              Also at <a href="/.well-known/security.txt">/.well-known/security.txt</a>
            </p>
          </div>
        </div>
      </section>

      <CtaBand signedIn={signedIn} jungle />
    </>
  );
}
