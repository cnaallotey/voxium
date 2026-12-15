import { Company, Fill, LegalPage, Mail } from "@/components/site";
import { TableWrap } from "@/components/ui";
import { LEGAL } from "@/lib/legal";

// The header shows who is signed in, so every page is rendered for its request.
import { pageMeta } from "@/lib/seo";
export const dynamic = "force-dynamic";

export const metadata = pageMeta({ title: "Privacy Policy", description: "What personal data Voxium collects, why, who it is shared with and how long it is kept.", path: "/legal/privacy", image: "default" });

const SECTIONS: Array<[string, string]> = [
  ["controller", "Who is responsible"],
  ["collect", "What we collect"],
  ["not", "What we do not collect"],
  ["why", "Why we use it"],
  ["share", "Who we share it with"],
  ["keep", "How long we keep it"],
  ["rights", "Your rights"],
  ["changes", "Changes"],
  ["contact", "Contact"],
];

const DATA: Array<[string, string, string]> = [
  ["Your account", "Email address, name, a hash of your password if you set one, and the ids of the GitHub, GitLab or Google accounts you sign in with", "From you, and from those providers when you sign in with them"],
  ["Your GitHub account", "Id, login, name and avatar URL", "From GitHub when you connect it"],
  ["Your access", "The organizations you belong to, your role in them, and the repositories you can open with your level of access", "From GitHub at every sign in, and checked again when you open a repository or approve a change"],
  ["Organizations and repositories", "Account names, repository names, default branches and the GitHub App installation", "From GitHub when the app is installed"],
  ["Analysis results", "Module names, globs, rule ids, counts, and violations with their file paths, lines and messages, and snapshots of a branch by module and rule", "Worked out by Voxium from your repositories"],
  ["What you write", "Proposals, the reasons for approvals and rejections, organization rule sets and their notes, setup drafts", "From you, in the service or in proposal files in your pull requests"],
  ["Decisions and the audit log", "Who changed, approved or merged what, and when", "Recorded as you use the service"],
  ["Notification settings", "Your email address, if you ask for the weekly email, and an organization's Slack, Microsoft Teams and Discord webhook addresses, encrypted", "From you, in your account settings and an organization's settings"],
  ["Single sign-on", "If your organization uses it: your id at its identity provider, your email address there and when you last signed in through it", "From your organization's provider, when you sign in with it"],
  ["Webhooks and API tokens", "The addresses an organization's Owners add and who added them, events waiting to be delivered, which can name the logins of people who proposed or approved a change, and a log of deliveries", "From an Owner, and recorded as events are sent"],
  ["Questions about the architecture", "That you asked one, in which organization and when. Never the question or the answer", "Recorded when you ask, to keep to the limits"],
  ["Developers counted for billing", "The GitHub, GitLab or Bitbucket id of each person who opened a pull request or merge request Voxium checked for an organization, and the last day they did, to count an organization's developers for its plan and its checkout", "From GitHub and GitLab, with each check"],
  ["Billing", "An organization's plan, the status of its subscription and when its period ends. Card details, billing addresses and invoices are kept by Chargebee, not by Voxium", "From Chargebee, when an Owner subscribes or the subscription changes"],
  ["Your visit, through Ringline", "The pages you open (never the query string), clicks repeated quickly on one element, the names of form fields that were rejected (never what you typed), requests that failed, and time on a page without input. If you are signed in, your account id and name. If you are offered a call: whether you accepted, and the call's time and length", "From your browser, while you use the site and the service"],
];

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy" sections={SECTIONS}>
      <h2 id="controller">1. Who is responsible</h2>
      <p>
        <Company />, <Fill value={LEGAL.address} />, is responsible for the personal data described here. Contact:{" "}
        <Mail value={LEGAL.privacyEmail} />.
      </p>

      <h2 id="collect">2. What we collect</h2>
      <TableWrap>
        <table>
          <thead><tr><th>What</th><th>Details</th><th>Where it comes from</th></tr></thead>
          <tbody>
            {DATA.map(([what, details, from]) => (
              <tr key={what}><td>{what}</td><td>{details}</td><td className="muted">{from}</td></tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <p>
        We set only cookies that the service needs to work, and one that remembers your theme, described in the{" "}
        <a href="/legal/cookies">Cookie Notice</a>. Our hosting provider records
        technical request data, such as IP addresses, in its logs, and deletes them after a short period, currently 7 days.
      </p>

      <h2 id="not">3. What we do not collect</h2>
      <ul>
        <li>
          The contents of your source files. A check reads the repository archive into memory and drops it when the check is done. Where a repository
          turns on the advisory review or AI fix suggestions, the pull request's changes are sent to Anthropic and are not kept by Voxium either.
        </li>
        <li>Your GitHub password. You sign in on GitHub.</li>
        <li>Your GitHub sign in token. It is used once, when you sign in, to read your organizations and repositories, and is not kept.</li>
        <li>Advertising data. There are no advertising or tracking cookies.</li>
        <li>
          Through Ringline: what you type into forms, card numbers, passwords and one-time codes, which are masked in your browser before anything is
          sent; the query strings of page addresses; what you do on other sites; and the sound of calls, which are never recorded or transcribed.
        </li>
      </ul>

      <h2 id="why">4. Why we use it</h2>
      <ul>
        <li>To provide the service: to sign you in, to show you what you may see, to check pull requests and to open the pull requests you ask for.</li>
        <li>To bill organizations that subscribe to a paid plan, and to give them what their plan includes.</li>
        <li>To keep the rules trustworthy: to decide who may approve a change, and to keep the decision log and the audit log that your organization's Owners read.</li>
        <li>To keep the service secure and working.</li>
        <li>To help people while they use the site: to see when someone seems stuck, and to offer them a voice call.</li>
      </ul>
      <p>
        Legal basis: we use your data to perform our agreement with you, to provide the service you signed up for; for our legitimate interests in
        keeping the service secure and its decision and audit logs reliable, and in helping people who are using it; and with your consent where we ask for it, such as for the weekly
        email. We process personal data in line with Ghana's Data Protection Act, 2012 (Act 843) and, where it applies to you, the law where you
        live.
      </p>

      <h2 id="share">5. Who we share it with</h2>
      <p>We do not sell personal data. We use these providers to run the service:</p>
      <ul>
        <li>GitHub, which Voxium reads from and writes pull requests, statuses and comments to, as you ask.</li>
        <li>
          Cloudflare, which hosts the service and its database, and whose Web Analytics script counts visits to the site and measures how fast
          pages load, without cookies.
        </li>
        <li>
          Chargebee, which runs the subscriptions of paid plans: when an Owner subscribes, it receives the organization's name, the Owner's email
          address and the payment and billing details they enter in its checkout, and passes payments to the payment processor it uses. It also
          receives how many developers beyond those included the organization has, as a number, never who they are.
        </li>
        <li id="ringline">
          Ringline, a service also run by <Company />, which the site loads to show our team who is on it, which page they are on and the moments
          listed under <a href="#collect">What we collect</a>, and to offer a voice call in the browser. Your browser asks for the microphone only after
          you accept a call. Calls are voice only and never recorded or transcribed. Ringline handles this data for us, as our processor.
        </li>
        <li>Resend, which sends the emails: to confirm your address, reset your password, invite you to a workspace, tell an organization's Owners before its bill changes or its AI reviews run out, and the weekly email if you ask for it.</li>
        <li>GitLab and Google, when you sign in with them: they tell Voxium your id there, name and email address.</li>
        <li>
          GitLab, or the GitLab instance an organization names, when it connects a project: Voxium reads from it and writes commit statuses and
          comments to it.
        </li>
        <li>Bitbucket, when an organization connects a repository: Voxium reads from it and writes build statuses and comments to it.</li>
        <li>
          Slack, Microsoft Teams or Discord, when an organization's Owner connects a channel: it receives notifications that name repositories, rules, files and the people who
          proposed changes, never code.
        </li>
        <li>
          Systems an organization's Owner names: webhooks they add, and programs they give an API token. These receive the names of repositories, rules,
          modules and files, and the logins of people who proposed or approved a change, never code.
        </li>
        <li>
          Your organization's identity provider, when you sign in through it: it receives the email address you typed, and tells Voxium your id there,
          name and email address. To prove a domain, Voxium asks Cloudflare's public DNS for its record.
        </li>
        <li>
          Anthropic, only for repositories where an Owner or Team Leader turned on the advisory review: it receives each pull request's diff, at most
          60,000 characters, and the repository's advisory rules, to review them with its Claude models. Under Anthropic's commercial terms it does not
          train its models on this data, and it deletes it within 30 days unless the data is flagged under its usage policy or the law requires it to
          keep it longer.
        </li>
        <li>
          Anthropic, also when someone asks Voxium to draft a rule from a sentence: it receives that sentence and the repository's rules (module
          names, paths and rule descriptions, never code), to draft the rule with its Claude models. Neither is kept by Voxium.
        </li>
        <li>
          Anthropic, for repositories where an Owner or Team Leader turned on AI fix suggestions: it receives the rules a pull request breaks and the
          changed lines of the files that break them, at most 40,000 characters, to suggest fixes. What it suggests goes to the pull request only.
        </li>
        <li>
          Anthropic, when an Owner or Team Leader asks for an AI check of a setup draft or a risk review of a change to the rules: it receives module
          names, folders, rules, counts of files and imports, the names of outside packages, and for a risk review the title and reason given for the
          change, never code. Voxium keeps the setup suggestions with the draft, and a risk review for 30 days.
        </li>
        <li>
          Anthropic, when someone asks a question about a repository's architecture: it receives the question and the rules, modules, exceptions, decisions
          and change requests that go with it, never code, the repository's name or who asked. A name someone wrote into a reason goes along with that
          reason. Voxium keeps neither the question nor the answer.
        </li>
      </ul>
      <p>
        The operators of this Voxium can see accounts (address, name, ways to sign in, organizations and roles) to run the service, for example to
        help someone who cannot sign in or to suspend an account that is misused; what they do is logged. Within an organization, what you do in
        Voxium is visible to the people who can see it there: for example, your proposals to those who can open
        the repository, and the audit log to the organization's Owners. These providers store and process data outside Ghana, mainly in the United States
        and, for Cloudflare, in its data centres around the world, under data protection terms that require them to keep it safe.
      </p>

      <h2 id="keep">6. How long we keep it</h2>
      <ul>
        <li>Snapshots of a branch: the newest 400 for each repository.</li>
        <li>Checks of pull requests: the newest 500 for each repository.</li>
        <li>Developers counted for billing: 60 days after the last pull request or merge request each one opened.</li>
        <li>The log of webhook deliveries: 14 days. What an event says: until it is delivered or given up.</li>
        <li>That you asked a question about the architecture: 62 days, removed the next time someone in the organization asks one.</li>
        <li>What Ringline records of a visit: 90 days.</li>
        <li>Account, organization, decision and audit data: while your account or organization uses the service, and <Fill value={LEGAL.retention} /> after.</li>
      </ul>

      <h2 id="rights">7. Your rights</h2>
      <p>
        Depending on where you live, you may have the right to access, correct, delete or export your personal data, and to object to or restrict its
        use. Write to <Mail value={LEGAL.privacyEmail} />. You can also complain to your data protection authority: in Ghana, the Data Protection
        Commission.
      </p>

      <h2 id="changes">8. Changes</h2>
      <p>We will post changes here and update the effective date. Material changes will be announced before they take effect.</p>

      <h2 id="contact">9. Contact</h2>
      <p>
        <Mail value={LEGAL.privacyEmail} />
      </p>
    </LegalPage>
  );
}
