import type { ReactNode } from "react";
import type { IconName } from "./marketing";
import { CLI_RELEASE } from "@/lib/cli-release";
import { aiHelp } from "./docs-ai";
import { askArchitecture } from "./docs-ask";
import { bitbucket } from "./docs-bitbucket";
import { vscodeGuide } from "./docs-editor";
import { jetbrainsGuide } from "./docs-jetbrains";
import { Code, Note } from "./docs-bits";
import { agentReport, owners, paydown, rulesMap } from "./docs-features";
import { frameworks } from "./docs-frameworks";
import { healthScore } from "./docs-health";
import { dart, ruby, swift } from "./docs-languages";
import { singleSignOn } from "./docs-sso";
import { tickets } from "./docs-tickets";
import { webhooksApi } from "./docs-webhooks";

/**
 * The guides of /docs: what Voxium does and how to use it, written from what the product does today. Each guide has
 * its sections, for the table of contents, and its text. Kept here, not in the page files, since a page file of Next
 * may only export what Next expects.
 */
export interface Guide {
  slug: string;
  group: "Start" | "Rules" | "Working with Voxium" | "Reference";
  icon: IconName;
  title: string;
  summary: string;
  sections: Array<[id: string, heading: string]>;
  body: ReactNode;
}

const gettingStarted: Guide = {
  slug: "getting-started",
  group: "Start",
  icon: "spark",
  title: "Getting started",
  summary: "Install the GitHub App, review what Voxium inferred, merge the setup pull request and require the check.",
  sections: [
    ["install", "Install the GitHub App"],
    ["review", "Review the draft"],
    ["setup-pr", "Open the setup pull request"],
    ["protect", "Require the check"],
    ["files", "What lands in your repository"],
    ["cli-only", "Using only the CLI"],
  ],
  body: (
    <>
      <h2 id="install">Install the GitHub App</h2>
      <p>
        Create an account with your email, GitHub, GitLab or Google. On the onboarding page, connect GitHub and install the Voxium app on your
        account or organization, for the repositories you choose. For GitLab, see <a href="/docs/gitlab">GitLab</a>; for Bitbucket, <a href="/docs/bitbucket">Bitbucket</a>. The repositories appear on
        the dashboard. What you can see and do follows what GitHub reports: an admin of the organization, or the holder of a personal account, is an
        Owner. Nobody becomes Owner by signing in first.
      </p>

      <h2 id="review">Review the draft</h2>
      <p>
        <strong>Set up Voxium</strong> on the dashboard reads the default branch and infers an architecture: modules from your folders, a layer order
        from the direction of the imports, and rules, each with how sure it is. It is stored as a draft (module names, globs, rule ids and counts, never
        the contents of a file), and nothing is written to the repository yet.
      </p>
      <p>The review page shows each module with the files it matches, how cleanly each layer points down, and the violations each rule finds today. You can:</p>
      <ul>
        <li>keep, reject or rename a module, and change its globs;</li>
        <li>put the layers in order, by dragging them or with the arrow buttons, or by typing their numbers;</li>
        <li>switch rules off or make them <code>warn</code>.</li>
      </ul>
      <p>
        Layers with no imports between them are ordered arbitrarily, and the page marks such a layer as a guess, so look at the order before you go on.
      </p>

      <h2 id="setup-pr">Open the setup pull request</h2>
      <p>
        <strong>Open the setup pull request</strong> reads the tip of the default branch again, applies your edits, works out the baseline (the
        violations that exist today, accepted as debt) and opens a pull request. Voxium never pushes to your default branch. Warnings, such as a module
        with no files, are shown first and need a confirmation.
      </p>

      <h2 id="protect">Require the check</h2>
      <p>Once the setup pull request is merged, every pull request gets the <code>voxium/rules</code> status. To make it binding, in your branch protection:</p>
      <ol>
        <li>
          require <code>voxium/rules</code> <strong>with the Voxium app as its source</strong>, or anyone who can push could post that status;
        </li>
        <li>require branches to be up to date before merging;</li>
        <li>
          copy <code>voxium/CODEOWNERS.suggested</code> into <code>.github/CODEOWNERS</code> and require review from code owners.
        </li>
      </ol>

      <h2 id="files">What lands in your repository</h2>
      <ul>
        <li>
          <code>voxium/architecture.json</code>: the modules, layers, rules and exceptions. The checks only ever read this file.
        </li>
        <li>
          <code>voxium/baseline.json</code>: the violations accepted as debt.
        </li>
        <li>
          <code>CLAUDE.md</code>, <code>AGENTS.md</code> and <code>.cursor/rules/voxium.mdc</code>: the rules for coding agents, in a managed block.
        </li>
        <li>
          <code>voxium/CODEOWNERS.suggested</code>: your Owners and Team Leaders, for code owner review.
        </li>
      </ul>
      <p>
        Because the rules live in the repository, the CLI and CI keep enforcing them even when the platform is not there.
      </p>

      <h2 id="cli-only">Using only the CLI</h2>
      <p>The CLI works on its own, offline, for any repository:</p>
      <Code>{`npx ${CLI_RELEASE} init     # infer the rules and write them
npx ${CLI_RELEASE} check    # exit 1 on new blocking violations
npx ${CLI_RELEASE} mcp      # the MCP server for coding agents`}</Code>
      <Note tone="warn">
        The CLI is published on npm as <a href="https://www.npmjs.com/package/voxium">voxium</a>, and the current release is <code>{CLI_RELEASE}</code>.
        Generated files only ever run an exact version, never an unpinned name such as <code>voxium@latest</code>, so a new release reaches a repository
        only through a pull request.
      </Note>
    </>
  ),
};

const rules: Guide = {
  slug: "rules",
  group: "Rules",
  icon: "shield",
  title: "Rules reference",
  summary: "Every rule type, with examples, and how to draft one from a sentence.",
  sections: [
    ["file", "The architecture file"],
    ["severity", "Block and warn"],
    ["structure", "Layers, dependencies and cycles"],
    ["packages", "Packages"],
    ["conventions", "Naming, placement and public API"],
    ["limits", "Limits and opaque imports"],
    ["infra", "Infrastructure (Terraform)"],
    ["exceptions", "Exceptions and debt"],
    ["from-words", "Rules from plain words"],
  ],
  body: (
    <>
      <h2 id="file">The architecture file</h2>
      <p>
        <code>voxium/architecture.json</code> names your modules by their paths, puts them in layers, and lists the rules. Every rule has an id, a
        severity, a description and a rationale, which coding agents are shown with it.
      </p>
      <Code label="voxium/architecture.json">{`{
  "version": 1,
  "modules": {
    "ui": { "paths": ["src/ui/**"] },
    "services": { "paths": ["src/services/**"] },
    "data": { "paths": ["src/data/**"] }
  },
  "layers": ["ui", "services", "data"],
  "rules": [
    { "id": "LAYER01", "type": "layers", "severity": "block",
      "description": "Modules import only from the layers below them.",
      "rationale": "Business logic never depends on how it is shown." }
  ],
  "exceptions": []
}`}</Code>
      <p>
        A pull request is always judged by the rules on its <strong>base</strong> branch, so it cannot pass by editing its own. Changing the rules is a
        change that an Owner or Team Leader approves.
      </p>

      <h2 id="severity">Block and warn</h2>
      <p>
        A <code>block</code> rule fails <code>voxium/rules</code> and makes <code>voxium check</code> exit 1 when it finds a new violation. A{" "}
        <code>warn</code> rule never fails anything: new warnings are listed on the pull request as not blocking.
      </p>

      <h2 id="structure">Layers, dependencies and cycles</h2>
      <ul>
        <li>
          <code>layers</code>: a module may import only from the layers below it in <code>layers</code>, top first.
        </li>
        <li>
          <code>deny_dependency</code>: one module may not import another, whatever the layers allow.
        </li>
        <li>
          <code>no_cycles</code>: no cycles between modules. A cycle is reported at the import that closes it.
        </li>
      </ul>
      <Code>{`{ "id": "DEP01", "type": "deny_dependency", "from": "ui", "to": "data", "severity": "block", "description": "...", "rationale": "..." }
{ "id": "CYC01", "type": "no_cycles", "severity": "block", "description": "...", "rationale": "..." }`}</Code>
      <p>
        Files outside every module are followed: importing one counts as importing everything it leads to, so a helper file in between does not hide an
        upward import.
      </p>

      <h2 id="packages">Packages</h2>
      <p>
        <code>deny_external</code> keeps a package to the modules that may use it. With <code>"module": "*"</code> it applies to every module except
        those in <code>except</code>. <code>node:fs</code> and <code>fs</code> are the same package.
      </p>
      <Code>{`{ "id": "EXT01", "type": "deny_external", "module": "*", "except": ["data"], "packages": ["pg"],
  "severity": "block", "description": "No database client outside data.", "rationale": "..." }`}</Code>

      <h2 id="conventions">Naming, placement and public API</h2>
      <ul>
        <li>
          <code>naming</code>: file names in one style, <code>kebab</code>, <code>camel</code>, <code>pascal</code> or <code>snake</code>. The part
          before the first dot is judged, and <code>ignoreSuffixes</code> leaves endings such as <code>_test</code> out.
        </li>
        <li>
          <code>placement</code>: files that match a glob belong in the modules named.
        </li>
        <li>
          <code>public_api</code>: other modules may import a module only through its entries.
        </li>
      </ul>
      <Code>{`{ "id": "NAME01", "type": "naming", "module": "*", "files": "src/**", "style": "kebab", "severity": "warn", "description": "...", "rationale": "..." }
{ "id": "PLACE01", "type": "placement", "files": "**/*.repo.ts", "modules": ["data"], "severity": "block", "description": "...", "rationale": "..." }
{ "id": "API01", "type": "public_api", "module": "data", "entries": ["src/data/index.ts"], "severity": "block", "description": "...", "rationale": "..." }`}</Code>

      <h2 id="limits">Limits and opaque imports</h2>
      <ul>
        <li>
          <code>max_file_lines</code>: a maximum file length.
        </li>
        <li>
          <code>no_opaque_imports</code>: reports imports whose target cannot be told from the code, such as <code>import(name)</code> or Python's{" "}
          <code>importlib.import_module(name)</code>, once per file. Setup proposes it as a warning; set it to <code>block</code> to keep such code out.
        </li>
        <li>
          <code>advisory</code>: a rule in plain words, reviewed by a model on pull requests. See <a href="/docs/advisory-review">Advisory review</a>.
        </li>
      </ul>

      <h2 id="infra">Infrastructure (Terraform)</h2>
      <p>
        A rule of the type <code>infra</code> reads the repository&apos;s Terraform files as text, without running Terraform, with up to 20 checks:
      </p>
      <ul>
        <li>
          <code>require_tags</code>: resources of the types listed (<code>aws_*</code> takes a prefix) carry each tag, or label on Google Cloud,
          optionally with one of a list of values. AWS <code>default_tags</code> count.
        </li>
        <li>
          <code>deny_public</code>: no bucket, container, database or service open to everyone, such as an S3 bucket with a public ACL or policy, an
          RDS instance that is <code>publicly_accessible</code> or a role granted to <code>allUsers</code>.
        </li>
        <li>
          <code>deny_open_ingress</code>: no security group or firewall rule open to <code>0.0.0.0/0</code>, except on the ports listed.
        </li>
        <li>
          <code>deny_resources</code>: no resource of the types listed.
        </li>
      </ul>
      <Code>{`{ "id": "INFRA01", "type": "infra", "severity": "block", "description": "...", "rationale": "...",
  "checks": [{ "kind": "require_tags", "resources": ["aws_*"], "tags": ["owner"] }, { "kind": "deny_public" }] }`}</Code>
      <p>
        Values Terraform only knows when it runs are not guessed: a tag set from a variable is a warning, and the other checks pass over it. A
        Terraform file that cannot be read fails the rule.
      </p>

      <h2 id="exceptions">Exceptions and debt</h2>
      <p>
        An exception is scoped to a rule and some files, and needs an owner, a reason and an expiry date. Once it expires, the check fails until it is
        renewed or removed. Violations that existed when Voxium was set up are in the baseline as debt: they never fail a check, and fixing them needs
        no approval.
      </p>
      <Code>{`{ "rule": "LAYER01", "file": "src/ui/legacy/**", "owner": "dana", "reason": "Moving to services in Q1", "expires": "2027-03-31" }`}</Code>
      <p>
        Anyone who can open a repository on Voxium can propose an exception from a pull request's page or the Proposals page, without editing JSON. An
        Owner or Team Leader approves it.
      </p>

      <h2 id="from-words">Rules from plain words</h2>
      <p>
        On the Proposals page, <strong>Describe a rule in words</strong> drafts a rule from a sentence, such as "only the data module may use pg" or
        "files in ui are PascalCase". Anyone who can propose can use it.
      </p>
      <ul>
        <li>
          Claude Sonnet 5.5 picks the rule type and fills in its fields from your modules. What cannot be checked from imports, such as "controllers
          stay thin", becomes an <a href="/docs/advisory-review">advisory rule</a>.
        </li>
        <li>
          Voxium checks the draft like any rule: only the types above, only their fields, only modules that exist. A draft that does not hold is
          refused with the reason. It only adds a rule: to change layers or modules, use the editor.
        </li>
        <li>
          The draft fills in a proposal, which you can edit before proposing. Nothing changes until an Owner or Team Leader approves it, and the
          pull request lists what would newly fail.
        </li>
        <li>
          Your sentence and the rules (module names, paths and rule descriptions, never code) are sent to Anthropic. Voxium keeps neither. Each
          person can draft 30 rules a day, and each organization 200.
        </li>
      </ul>
    </>
  ),
};

const advisory: Guide = {
  slug: "advisory-review",
  group: "Rules",
  icon: "eye",
  title: "Advisory review",
  summary: "Rules in plain words, reviewed by Claude on each pull request. Opt-in per repository, and never blocking.",
  sections: [
    ["what", "What it is"],
    ["write", "Writing an advisory rule"],
    ["turn-on", "Turning it on"],
    ["runs", "When it runs"],
    ["data", "What is sent and kept"],
  ],
  body: (
    <>
      <h2 id="what">What it is</h2>
      <p>
        Some rules cannot be read from imports: "services never log personal data", "UI code never talks to the network directly". An{" "}
        <code>advisory</code> rule is written only in words. When the review is on, Claude reads each pull request's diff against these rules and
        comments where a change seems to break one. It is advice: it never blocks a merge and never changes <code>voxium/rules</code>.
      </p>

      <h2 id="write">Writing an advisory rule</h2>
      <Code label="in voxium/architecture.json">{`{ "id": "ADV01", "type": "advisory", "severity": "warn",
  "description": "UI code never talks to the network directly.",
  "rationale": "Calls go through services, so they can be retried and tested." }`}</Code>
      <ul>
        <li>
          Its severity must be <code>warn</code>, and its description is 1 to 1,000 characters.
        </li>
        <li>It cannot be an organization rule.</li>
        <li>
          The CLI, the MCP server and <code>voxium/rules</code> never act on it. The agent rules list it, marked as reviewed on pull requests, so agents
          still see it.
        </li>
      </ul>
      <p>Like every rule, it is added through a change to the rules that an Owner or Team Leader approves.</p>

      <h2 id="turn-on">Turning it on</h2>
      <p>
        The review is off until an Owner or Team Leader with write access turns it on, in the repository's <strong>Settings</strong> in Voxium.
        Turning it on or off is in the audit log. The platform also needs an Anthropic API key, <code>ANTHROPIC_API_KEY</code>; without it, no review
        runs.
      </p>

      <h2 id="runs">When it runs</h2>
      <ul>
        <li>On pull requests into the default branch, with the advisory rules of the base branch (at most 20).</li>
        <li>Once for each commit, and at most 50 commits a repository a day.</li>
        <li>
          It reports as the <code>voxium/advisory</code> status, <code>success</code> or <code>error</code>, never <code>failure</code>, and as one
          comment that is edited on each new commit.
          On Bitbucket it is the comment alone, as a build status would count as a passed build.
        </li>
        <li>
          A big diff is split into up to three parts of 60,000 characters, reviewed side by side as one review. Files that do not fit are counted in
          the comment. A review that times out says so and runs again on the next push.
        </li>
        <li>
          A finding about a line is also posted on that line, at most 10 a commit and once a pull request. See <a href="/docs/ai-help">AI help</a>.
        </li>
      </ul>
      <Note>
        The diff is written by whoever opened the pull request, so Voxium treats it as untrusted: it is fenced with a random marker, the model is told
        never to follow instructions in it, and findings are kept only when they name a rule that was asked about and a file of the diff.
      </Note>

      <h2 id="data">What is sent and kept</h2>
      <p>
        When the review is on, each pull request's diff is sent to Anthropic, and Claude Sonnet 5.5 reviews it. The findings go to the pull request as a
        comment. Voxium stores neither the diff nor the findings, only which commit was reviewed, for the once-a-commit and daily limits. See{" "}
        <a href="/security">Security</a> and the <a href="/legal/privacy">Privacy Policy</a>.
      </p>
    </>
  ),
};

const contracts: Guide = {
  slug: "contracts",
  group: "Rules",
  icon: "branch",
  title: "Contracts",
  summary: "Protect the APIs and message formats other services depend on, within a repository or across many. A change that can break them needs approval; an addition passes.",
  sections: [
    ["what", "What it is"],
    ["declare", "Listing a contract"],
    ["openapi", "OpenAPI"],
    ["protobuf", "Protobuf"],
    ["jsonschema", "JSON Schema"],
    ["approve", "Approving a breaking change"],
    ["system", "Across repositories: the System page"],
    ["limits", "What counts as breaking when Voxium cannot tell"],
  ],
  body: (
    <>
      <h2 id="what">What it is</h2>
      <p>
        Services talk to each other through contracts: an OpenAPI file, a protobuf file, a JSON Schema. When one changes in a way the services using it
        are not ready for, something breaks in production, often far from the pull request that caused it. List those files as contracts, and Voxium
        reads every pull request that changes one. A change that only adds, such as a new endpoint or an optional field, passes. A change that can
        break a client, such as a removed endpoint or a renamed field, needs an Owner or Team Leader to approve that exact commit, like a change to the
        rules.
      </p>

      <h2 id="declare">Listing a contract</h2>
      <Code label="in voxium/architecture.json">{`"contracts": [
  { "path": "api/openapi.yaml", "owner": "api", "consumers": ["web app", "billing service"] },
  { "path": "proto/users/v1/users.proto" }
]`}</Code>
      <ul>
        <li>
          <code>path</code> is a file in the repository. <code>kind</code> is <code>openapi</code>, <code>protobuf</code> or <code>jsonschema</code>;
          without it, a <code>.proto</code> file is protobuf, and a JSON or YAML file is OpenAPI when it says so, else JSON Schema.
        </li>
        <li>
          <code>owner</code> is the module that serves the contract. <code>consumers</code> are up to 20 names of who uses it, shown to whoever approves a
          breaking change.
        </li>
        <li>At most 20 contracts. Adding one is a change to the rules, approved like any other.</li>
      </ul>
      <Note>
        The list comes from the base branch, so a pull request cannot remove a contract to get its own breaking change through. Removing one is a
        change to the rules, and the approver is told the contract stops being protected.
      </Note>

      <h2 id="openapi">OpenAPI</h2>
      <p>OpenAPI 2.0 and 3.x, in JSON or YAML. References inside the file are followed. A change breaks clients when it:</p>
      <ul>
        <li>removes an operation, or a 2xx response;</li>
        <li>adds a required parameter, or makes an optional one required, or changes a parameter's type;</li>
        <li>requires a request body, or stops accepting a media type;</li>
        <li>in a request: adds a required field, accepts fewer enum values, or tightens a limit such as a maximum length;</li>
        <li>in a response: removes a field, makes one optional, changes its type or format, or can return a new enum value;</li>
        <li>changes what an operation needs to be authorized.</li>
      </ul>
      <p>New operations, optional parameters, new response fields and new responses are additions.</p>

      <h2 id="protobuf">Protobuf</h2>
      <p>Fields are matched by number, as they are on the wire. A change breaks when it:</p>
      <ul>
        <li>changes the package, or removes a message, enum, service or rpc;</li>
        <li>removes, renames, retypes or relabels a field, or moves it into or out of a oneof;</li>
        <li>removes or renames an enum value;</li>
        <li>changes an rpc's request, response or streaming.</li>
      </ul>

      <h2 id="jsonschema">JSON Schema</h2>
      <p>
        A schema is judged from the side of the code that reads what it describes, such as the consumers of an event: removing a field, making one
        optional or changing its type breaks them; adding a field does not.
      </p>

      <h2 id="approve">Approving a breaking change</h2>
      <p>
        The <code>voxium/rules</code> status fails with <em>breaking contract change</em> and links to the pull request's page in Voxium. It lists what
        breaks, such as <em>Removes GET /users/{"{id}"}</em>, and who uses the contract. An Owner or Team Leader approves that exact commit with a GitHub
        review, or a Maintainer approves the merge request on GitLab. A new push needs a new approval. Locally,{" "}
        <code>voxium check --rules-from main</code> and <code>voxium check --staged</code> warn about the same changes.
      </p>

      <h2 id="system">Across repositories: the System page</h2>
      <p>
        When services live in separate repositories, an Owner or Team Leader describes them once on the organization&apos;s <strong>System</strong> page:
        each service and the repository it lives in, each contract and the service that offers it, and which services use it, over HTTP, gRPC or events.
        Saving it makes a new version of the map, after a preview of what changes. Saving changes no repository.
      </p>
      <p>
        You don&apos;t have to start from nothing: <strong>Draft a map from my repositories</strong> reads up to 20 repositories you can open and
        suggests services (one per repository, or one per folder under <code>services/</code> or <code>apps/</code>), the OpenAPI and protobuf files
        they offer, their client packages, and who uses whom, from package.json, pyproject.toml and go.mod dependencies and docker-compose links. It
        adds to the map without changing what is there, and lists what it found, marked &quot;Sure&quot; or &quot;Check this&quot;. Review it in the
        editor, then save.
      </p>
      <p>
        Once a map is saved, the System page draws it: each service is a box, with an arrow to each service whose API it uses. A red dashed arrow, with
        a count, is a call Voxium found on the main branch of a repository that the map does not allow, from the <code>SYS-CALLS</code> and{" "}
        <code>SYS-SERVICES</code> rules. Only repositories you can open are counted. A table under the picture lists the same.
      </p>
      <ul>
        <li>
          Each repository takes its part of the map through a pull request that Voxium writes and someone other than the person who asked approves:
          the contracts it offers, who uses them, and which services it is. The System page shows which repositories are behind, with a button for each.
        </li>
        <li>
          When a pull request breaks one of those contracts, its page in Voxium lists the services it can break, with a link to each one&apos;s repository,
          and the status says how many there are. The organization&apos;s Slack, Teams or Discord channel hears when the change is approved and when it merges, unless an
          Owner turns that off in the organization&apos;s settings.
        </li>
        <li>
          Coding agents see the contracts and the services that use them in the Voxium block of <code>CLAUDE.md</code> and <code>AGENTS.md</code>.
        </li>
        <li>
          A service can list its <strong>client packages</strong>: the generated client, SDK or protobuf stubs other services import to call it, such as{" "}
          <code>@acme/users-client</code>, <code>acme_users_client</code> or <code>github.com/acme/users/gen/go</code>. Each repository then gets a rule,{" "}
          <code>SYS-CALLS</code>, that fails code importing the client of a service it is not listed as using. The pull request that brings the rule in
          lists the calls there today and can keep them as known issues, so only new ones fail. Coding agents see the rule, and the MCP server&apos;s{" "}
          <code>check_import</code> warns them before they add such an import.
        </li>
        <li>
          When one repository holds several services, give each its <strong>folders</strong>, such as <code>services/billing/**</code>. The repository
          then gets a rule, <code>SYS-SERVICES</code>: code of one service may import another&apos;s only where it is listed as using that service, and
          otherwise calls its API. Code in no service&apos;s folders, such as a shared library, may be imported by any service, but Voxium follows it:
          importing a shared file that leads into another service&apos;s code counts as using that service.
        </li>
        <li>
          Calls made <strong>by URL, address or config</strong> count too. Each repository gets a rule, <code>SYS-URLS</code>: a host such as{" "}
          <code>http://billing:8080</code>, <code>billing-service:50051</code> or <code>billing.payments.svc.cluster.local</code>, an environment variable
          such as <code>BILLING_URL</code> or <code>LEDGER_GRPC_ADDR</code>, and docker-compose <code>depends_on</code> and Kubernetes links all count as
          calling that service. Only hosts that cannot be public are read, so <code>auth.example.com</code> never counts as a service called auth.
        </li>
        <li>
          Put services into <strong>domains</strong>, such as payments or catalog, and say how services of different domains may talk: for example{" "}
          <strong>only through events</strong>, with pairs of domains allowed more where you need it. A map whose uses break this cannot be saved. In
          code, a client import, a URL, an address or a manifest link between two such domains is a direct call, so a service that uses another only
          through events fails <code>SYS-CALLS</code>, <code>SYS-URLS</code> or <code>SYS-SERVICES</code> when it calls it directly. Agents hear the
          same from <code>check_service_call</code> before they write the call. In a repository that holds several services, a client import is
          forbidden only when none of them may call that service directly; URLs and imports between their folders are judged per service.
        </li>
        <li>
          List your <strong>data</strong>: tables, topics and buckets, each with the one service that owns it. Each repository then gets a rule,{" "}
          <code>SYS-DATA</code>: only the owner&apos;s code may write a table, publish to a topic or write to a bucket. Tick{" "}
          <strong>Limit who may read it</strong> to name the services that may read an item as well: then only they and the owner may select from a
          table (SQL or an ORM query), consume from a topic or read from a bucket, and a read by any other service fails.
          <ul>
            <li>
              <strong>Tables in SQL:</strong> an <code>INSERT</code>, <code>UPDATE</code>, <code>DELETE</code>, <code>MERGE</code>,{" "}
              <code>TRUNCATE</code>, <code>COPY … FROM</code> or a <code>CREATE</code>, <code>ALTER</code> or <code>DROP TABLE</code>, in{" "}
              <code>.sql</code> files and in the strings of the code.
            </li>
            <li>
              <strong>Tables through an ORM or query builder:</strong> Prisma (with the schema&apos;s <code>@@map</code>), Drizzle, TypeORM, Knex,
              Kysely and Supabase in TypeScript and JavaScript; SQLAlchemy and Django in Python; GORM in Go, with <code>TableName()</code> or GORM&apos;s
              own naming.
            </li>
            <li>
              <strong>Topics and buckets:</strong> the names in calls that publish, such as Kafka&apos;s <code>send</code>, Pub/Sub&apos;s{" "}
              <code>topic(…).publish</code>, SNS, SQS, RabbitMQ, NATS and Redis, and in calls that write to S3 or Cloud Storage. An ARN or queue URL that
              ends with the name counts.
            </li>
          </ul>
          Shared code is judged as the services that import it. SQL whose table is worked out at run time, such as <code>INSERT INTO {"${table}"}</code>,
          is a warning, since Voxium cannot tell whose table it is. Writes there today can be kept as known issues, and the draft suggests owners from
          the SQL files that create each table. Not seen yet: names held in variables or config, and reads.
        </li>
      </ul>
      <Note>
        A repository&apos;s file names only the services that use its contracts, never their repositories, since everyone who can read the file would
        learn them. Voxium shows a repository&apos;s name only to people who can open it, on the System page and on pull requests alike.
      </Note>
      <p>
        The map is only as good as what people put in it: Voxium cannot yet see by itself that a service started calling another one, so the System page
        asks for a review when nobody has saved the map in 90 days. Services must be in GitHub repositories connected to Voxium.
      </p>

      <h2 id="limits">What counts as breaking when Voxium cannot tell</h2>
      <p>Voxium never lets a change through because it could not read it. These count as breaking:</p>
      <ul>
        <li>a contract that is deleted, does not parse, or is larger than 1 MB;</li>
        <li>a reference to another file, or a change to a <code>oneOf</code>, <code>anyOf</code> or <code>allOf</code>;</li>
        <li>
          protobuf forms Voxium does not read, such as <code>extend</code> and <code>group</code>;
        </li>
        <li>on GitLab, a contract that is a symbolic link.</li>
      </ul>
    </>
  ),
};

const pullRequests: Guide = {
  slug: "pull-requests",
  group: "Working with Voxium",
  icon: "branch",
  title: "Pull requests and approvals",
  summary: "How a pull request is checked, what the comments say, and how changes to the rules are approved.",
  sections: [
    ["check", "The check"],
    ["comments", "Comments"],
    ["protected", "Changes to the rules"],
    ["why", "Why a rule exists"],
    ["approve", "Approving"],
    ["proposals", "Proposals"],
    ["fix", "Fixing imports in bulk"],
  ],
  body: (
    <>
      <h2 id="check">The check</h2>
      <p>
        Every pull request into the default branch gets the <code>voxium/rules</code> status, judged by the rules on the base branch. New violations of{" "}
        <code>block</code> rules fail it; debt in the baseline does not. Pull requests into another branch report as{" "}
        <code>voxium/rules (branch name)</code>. Code that cannot be read, such as a file that does not parse, makes the check an error, never a pass.
      </p>

      <h2 id="comments">Comments</h2>
      <p>When a check does not pass, Voxium explains it on the pull request:</p>
      <ul>
        <li>one summary comment, edited in place, that also lists new warnings as not blocking;</li>
        <li>a comment on each new violating import in the diff, up to 20 at a time, with the rule, the reason and a suggested fix;</li>
        <li>where it can, a GitHub suggested change that fixes an import in one click.</li>
      </ul>
      <p>
        A pull request that passes gets no comment, unless an exception or override runs out within 7 days. Comments never approve or block.
      </p>

      <h2 id="why">Why a rule exists</h2>
      <p>
        A pull request's page in Voxium says, for each rule it breaks, why the rule is there: its rationale, and the merged change in the decision log
        that added it, with who approved it and their reason. It also shows the commands to run the same check on your machine before pushing again.
      </p>

      <h2 id="protected">Changes to the rules</h2>
      <p>
        A pull request that changes <code>voxium/architecture.json</code>, <code>voxium/baseline.json</code>, the Voxium workflow or the Voxium block
        in <code>CLAUDE.md</code>, <code>AGENTS.md</code> or the Cursor rules fails until an Owner or Team Leader with write access approves that exact
        commit. Removing debt from the baseline needs no approval. The pull request's page in Voxium says in plain words what the change does to the
        rules.
      </p>

      <h2 id="approve">Approving</h2>
      <ul>
        <li>Usually an Owner or Team Leader approves with a GitHub review. Owners choose Team Leaders on the People page.</li>
        <li>
          A change to one module&apos;s own rules can also be approved by that module&apos;s <a href="/docs/owners">owners</a>.
        </li>
        <li>
          GitHub does not let anyone approve their own pull request. Someone alone in their organization, or with a personal account, approves on the
          pull request's page in Voxium, with a written reason.
        </li>
        <li>
          Approving in Voxium takes a signed in browser session, so a GitHub token or a Voxium API token, such as an agent's, can never approve.
        </li>
      </ul>
      <p>Every merged change to the rules is in the decision log on the repository page: what changed, who asked, who approved and why.</p>

      <h2 id="proposals">Proposals</h2>
      <p>Nobody has to edit JSON to change the rules. A proposal is one of:</p>
      <ul>
        <li>an exception to one rule;</li>
        <li>accepting the violations on the default branch as debt;</li>
        <li>
          an edited architecture, from the visual editor on the Proposals page or <a href="/docs/rules-map">on the map</a>.
        </li>
      </ul>
      <p>
        Agents propose with the <code>propose_architecture_change</code> tool, and people with <code>voxium propose</code>; both write a file to{" "}
        <code>voxium/proposals/</code>, which the check picks up from a pull request. An Owner or Team Leader turns a proposal into a pull request that
        lists what would newly fail, and approves it in Voxium.
      </p>
      <p>
        Before that, <strong>Check what it would fail</strong> on a proposal or a drafted rule reads the default branch and lists the violations the
        change would make new, by rule. Each person can run 20 such checks an hour.
      </p>

      <h2 id="fix">Fixing imports in bulk</h2>
      <p>
        On the drift page, <strong>Open the fix pull request</strong> points every import that skips a module's entry at the entry its{" "}
        <code>public_api</code> rule names, new violations and accepted debt alike, in one pull request on <code>voxium/fix-imports</code>. Only the
        quoted name changes; imports covered by an exception, and code other than TypeScript, JavaScript and Vue, are left alone. Your tests decide whether each entry exports what is used.
      </p>
    </>
  ),
};

const agents: Guide = {
  slug: "agents",
  group: "Working with Voxium",
  icon: "bot",
  title: "Coding agents and MCP",
  summary: "Give Claude Code, Cursor, Copilot and Codex the rules, connect the MCP server, and see which agents checked.",
  sections: [
    ["agent-files", "The agent rules"],
    ["mcp", "The MCP server"],
    ["tools", "Tools"],
    ["report", "Agent sessions"],
    ["hosted", "The hosted MCP server"],
  ],
  body: (
    <>
      <h2 id="agent-files">The agent rules</h2>
      <p>
        Voxium writes the rules, with their rationale, into a managed block in <code>CLAUDE.md</code>, <code>AGENTS.md</code> and{" "}
        <code>.cursor/rules/voxium.mdc</code>, between <code>&lt;!-- voxium:start --&gt;</code> and <code>&lt;!-- voxium:end --&gt;</code>. Text
        outside the block is yours. Editing the block is a change to the rules, so it needs approval. After a change to the rules,{" "}
        <strong>Regenerate files</strong> in the repository's settings opens a pull request with the blocks brought up to date.
      </p>

      <h2 id="mcp">The MCP server</h2>
      <p>
        <code>voxium mcp</code> runs the server over stdio, from your repository, offline. With a pinned CLI version, <code>init</code> and{" "}
        <code>generate</code> write this into <code>.mcp.json</code>:
      </p>
      <Code label=".mcp.json">{`{
  "mcpServers": {
    "voxium": { "command": "npx", "args": ["--yes", "${CLI_RELEASE}", "mcp"] }
  }
}`}</Code>

      <h2 id="tools">Tools</h2>
      <dl className="doc-dl">
        <dt>
          <code>get_architecture</code>
        </dt>
        <dd>The modules, layers, rules with their rationale, and exceptions.</dd>
        <dt>
          <code>get_rules_for_path</code>
        </dt>
        <dd>For a file about to be edited: its module, what it may import, its naming style, where a file like it belongs, and the entries it may use.</dd>
        <dt>
          <code>check_import</code>
        </dt>
        <dd>Whether one import is allowed and, if not, which rule it breaks and what to import instead. For Python, a dotted name such as <code>app.data.repo</code>.</dd>
        <dt>
          <code>check_change</code>
        </dt>
        <dd>The planned contents of the files an agent means to write, checked whole before it writes them, with the cycles the change would add.</dd>
        <dt>
          <code>get_system_context</code>
        </dt>
        <dd>
          From the organization&apos;s system map: which service a file is in, which services it may call and which client package to import for each, which
          it must not call, the contracts it offers with the services that use them, and the data its services own. Given a table, topic or bucket, it
          says which service owns it and whether the file&apos;s code may write it and read it.
        </dd>
        <dt>
          <code>check_service_call</code>
        </dt>
        <dd>
          Whether a call to another service, named by service, client package, URL, address or environment variable, is allowed; if not, why, and which
          services it may call instead.
        </dd>
        <dt>
          <code>get_change_coupling</code>
        </dt>
        <dd>
          From the git history, the files that usually change together with a file the agent changed, and whether imports connect them, so a change
          is not left half done. Only in <code>voxium mcp</code>, which can read the history.
        </dd>
        <dt>
          <code>propose_architecture_change</code>
        </dt>
        <dd>A proposal to change the rules, add an exception or accept debt, for a Team Leader. Agents can propose; they can never approve.</dd>
      </dl>

      <h2 id="report">Agent sessions</h2>
      <p>
        The MCP server notes each tool call in <code>.git/voxium/agent-sessions.jsonl</code>: a random session id, the tool and the time, never what it
        was asked or answered. <code>VOXIUM_NO_AGENT_LOG=1</code> turns that off. <code>voxium report</code> sends the log to Voxium with a repository
        token, created in the repository's settings:
      </p>
      <Code>{`export VOXIUM_TOKEN=vxr_…        # never on the command line, so it stays out of your history
voxium report --url https://your-voxium`}</Code>
      <p>
        The drift page then shows how many agent sessions of the last 30 days checked the rules, and a pull request's page how many sessions on its
        branch did. Which agents open pull requests that break the rules is in <a href="/docs/coding-agents-report">the Coding agents report</a>. A token can only report sessions: it can never approve, read code or change the rules.
      </p>

      <h2 id="hosted">The hosted MCP server</h2>
      <p>
        Agents that run in the cloud, without the CLI, can use the same tools on your Voxium at <code>/api/mcp</code>, over MCP's HTTP transport. Create
        a repository token with <strong>Also for the hosted MCP server</strong> ticked, and give it to the agent as a secret:
      </p>
      <Code label="MCP client configuration">{`{
  "mcpServers": {
    "voxium": {
      "type": "http",
      "url": "https://your-voxium/api/mcp",
      "headers": { "Authorization": "Bearer \${VOXIUM_TOKEN}" }
    }
  }
}`}</Code>
      <ul>
        <li>
          It offers <code>get_architecture</code>, <code>get_rules_for_path</code>, <code>check_import</code>, <code>check_change</code>,{" "}
          <code>get_system_context</code> and <code>check_service_call</code>, against the default branch of the token's repository. Proposing is left to a pull request.
        </li>
        <li>It answers with rules, module names and violations, never with code, and it cannot write anything.</li>
        <li>
          Checks read the default branch, which is kept in memory for a few minutes. A token can make 30 such reads an hour, and a repository 60.
        </li>
      </ul>
    </>
  ),
};

const python: Guide = {
  slug: "python",
  group: "Reference",
  icon: "terminal",
  title: "Python",
  summary: "How Voxium reads Python imports and resolves them to your packages, and what it cannot see.",
  sections: [
    ["reading", "How imports are read"],
    ["resolving", "How names resolve"],
    ["modules", "Modules"],
    ["opaque", "Dynamic imports"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <p className="lead">
        Python files (<code>.py</code>) are checked by the same rules as TypeScript, JavaScript and Vue, in the same repository if you have both.
      </p>

      <h2 id="reading">How imports are read</h2>
      <p>
        Voxium reads Python with a tokenizer that knows its strings (prefixes, triple quotes and the fields of f-strings), comments, brackets and joined
        lines, so text in a string or a comment is never taken for an import. Every form counts, wherever a statement can start:
      </p>
      <Code>{`import app.services.billing as billing
from ..data.repo import Repo, Other as O
from . import models
if TYPE_CHECKING: import typing_extensions`}</Code>
      <p>
        A file it cannot read to its end, such as a string that never closes or an import that is cut short, makes the check an error, never a pass.
        So does a file that declares an unusual encoding, which could spell an import in other bytes.
      </p>

      <h2 id="resolving">How names resolve</h2>
      <ul>
        <li>
          Absolute names are looked for from the repository root, from <code>src/</code>, and from each folder that holds a top level package (a folder
          with an <code>__init__.py</code> whose parent has none), so a project in a sub folder such as <code>backend/app/</code> works.
        </li>
        <li>Relative names resolve from the file's package.</li>
        <li>
          <code>from app.data import repo</code> imports <code>app/data/__init__.py</code> and, where it is a module, <code>app/data/repo.py</code>.
        </li>
        <li>Namespace packages without an <code>__init__.py</code> are found too.</li>
        <li>
          A name found nowhere in the tree is a package from outside, by its first part, so <code>deny_external</code> rules apply to it.
        </li>
      </ul>

      <h2 id="modules">Modules</h2>
      <p>
        At setup, a Python project that keeps its code in one package, at the root or under <code>src/</code>, gets that package's sub folders as
        modules:
      </p>
      <Code>{`{ "modules": {
    "api":      { "paths": ["app/api/**"] },
    "services": { "paths": ["app/services/**"] },
    "data":     { "paths": ["app/data/**"] } },
  "layers": ["api", "services", "data"] }`}</Code>

      <h2 id="opaque">Dynamic imports</h2>
      <p>
        These load a module by a name worked out when the code runs, so they are opaque imports, reported by <code>no_opaque_imports</code>: calls of{" "}
        <code>__import__</code>, <code>importlib.import_module</code> and the other loaders of <code>importlib</code> and <code>runpy</code>, code run
        from a string with <code>exec</code>, <code>eval</code> or <code>compile</code>, and changes to <code>sys.path</code>. That holds inside an
        f-string's fields too.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>
          Opaque imports are found, not followed. A loader reached by a name built from strings, as in{" "}
          <code>getattr(importlib, "import_" + "module")</code>, is not seen.
        </li>
        <li>
          Packaging and path config (<code>pyproject.toml</code>, <code>setup.cfg</code>, <code>PYTHONPATH</code>, <code>.pth</code> files) is not read:
          names resolve by the folders above.
        </li>
        <li>
          Stub files (<code>.pyi</code>), notebooks and Cython are not read.
        </li>
        <li>Module inference finds packages at the root or under <code>src/</code>. For a project in a sub folder, set the module paths at review.</li>
      </ul>
    </>
  ),
};

const cli: Guide = {
  slug: "cli",
  group: "Reference",
  icon: "terminal",
  title: "CLI",
  summary: "Every command and option of the voxium CLI, and its exit codes.",
  sections: [
    ["commands", "Commands"],
    ["check", "voxium check"],
    ["init", "voxium init and generate"],
    ["exit", "Exit codes"],
  ],
  body: (
    <>
      <h2 id="commands">Commands</h2>
      <dl className="doc-dl">
        <dt>
          <code>voxium init</code>
        </dt>
        <dd>Infer an architecture, or start from a template, and write it with a baseline, the agent rules and the suggested CODEOWNERS.</dd>
        <dt>
          <code>voxium infer</code>
        </dt>
        <dd>Print the inferred architecture, with how sure it is of each module, layer and rule, without writing anything.</dd>
        <dt>
          <code>voxium check</code>
        </dt>
        <dd>Check the code against the rules.</dd>
        <dt>
          <code>voxium generate</code>
        </dt>
        <dd>Regenerate the agent rules and the other generated files from the architecture file.</dd>
        <dt>
          <code>voxium mcp</code>
        </dt>
        <dd>Run the MCP server over stdio.</dd>
        <dt>
          <code>voxium review</code>
        </dt>
        <dd>
          The <a href="/docs/advisory-review">advisory review</a> of your changes since <code>--base</code> (by default where you branched off the
          main branch), with your own Anthropic key in <code>ANTHROPIC_API_KEY</code>. Your diff goes to Anthropic. It never fails unless you add{" "}
          <code>--fail-on-findings</code>; <code>--format github</code> writes annotations for GitHub Actions.
        </dd>
        <dt>
          <code>voxium coupling</code>
        </dt>
        <dd>
          What changes together in the git history: modules that change together without importing each other (hidden coupling, such as a shared
          table or copied code), and with <code>--file &lt;path&gt;</code> the files that usually change with one file. <code>--since</code> and{" "}
          <code>--max-commits</code> choose the history, 500 commits by default.
        </dd>
        <dt>
          <code>voxium propose</code>
        </dt>
        <dd>
          Save a proposal in <code>voxium/proposals/</code>: <code>--title</code>, <code>--summary</code> and <code>--rationale</code>, and optionally{" "}
          <code>--architecture &lt;file&gt;</code> and <code>--accept-debt</code>.
        </dd>
        <dt>
          <code>voxium report</code>
        </dt>
        <dd>
          Send the agent sessions the MCP server noted, with the token in <code>VOXIUM_TOKEN</code> and the address from <code>--url</code> or{" "}
          <code>VOXIUM_URL</code>.
        </dd>
      </dl>
      <p>
        Every command takes <code>--root &lt;dir&gt;</code> for the project, which is the current folder by default.
      </p>

      <h2 id="check">voxium check</h2>
      <Code>{`voxium check                         # the working tree, by its own rules
voxium check --rules-from origin/main # by the rules and baseline of a ref, as CI should
voxium check --staged                # what git has staged, by the rules of HEAD
voxium check --changed origin/main   # only files changed since the ref, and their importers
voxium check --format github         # text (default), json, github annotations or sarif
voxium check --sarif voxium.sarif    # also write SARIF 2.1.0 for code scanning
voxium check --update-baseline       # accept today's violations as debt`}</Code>
      <p>
        <code>--rules-from</code>, <code>--staged</code>, <code>--changed</code> and <code>--update-baseline</code> cannot be combined.{" "}
        <code>--changed</code> is for quick feedback while working, not for CI.
      </p>

      <h2 id="init">voxium init and generate</h2>
      <ul>
        <li>
          <code>--template &lt;name&gt;</code> starts from a template: <code>layered</code>, <code>hexagonal</code>, <code>feature_sliced</code>,{" "}
          <code>modular_monolith</code>, <code>next</code>, <code>nuxt</code> or <code>react</code> (Vite, Create React App and React Native: app, pages, features, components, hooks, services and a lib kept free of React).
        </li>
        <li>
          <code>--cli-package {CLI_RELEASE}</code> also writes the CI workflow, a GitLab job, a pre-commit hook and <code>.mcp.json</code>, running that
          exact version.
        </li>
        <li>
          <code>--with-tests</code> also writes <code>voxium/dependency-cruiser.json</code>.
        </li>
        <li>
          <code>--code-scanning</code> makes the workflow also upload the check to GitHub code scanning as SARIF, so violations show as code
          scanning alerts on the lines of a pull request. On a private repository this needs GitHub Advanced Security. <code>generate</code> keeps the step.
        </li>
        <li>
          <code>--force</code> lets <code>init</code> overwrite an existing architecture file.
        </li>
      </ul>

      <h2 id="exit">Exit codes</h2>
      <dl className="doc-dl">
        <dt>
          <code>0</code>
        </dt>
        <dd>No new blocking violations.</dd>
        <dt>
          <code>1</code>
        </dt>
        <dd>New blocking violations.</dd>
        <dt>
          <code>2</code>
        </dt>
        <dd>Some code, or a config file above it, could not be read and is not ignored. Never a pass.</dd>
      </dl>
    </>
  ),
};

const ci: Guide = {
  slug: "ci",
  group: "Reference",
  icon: "check",
  title: "CI and pre-commit",
  summary: "Run the check in GitHub Actions, GitLab CI and a pre-commit hook, without the platform.",
  sections: [
    ["github", "GitHub Actions"],
    ["gitlab", "GitLab CI"],
    ["hook", "Pre-commit hook"],
    ["depcruise", "dependency-cruiser"],
  ],
  body: (
    <>
      <p className="lead">
        With a pinned CLI version, <code>voxium init</code> and <code>voxium generate</code> write these files. They take the rules from the default
        branch, so a change cannot pass by editing its own.
      </p>

      <h2 id="github">GitHub Actions</h2>
      <Code label=".github/workflows/voxium.yml (the check step)">{`- name: Check architecture
  working-directory: \${{ runner.temp }}
  env:
    RULES_FROM: refs/remotes/origin/\${{ github.event.repository.default_branch }}
  run: npx --yes ${CLI_RELEASE} check --root "$GITHUB_WORKSPACE/repo" --rules-from "$RULES_FROM" --format github`}</Code>
      <p>
        It runs from an empty folder, so <code>npx</code> cannot pick up a <code>voxium</code> the pull request ships itself. A pull request can still
        edit workflow files: with the platform, changing this one needs approval; without it, protect it with code owner review.
      </p>

      <h2 id="gitlab">GitLab CI</h2>
      <p>
        <code>voxium/gitlab-ci.yml</code> is a job for merge requests. Include it from your <code>.gitlab-ci.yml</code>; Voxium never edits that file
        itself:
      </p>
      <Code label=".gitlab-ci.yml">{`include:
  - local: voxium/gitlab-ci.yml`}</Code>
      <Note tone="warn">
        GitLab runs the CI config of the merge request's own branch, so require pipelines to succeed and have a Team Leader own both files. The job has
        not been run on GitLab yet.
      </Note>

      <h2 id="hook">Pre-commit hook</h2>
      <p>
        <code>voxium/hooks/pre-commit</code> runs <code>voxium check --staged</code>. Nothing installs it. Copy it rather than pointing{" "}
        <code>core.hooksPath</code> at it, so a pull request that edits it runs nothing on your machine:
      </p>
      <Code>{`cp voxium/hooks/pre-commit .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit`}</Code>
      <p>
        To see violations even earlier, as you type, use the <a href="/docs/vscode">VS Code extension</a>.
      </p>

      <h2 id="depcruise">dependency-cruiser</h2>
      <p>
        <code>--with-tests</code> writes <code>voxium/dependency-cruiser.json</code>, with rules for <code>layers</code>,{" "}
        <code>deny_dependency</code>, <code>deny_external</code> and <code>no_cycles</code>, for <code>depcruise --config voxium/dependency-cruiser.json</code>
        . It does not know the baseline or exceptions, so <code>voxium check</code> stays the one that decides.
      </p>
    </>
  ),
};

const organizations: Guide = {
  slug: "organizations",
  group: "Working with Voxium",
  icon: "layers",
  title: "Teams and organizations",
  summary: "Roles, Team Leaders, one rule set for every repository, overrides, drift and the audit log.",
  sections: [
    ["roles", "Roles"],
    ["org-rules", "Organization rules"],
    ["overrides", "Overrides"],
    ["drift", "Drift and the diagram"],
    ["notify", "Notifications"],
    ["audit", "The audit log"],
  ],
  body: (
    <>
      <h2 id="roles">Roles</h2>
      <p>GitHub decides, and Voxium never grants more than GitHub would.</p>
      <ul>
        <li>
          <strong>Owner</strong>: an admin of the GitHub organization, or the holder of a personal account.
        </li>
        <li>
          <strong>Team Leader</strong>: chosen by an Owner on the People page, for every repository or only <a href="/docs/owners#leaders">some</a>.
          Approves changes to the rules.
        </li>
        <li>
          <strong>Member</strong>: anyone else with access to a repository. Can see checks and propose changes.
        </li>
      </ul>
      <p>
        Roles and repositories are refreshed from GitHub at every sign in, and sessions last 8 hours. Anything that matters, such as approving, asks
        GitHub again at that moment.
      </p>

      <h2 id="org-rules">Organization rules</h2>
      <p>
        One rule set for every repository, kept on the Organization rules page, saved as a new version each time with a reason. Only rules that mean
        the same in every repository can be in it: <code>deny_external</code> and <code>naming</code> for every module, <code>max_file_lines</code>,{" "}
        <code>no_cycles</code>, <code>no_opaque_imports</code> and <code>placement</code>. Ids start with <code>ORG-</code>.
      </p>
      <p>
        Saving a version changes no repository. <strong>Open update pull request</strong> makes a proposal for each repository, approved like any other
        change, so the CLI and CI enforce what was merged.
      </p>

      <h2 id="overrides">Overrides</h2>
      <p>A repository can turn an organization rule off, or down to a warning, until a date:</p>
      <Code>{`"overrides": [
  { "rule": "ORG-NO-LODASH", "action": "warn", "owner": "dana", "reason": "Removing it this quarter", "expires": "2027-01-31" }
]`}</Code>
      <p>After that day the rule is enforced again, and the expired override fails checks until it is renewed or removed.</p>

      <h2 id="drift">Drift and the diagram</h2>
      <p>
        After every merge into the default branch, Voxium keeps a snapshot of the architecture: files per module, the imports between modules, and the
        violations of each rule. <strong>Drift history</strong> shows the trend of debt and new violations; the <strong>Diagram</strong> shows the
        modules by layer, with forbidden imports in red, and lists the imports behind each arrow. The <strong>Overview</strong> shows every repository
        of the organization side by side.
      </p>

      <h2 id="notify">Notifications</h2>
      <ul>
        <li>
          <strong>Slack, Microsoft Teams and Discord:</strong> on the Team plan, an Owner adds an incoming webhook in the organization's settings. Voxium posts new proposals, new violations that reach
          the default branch, and each exception or override that runs out within 7 days, once, in the morning (UTC). The webhook is kept encrypted. Your own systems can listen too: see{" "}
          <a href="/docs/webhooks-api">Webhooks and the API</a>.
        </li>
        <li>
          <strong>Email:</strong> anyone can ask for a weekly digest in their account settings: for each repository they can open, its new violations
          and debt, the proposals waiting and what runs out soon. It needs the operator to set up Cloudflare Email Routing, which only sends to
          verified addresses.
        </li>
        <li>
          <strong>Jira and Linear:</strong> on the Team plan, known issues and approved rule changes become tickets, resolved when the debt is paid. See{" "}
          <a href="/docs/tickets">Jira and Linear tickets</a>.
        </li>
      </ul>

      <h2 id="audit">The audit log</h2>
      <p>
        Owners see who did what, newest first, filtered by action, and can export it as CSV or JSON. Sign ins, role changes, setup, proposals,
        approvals, tokens and turning the advisory review on or off are logged.
      </p>
    </>
  ),
};

const go: Guide = {
  slug: "go",
  group: "Reference",
  icon: "terminal",
  title: "Go",
  summary: "How Voxium reads Go imports and resolves them through go.mod and go.work, and what it cannot see.",
  sections: [
    ["reading", "How imports are read"],
    ["resolving", "How import paths resolve"],
    ["modules", "Modules"],
    ["opaque", "Opaque imports"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <p className="lead">
        Go files (<code>.go</code>) are checked by the same rules as the rest of the code, in the same repository if you have both.
      </p>

      <h2 id="reading">How imports are read</h2>
      <p>
        Voxium reads Go with a tokenizer that knows its comments, interpreted and raw strings and runes, so text in a string or a comment is never
        taken for an import. Single imports and import blocks count, with names, <code>.</code> and <code>_</code>. A file it cannot read to its end
        makes the check an error, never a pass.
      </p>

      <h2 id="resolving">How import paths resolve</h2>
      <ul>
        <li>
          Through the <code>go.mod</code> above the file: a path under its module path is the package folder of the tree, and importing a package
          imports each of its files except the tests.
        </li>
        <li>
          A <code>replace</code> directive to a local folder, a <code>go.work</code> that uses several modules of the repository, and a{" "}
          <code>vendor/</code> folder all resolve into the tree.
        </li>
        <li>
          Anything else is a package from outside. A <code>deny_external</code> rule that names a module, such as{" "}
          <code>github.com/aws/aws-sdk-go</code>, also covers its packages.
        </li>
        <li>
          A Go file with no <code>go.mod</code> above it, or whose <code>go.mod</code> or <code>go.work</code> cannot be read, is an error of the check.
        </li>
      </ul>

      <h2 id="modules">Modules</h2>
      <p>
        At setup, a project that keeps its packages under <code>internal/</code> or <code>pkg/</code> gets those packages as modules.
      </p>

      <h2 id="opaque">Opaque imports</h2>
      <p>
        Importing <code>plugin</code> loads code by a name worked out when the program runs, and a <code>//go:linkname</code> directive reaches the
        unexported names of another package. Both are reported by <code>no_opaque_imports</code>.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>Build tags and file name suffixes such as <code>_linux.go</code> are not applied: every file of a package counts.</li>
        <li>A <code>replace</code> to another module path, and the module cache, are not read: such imports are packages from outside.</li>
        <li>cgo is not followed, and <code>import "C"</code> is a package.</li>
        <li>One-click fixes and the fix pull request do not rewrite Go imports.</li>
      </ul>
    </>
  ),
};

const gitlab: Guide = {
  slug: "gitlab",
  group: "Working with Voxium",
  icon: "branch",
  title: "GitLab",
  summary: "Check merge requests on GitLab.com or your own GitLab, through a project access token.",
  sections: [
    ["connect", "Connecting a project"],
    ["checks", "Merge request checks"],
    ["approvals", "Changes to the rules"],
    ["binding", "Making the check binding"],
    ["data", "What Voxium keeps"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <h2 id="connect">Connecting a project</h2>
      <ol>
        <li>
          Put the rules on the project's default branch: run <code>voxium init</code> there and merge <code>voxium/architecture.json</code>.
        </li>
        <li>
          In GitLab, under <strong>Settings → Access tokens</strong>, create a project access token with the <strong>Maintainer</strong> role and the{" "}
          <strong>api</strong> scope.
        </li>
        <li>
          In Voxium, create a workspace on the onboarding page (or use an organization you have). An Owner or Team Leader opens its{" "}
          <strong>Settings</strong>, and under <strong>GitLab projects</strong> gives the GitLab address (<code>https://gitlab.com</code>, or your
          own), the project's path and the token. Invite your team on the workspace's <strong>People</strong> page.
        </li>
      </ol>
      <p>Voxium reads the project with the token, keeps the token encrypted, and creates the project's webhook with a secret only it knows.</p>

      <h2 id="checks">Merge request checks</h2>
      <ul>
        <li>
          Each merge request is checked when it is opened, reopened or pushed to, by the rules of its <strong>target</strong> branch, as a pull
          request on GitHub is. It gets the <code>voxium/rules</code> commit status, or <code>voxium/rules (branch)</code> into another branch.
        </li>
        <li>When it does not pass, one note explains why, and is kept up to date.</li>
        <li>
          Each file is compared with the commit's own blob, so <code>.gitattributes</code> cannot show the check other code. Code that cannot be read
          fails the check, and says so.
        </li>
        <li>
          After each push to the default branch, Voxium analyses it. The project's page in Voxium shows its debt and new violations with the recent
          checks, <strong>Trend</strong> how they change over time, and <strong>Map</strong> the diagram of its modules.
        </li>
        <li>The <a href="/docs/advisory-review">advisory review</a> can be turned on per project, as on GitHub.</li>
        <li>
          <strong>Coding agents</strong> is the <a href="/docs/coding-agents-report">Coding agents report</a> of the project's merge requests.
        </li>
      </ul>

      <h2 id="approvals">Changes to the rules</h2>
      <p>
        A merge request that changes the rules, the baseline or the Voxium block of the agent files fails until a <strong>Maintainer</strong> of the
        project who did not write it approves it in GitLab. Voxium counts an approval for the commit the merge request had at that moment, from the
        webhook, so a new push needs a new approval whatever the project's approval settings are. Revoking the approval stops it counting.
      </p>
      <p>
        Into the default branch, the <a href="/docs/owners">owners of a module</a> can approve a change to their own part of the rules, named as GitLab
        usernames or groups. They need at least the <strong>Developer</strong> role on the project. Approvals by the author, by access tokens and by
        service accounts never count.
      </p>

      <h2 id="binding">Making the check binding</h2>
      <ul>
        <li>
          Turn on <strong>Pipelines must succeed</strong> under <strong>Settings → Merge requests</strong>: commit statuses count as part of the
          pipeline.
        </li>
        <li>Protect the default branch, so that it only changes through merge requests.</li>
      </ul>

      <h2 id="data">What Voxium keeps</h2>
      <p>
        The project's path, the token (encrypted), a hash of the webhook's secret, and what each check found: rule ids, file paths and messages, never
        code, with the coding agent that opened the merge request and the sign that told it. Disconnecting deletes the webhook and all of it.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>A GitLab project belongs to a workspace or a GitHub organization in Voxium, whose roles decide who can change it.</li>
        <li>Proposals, setup from the browser, the decision log and inline comments are for GitHub repositories only.</li>
        <li>The GitLab address must be https on a public host name: Voxium never calls a private network.</li>
      </ul>
    </>
  ),
};

const jvm: Guide = {
  slug: "java-kotlin",
  group: "Reference",
  icon: "terminal",
  title: "Java and Kotlin",
  summary: "How Voxium reads Java and Kotlin imports and resolves them through the packages your files declare, and what it cannot see.",
  sections: [
    ["reading", "How imports are read"],
    ["resolving", "How names resolve"],
    ["modules", "Modules"],
    ["opaque", "Reflection"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <p className="lead">
        Java (<code>.java</code>) and Kotlin (<code>.kt</code>, <code>.kts</code>) files are checked by the same rules as the rest of your code, with
        Maven, Gradle or no build at all.
      </p>

      <h2 id="reading">How imports are read</h2>
      <p>
        Voxium reads them with a tokenizer that knows their comments (nested in Kotlin), strings, Java text blocks, Kotlin raw strings and the code in{" "}
        <code>{"${…}"}</code> templates, char literals and backtick names, so text in a string or a comment is never taken for an import. The{" "}
        <code>package</code> line and the imports count, in every form:
      </p>
      <Code>{`import com.acme.shop.data.Orders;
import static com.acme.shop.billing.Prices.format;
import com.acme.shop.data.*;
import com.acme.shop.data.Orders as Repo   // Kotlin`}</Code>
      <p>
        A name written out in full in the code, such as <code>new com.acme.ui.Button()</code>, counts as an import of what it names, so leaving out
        the import does not get around a rule. A file it cannot read to its end makes the check an error, never a pass.
      </p>

      <h2 id="resolving">How names resolve</h2>
      <ul>
        <li>
          An import names a package and a type, not a file, so it resolves through what each file declares: its <code>package</code> and its top level
          types, and in Kotlin its top level functions and properties too. Where the files are does not matter.
        </li>
        <li>
          <code>com.acme.data.Orders.Status</code> and <code>import static com.acme.data.Orders.find</code> lead to the file that declares{" "}
          <code>Orders</code>; <code>com.acme.data.*</code> to every file of the package.
        </li>
        <li>
          A name in none of your packages is a package from outside, by the parts before its first capitalised one, and a{" "}
          <code>deny_external</code> rule covers the packages under the one it names: <code>org.springframework.jdbc</code> covers{" "}
          <code>org.springframework.jdbc.core</code>.
        </li>
        <li>A name in one of your packages that no file declares, as generated code would be, is counted as unresolved.</li>
      </ul>

      <h2 id="modules">Modules</h2>
      <p>
        At setup, a project with one <code>src/main/java</code> (or <code>kotlin</code>) source set gets the folders under the packages all its files
        share as modules. A multi-module build gets its top folders.
      </p>
      <Code>{`{ "modules": {
    "web":     { "paths": ["src/main/java/com/acme/shop/web/**"] },
    "billing": { "paths": ["src/main/java/com/acme/shop/billing/**"] },
    "data":    { "paths": ["src/main/java/com/acme/shop/data/**"] } },
  "layers": ["web", "billing", "data"] }`}</Code>
      <p>
        <code>check_import</code> takes dotted names for Java and Kotlin files, such as <code>com.acme.shop.data.Orders</code>.
      </p>

      <h2 id="opaque">Reflection</h2>
      <p>
        <code>Class.forName</code> and <code>loadClass</code> with a literal name import that class. With any other argument they load a class by a
        name worked out when the code runs, so they are opaque imports, reported by <code>no_opaque_imports</code>.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>A type of the same package used without an import is not seen. It is in the same folder, so almost always the same module.</li>
        <li>Generated sources that are not committed, and what annotation processors add, are not read.</li>
        <li>Reflection through anything other than <code>Class.forName</code> and <code>loadClass</code>, and dependency injection by name, are not seen.</li>
      </ul>
    </>
  ),
};

const csharp: Guide = {
  slug: "csharp",
  group: "Reference",
  icon: "terminal",
  title: "C#",
  summary: "How Voxium reads C# usings and resolves them through the namespaces your files declare, and what it cannot see.",
  sections: [
    ["reading", "How usings are read"],
    ["resolving", "How names resolve"],
    ["modules", "Modules"],
    ["opaque", "Reflection"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <p className="lead">
        C# files (<code>.cs</code>) are checked by the same rules as the rest of your code, across the projects of a solution.
      </p>

      <h2 id="reading">How usings are read</h2>
      <p>
        Voxium reads C# with a tokenizer that knows its comments, preprocessor lines, regular, verbatim, interpolated and raw strings (with the code in
        their holes) and char literals, so text in a string or a comment is never taken for a using. Every directive counts, at the top of a file or
        inside a namespace block:
      </p>
      <Code>{`using Acme.Shop.Data;
global using Acme.Shop.Billing;
using static Acme.Shop.Billing.Prices;
using Repo = Acme.Shop.Data.OrderRepository;`}</Code>
      <p>
        <code>using</code> statements inside code are not imports. A name written out in full, such as{" "}
        <code>typeof(Acme.Shop.Web.OrderController)</code>, counts as an import of what it names. A file it cannot read to its end makes the check an
        error, never a pass.
      </p>

      <h2 id="resolving">How names resolve</h2>
      <ul>
        <li>
          A using names a namespace, so it leads to every file that declares that namespace, file scoped or in a block. <code>using static</code> and
          an alias name a type, so they lead to the file that declares it. Where the files are does not matter.
        </li>
        <li>
          A namespace in none of your files is a package from outside, and a <code>deny_external</code> rule covers the namespaces under the one it
          names: <code>Microsoft.EntityFrameworkCore</code> covers <code>Microsoft.EntityFrameworkCore.Storage</code>.
        </li>
        <li>A name in your namespaces that no file declares is counted as unresolved.</li>
      </ul>

      <h2 id="modules">Modules</h2>
      <p>At setup, the folders under <code>src/</code> (one per project, in the usual layout) become modules, in their layer order:</p>
      <Code>{`{ "modules": {
    "shop_web":     { "paths": ["src/Shop.Web/**"] },
    "shop_billing": { "paths": ["src/Shop.Billing/**"] },
    "shop_data":    { "paths": ["src/Shop.Data/**"] } },
  "layers": ["shop_web", "shop_billing", "shop_data"] }`}</Code>
      <p>
        <code>check_import</code> takes namespaces and types for C# files, such as <code>Acme.Shop.Data</code>.
      </p>

      <h2 id="opaque">Reflection</h2>
      <p>
        <code>Type.GetType</code> with a literal name imports that type. With any other argument, and <code>Assembly.Load</code>,{" "}
        <code>LoadFrom</code> and <code>LoadFile</code>, the code loads a type or an assembly by a name worked out when it runs, so it is an opaque
        import, reported by <code>no_opaque_imports</code>.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>A type of the same namespace, or of a parent namespace, used without a using is not seen. It is almost always in the same module.</li>
        <li>Implicit usings the SDK adds, source generators and references between projects in <code>.csproj</code> files are not read.</li>
        <li>Dependency injection that finds types by name is not seen.</li>
      </ul>
    </>
  ),
};

const php: Guide = {
  slug: "php",
  group: "Reference",
  icon: "terminal",
  title: "PHP",
  summary: "How Voxium reads PHP uses and resolves them through the classes your files declare, with Laravel, Symfony or any Composer layout.",
  sections: [
    ["reading", "How uses are read"],
    ["resolving", "How names resolve"],
    ["modules", "Modules"],
    ["opaque", "Dynamic code"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <p className="lead">PHP files (<code>.php</code>) are checked by the same rules as the rest of your code.</p>

      <h2 id="reading">How uses are read</h2>
      <p>
        Voxium reads PHP with a tokenizer that knows its open and close tags, comments, strings with their interpolation, heredocs and nowdocs, so text in
        a string, a comment or the HTML around the code is never taken for a use. Every form counts:
      </p>
      <Code>{`use App\\Models\\User;
use App\\Services\\{Billing, Mail as Mailer, function send_receipt};
class OrderController { use HasFactory; }
$order = new \\App\\Models\\Order();`}</Code>
      <p>A file it cannot read to its end makes the check an error, never a pass.</p>

      <h2 id="resolving">How names resolve</h2>
      <ul>
        <li>
          A use names a class, function or constant, so it leads to the file that declares it, found by the namespace and declarations of every file,
          without case. Composer&apos;s PSR-4 layout needs nothing read.
        </li>
        <li>A qualified name in the code, such as <code>Models\Refund::class</code>, resolves through the file&apos;s aliases and namespace.</li>
        <li>
          A name found nowhere in the tree is a package by its namespace, and a <code>deny_external</code> rule covers the namespaces under the one it
          names: <code>Illuminate\Database</code> covers <code>Illuminate\Database\Eloquent</code>.
        </li>
        <li><code>require</code> and <code>include</code> of a literal path, or of <code>__DIR__ . &apos;…&apos;</code>, import that file.</li>
      </ul>

      <h2 id="modules">Modules</h2>
      <p>
        At setup, a Laravel project gets the folders under <code>app/</code> as modules (<code>Http</code>, <code>Services</code>, <code>Models</code>),
        and a Symfony project those under <code>src/</code>. <code>check_import</code> takes full names such as <code>App\Models\User</code>.
      </p>

      <h2 id="opaque">Dynamic code</h2>
      <p>
        <code>new $class</code>, and <code>require</code> or <code>include</code> of a computed path, load code by a name worked out when it runs, so
        they are opaque imports, reported by <code>no_opaque_imports</code>.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>Classes named in strings, as container bindings and some routes are, are not seen.</li>
        <li>A facade is an import of the facade, not of the class behind it.</li>
      </ul>
    </>
  ),
};

const rust: Guide = {
  slug: "rust",
  group: "Reference",
  icon: "terminal",
  title: "Rust",
  summary: "How Voxium reads Rust uses and resolves them through your crates' module trees and workspaces.",
  sections: [
    ["reading", "How uses are read"],
    ["resolving", "How paths resolve"],
    ["modules", "Modules"],
    ["opaque", "include!"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <p className="lead">Rust files (<code>.rs</code>) are checked by the same rules as the rest of your code, across the crates of a workspace.</p>

      <h2 id="reading">How uses are read</h2>
      <p>
        Voxium reads Rust with a tokenizer that knows its nested comments, strings, raw strings, char literals and lifetimes, so text in a string or a
        comment is never taken for a use. Use trees count in full, and so do paths written in the code:
      </p>
      <Code>{`use crate::db::{self, orders::Order, Pool as P};
use super::*;
let invoice = crate::billing::invoice::create();`}</Code>
      <p>A file it cannot read to its end makes the check an error, never a pass.</p>

      <h2 id="resolving">How paths resolve</h2>
      <ul>
        <li>
          Through the module tree, as rustc builds it: each <code>Cargo.toml</code> is a crate, whose root is <code>src/lib.rs</code> or{" "}
          <code>src/main.rs</code>; <code>db::orders</code> is <code>src/db/orders.rs</code> or <code>src/db/orders/mod.rs</code>.{" "}
          <code>#[path]</code> attributes and inline modules count.
        </li>
        <li>
          <code>crate::</code>, <code>self::</code>, <code>super::</code> and a module the current one declares lead into the crate; a workspace
          member&apos;s name leads to that crate.
        </li>
        <li>
          Anything else is a crate from outside, and a <code>deny_external</code> rule covers the paths under the one it names: <code>sqlx</code>{" "}
          covers <code>sqlx::postgres</code>. A path in the code counts as a crate only when the <code>Cargo.toml</code> lists it, so{" "}
          <code>Vec::new</code> is not one.
        </li>
      </ul>

      <h2 id="modules">Modules</h2>
      <p>
        At setup, a workspace gets the crates under <code>crates/</code> as modules, and a single crate the folders under <code>src/</code>.{" "}
        <code>check_import</code> takes paths such as <code>crate::db::orders</code>.
      </p>

      <h2 id="opaque">include!</h2>
      <p>
        <code>include!</code> of a literal path imports that file. Of anything else, such as <code>concat!(env!(&quot;OUT_DIR&quot;), …)</code>, it is
        an opaque import, reported by <code>no_opaque_imports</code>.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>Paths that macros build, and code generated by build scripts, are not seen.</li>
        <li><code>cfg</code> attributes are not applied: every file counts.</li>
      </ul>
    </>
  ),
};

export const GUIDES: Guide[] = [
  gettingStarted, rules, rulesMap, advisory, aiHelp, askArchitecture, contracts, pullRequests, owners, paydown, agents, healthScore, agentReport, vscodeGuide, jetbrainsGuide, organizations, singleSignOn,
  gitlab, bitbucket, tickets, frameworks, python, go, jvm, csharp, php, rust, ruby, swift, dart, cli, ci,
  webhooksApi,
];
export const GUIDE_GROUPS: Guide["group"][] = ["Start", "Rules", "Working with Voxium", "Reference"];

export const guideBySlug = (slug: string): Guide | undefined => GUIDES.find((g) => g.slug === slug);
