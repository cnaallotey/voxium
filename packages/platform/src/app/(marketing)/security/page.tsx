import { currentUser } from "@/lib/auth";
import { Mail } from "@/components/site";
import { CtaBand, Icon, PageHero, SectionHead, type IconName } from "@/components/marketing";
import { LEGAL } from "@/lib/legal";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "Security", description: "How Voxium handles your code and access: code is read in memory for each check and never stored, approvals are per exact commit, and agents can never approve.", path: "/security", image: "security" });

const PERMISSIONS: Array<[string, string, string]> = [
  ["Metadata", "read", "List the repositories the app is installed on."],
  ["Contents", "write", "Read a commit's files for a check, and write branches and commits for the pull requests Voxium opens. Never the default branch itself."],
  ["Pull requests", "write", "Open the setup, proposal and regenerate pull requests, read reviews, and comment on violations."],
  ["Commit statuses", "write", "Publish the voxium/rules status that branch protection requires."],
  ["Workflows", "write", "Add the CI workflow to a pull request, when you choose a pinned CLI version."],
  ["Members", "read", "Confirm who is an Owner and who belongs to the organization, at the moment it matters."],
];

const STORED: Array<[string, string]> = [
  ["Your GitHub account", "Id, login, name and avatar URL, and your role and repository access as GitHub reports them."],
  ["Analysis results", "Module names, globs, rule ids, counts, and violations with their file and line. Never the contents of a file."],
  ["Rules and their history", "Setup drafts, proposals with their words, approvals with their reasons, the decision log and organization rule sets."],
  ["Audit log", "Who did what and when, for Owners to read and export."],
  ["Advisory review, if you turn it on", "Off by default, per repository. A pull request's diff goes to Anthropic for the review, and the findings go to the pull request. Voxium keeps neither, only which commit was reviewed."],
  ["Your password, if you set one", "Only a hash: PBKDF2-SHA256 with 100,000 rounds and a salt of its own. That is the most our host, Cloudflare Workers, allows, and fewer than the 600,000 OWASP advises, so use a long password that you use nowhere else. Reset links work once, within an hour, and sign you out everywhere else."],
  ["GitLab projects, if you connect one", "The project's path, its access token, encrypted, and a hash of its webhook's secret. Code is read in memory for each check and never kept."],
  ["Notifications, if you set them up", "An organization's Slack webhook, encrypted, and the address of each person who asked for the weekly email. Slack receives repository, rule and file names, never code."],
  ["A rule drafted from words, when you ask for one", "The sentence you write and the repository's rules (module names, paths and rule descriptions, never code) go to Anthropic, and the draft comes back to your form. Voxium keeps neither, only that a draft was made, for the daily limit."],
];

const INTEGRITY: Array<[IconName, string, string, boolean?]> = [
  ["branch", "Rules from the base branch", "A pull request is judged by the rules it would merge into, so editing its own rules does not help it pass.", true],
  ["lock", "Protected files", "The rules, the baseline, the check's workflows and the rules block in agent files need an approval of that exact commit."],
  ["eye", "Unreadable is an error", "Code or config that cannot be read to its end makes the check an error, never a pass. Imports are read with a real parser."],
  ["bot", "Agents cannot approve", "Approving takes a signed in browser session, so a GitHub token, such as an agent's, can propose but never approve."],
  ["shield", "Access checked at the moment", "Opening a repository, approving or changing rules asks GitHub again right then. If GitHub cannot answer, access is refused."],
  ["package", "Nothing unpinned runs", "Generated files never tell a machine to run a package that is not pinned to an exact published version."],
];

export default async function Security() {
  const signedIn = Boolean(await currentUser().catch(() => null));
  return (
    <>
      <PageHero
        label="Security"
        title={
          <>
            Read what it needs. Keep only results. <span className="soft-text">Write only through pull requests.</span>
          </>
        }
        sub="Teams have to trust a tool with their repositories. Here is what Voxium can access, what it keeps, and what stops anyone, people or agents, from getting around the rules."
      />

      <section className="mk-section">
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
        </div>
      </section>

      <section className="mk-section">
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
        <div className="mk-wrap mk-split">
          <SectionHead n="04" label="Sessions" title="Accounts and sessions." />
          <p className="mk-sub" data-reveal style={{ marginTop: 0 }}>
            You sign in with GitHub. Sessions last 8 hours in an HTTP-only cookie, and your roles and repositories are read from GitHub again at every sign in.
            Owners are the organization&apos;s admins on GitHub; nobody becomes an Owner by signing in first. Voxium runs on Cloudflare.
          </p>
        </div>
      </section>

      <section className="mk-section">
        <div className="mk-wrap mk-split">
          <SectionHead n="05" label="Disclosure" title="Reporting a vulnerability." />
          <p className="mk-sub" data-reveal style={{ marginTop: 0 }}>
            Write to <Mail value={LEGAL.securityEmail} /> with what you found and how to reproduce it. Please do not test against other people&apos;s
            repositories or accounts.
          </p>
        </div>
      </section>

      <CtaBand signedIn={signedIn} />
    </>
  );
}
