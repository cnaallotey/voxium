# Voxium Product Spec

Status: Draft v0.4 (adds the system design proposal in section 21)
Owner: Charles Allotey
Date: 2026 11 24

## 1. Summary

AI coding agents write code well but make poor architectural decisions. Tests pass, features work, and the codebase slowly drifts away from the design the team intended.

Voxium is a platform where a team defines its system architecture once, then manages how that architecture reaches every developer and coding agent, and how it is enforced on every change. The platform is the control plane. The repo and CI are the enforcement points. A thin CLI and MCP server connect developers and agents to the platform.

The architecture can always be updated, but only through a deliberate, approved change.

## 2. Problem

* Agents optimize for code that runs and passes tests. They will cross a module boundary if it is the shortest path.
* Architecture docs rot in wikis. Agents do not read wikis and do not attend standups.
* PR reviewers have minutes per PR and cannot spot structural drift across large AI generated diffs.
* AI reviewers share the same blind spot, because they have no durable access to the team's decisions.
* Existing rule checkers (ArchUnit, dependency cruiser, import linter) work, but someone has to hand write every rule, they are language specific, and they know nothing about agents.
* Nobody has one place to see, change and govern architecture across many repos.

## 3. Goals

* Give teams one platform to define, edit, approve and monitor architecture across all their repos.
* Keep the architecture versioned in each repo so enforcement works even if the platform is offline.
* Reduce setup cost by inferring a first draft of the architecture from an existing codebase.
* Give agents the relevant rules before they write, not after CI fails.
* Block violating changes in CI with clear, fixable messages.
* Make changing the architecture an explicit, reviewable act that agents cannot do quietly.

## 4. Non goals (v1)

* Judging whether an architecture is good. The tool enforces intent, it does not design for you.
* Replacing general AI code review (bugs, security, style).
* Supporting every language. v1 targets TypeScript and JavaScript projects.
* Runtime monitoring or tracing of deployed systems.

## 5. Users

* Tech leads and architects who want their decisions to stick.
* Teams using Claude Code, Cursor, Copilot or Codex heavily.
* Engineering managers who want visibility into drift across repos.
* Solo developers and small agencies who ship fast with agents and want guardrails without process overhead.

## 6. Product model: platform as control plane

### 6.1 Roles of each part

* **Platform (web app):** where architecture is defined, edited, approved and monitored. Holds org level rules, change history, dashboards and settings.
* **Repo:** holds the approved architecture file, ADR log, generated tests and generated agent context. This is the source of truth that CI and agents read.
* **CI:** runs generated tests on every PR and reports to the platform.
* **CLI and MCP server:** thin clients. They read rules from the repo (offline capable), sync with the platform when online, and let agents check plans and changes.
* **GitHub App:** the main way the platform acts on repos: installs workflows, opens PRs, posts reviews and sets status checks.

### 6.2 Source of truth rule

The platform never becomes the only home of the rules. Edits in the platform produce a PR against the repo. When the PR is approved and merged, the repo file is the new truth, and the platform reads it back. This keeps CI working when the platform is down and lets agents read rules offline.

## 7. What is managed from the platform

* **Connect repos:** install the GitHub App, select repos, and the platform opens a setup PR with the CI workflow, config and agent context files.
* **Define architecture:** guided templates, repo inference, and a visual editor for modules, layers and rules.
* **Review inference:** accept, edit or reject each proposed module and rule, with a confidence score.
* **Approve changes:** architecture change requests, approvers, ADR entries and expiring exceptions.
* **Sync agent context:** CLAUDE.md, AGENTS.md and Cursor rules regenerate after each approved change, delivered by PR.
* **Monitor:** violations per PR, drift over time, baseline debt, exception expiry, and how often agents checked rules before writing.
* **Org level rules:** shared rule sets applied across many repos, with per repo overrides that need approval.
* **Access and audit:** who changed what, who approved, and when.

## 7b. Roles and permissions

* **Owner:** manages the org, billing, connected repos and roles.
* **Team Leader:** the architecture authority at the organization level. Approves architecture changes and exceptions for every repo in the org, and edits org level rules. An org can have several Team Leaders. There is no per repo scoping in v1.
* **Member:** views the architecture, runs checks, and proposes changes or exceptions. Cannot approve their own proposals.
* **Agent or service identity:** read access to rules and the check tools. Can propose changes but can never approve them.

Solo mode: when an org has one person, that person holds both Owner and Team Leader roles. Self approval is allowed, but it requires a written reason that is logged in the ADR history, so the protected change flow still leaves a trail.

## 8. Core loop

### 8.1 Define
* Guided setup: pick a template (layered, hexagonal, feature sliced, modular monolith, Nuxt or Next conventions) and answer a short set of questions.
* Inference: scan a connected repo, build the dependency graph, detect folders, layers and import patterns, and propose a draft. A human reviews and approves it in the platform.
* Result is written to the repo as `voxium/architecture.json` plus an ADR log.

### 8.2 Feed agents
* Condensed rules in `CLAUDE.md`, `AGENTS.md` and Cursor rules, kept in sync by the platform through PRs.
* MCP server with tools such as `get_rules_for_path`, `check_change` and `propose_architecture_change`, so an agent can ask what applies to the file it is about to edit and validate a plan before writing code.
* Optional pre commit hook that runs a fast local check.

### 8.3 Enforce
* Generated architecture tests (ArchUnitTS or dependency cruiser in v1).
* Generated CI workflow (GitHub Actions first, GitLab CI later), installed by the platform through a PR.
* PR review comments per violation: which rule, which file and line, why the rule exists, and a suggested fix.
* Required status checks so violations block merge.
* Optional AI pass for rules that cannot be expressed as static checks, labeled advisory and never blocking.

### 8.4 Evolve
* Changes start in the platform (or through `voxium propose`) and become a PR against the architecture file.
* Any PR touching the architecture definition or generated rule files needs a named approver, enforced through CODEOWNERS and a required check. An agent cannot edit the rules to make its own code pass.
* Every change appends an ADR entry (what changed, why, who approved).
* Exceptions carry an owner, a reason and an expiry date. Expired exceptions fail CI.
* After a change, tests, agent context files and the CI workflow regenerate together.

## 9. Architecture definition format

A single JSON file in the repo, readable by humans and agents:

* `modules`: named areas with path globs (for example `ui`, `services`, `data`, `shared`).
* `layers`: ordering and allowed direction between modules.
* `dependencies`: allow and deny rules between modules, plus external package rules (for example "no direct database client imports outside `data`").
* `conventions`: naming, file placement, public API entry points per module.
* `limits`: optional thresholds such as maximum file size or cyclic dependencies.
* `rules`: each with an id, plain English description, rationale, severity (block or warn) and check type (static or advisory AI).
* `exceptions`: scoped, owned, expiring.
* `meta`: version, last approved by, link to ADR log, optional link to org level rule sets.

Every rule must carry a rationale. Agents follow rules better when they know why, and reviewers judge exceptions faster.

## 10. Inference engine

Inputs: file tree, import graph, framework detection (Nuxt, Next, Express, Nest), git history for change coupling.
Outputs: proposed modules, proposed layer order, detected existing violations, and a confidence score per proposal.

Trust rules:
* Inference only proposes. A human approves before anything is enforced.
* Existing violations are stored as a baseline so day one CI does not fail. New violations fail, old ones are tracked down over time.

## 11. CI and PR experience

* Setup is one click in the platform, or `npx voxium init` for the CLI path. Both detect the stack and CI provider.
* Fast mode: only analyze files changed in the PR plus their dependents.
* Clear failure output, for example: "services/billing imports ui/Button. Rule LAYER 02: services must not depend on ui. Move shared logic to shared or pass it in as a parameter."
* PR summary comment with counts: new violations, baseline violations, expiring exceptions.
* Status checks: `voxium/rules` (blocking) and `voxium/advisory` (non blocking).
* Results report back to the platform for dashboards and drift history.

## 12. Tech approach

* **Hosting:** everything runs on Cloudflare.
* **Platform:** Next.js on Cloudflare Workers through the OpenNext adapter. D1 stores orgs, repos, rule sets, change requests, ADR index, violations and the audit log (Hyperdrive to an external Postgres is the fallback). R2 holds analysis snapshots. Durable Objects coordinate approvals per org.
* **GitHub App:** a Worker receives webhooks and enqueues jobs on Queues. Handles the installation flow, PR creation, reviews and status checks.
* **Analysis workers:** Queue consumers fetch the repo tarball through the GitHub API and analyze it in memory. The core takes a map of file paths to contents, with no filesystem access, so the same code runs in the CLI and in Workers. Imports are parsed with a small WASM lexer instead of the full TypeScript package. Cloudflare Containers is the fallback for repos too large for Worker limits (check current availability).
* **CLI and MCP server:** TypeScript on Node, distributed through npx. Works offline from the repo file, syncs with the platform when online.
* **Test generation:** ArchUnitTS in v1.
* **Diagram view:** interactive graph of modules and allowed dependencies, with violations highlighted.
* **LLM usage:** inference narration, rule drafting and advisory checks only. Blocking checks stay deterministic.
* **Security:** read only repo access by default, write access only through PRs, and a full audit log.
* **Analysis only storage:** source is cloned into short lived isolated workers and deleted when each job ends. The platform stores only analysis output (module maps, dependency edges, violation records, rule and change history), never source code.

## 13. Competitive position

* ArchUnit family, dependency cruiser, import linter: deterministic but manual, no agent loop, no central management.
* Archgate: closest rival, ADRs as executable rules with Claude Code and Cursor plugins. Differentiate on the platform, inference, visual editing and protected change flow.
* Packmind, Mneme HQ, archfit: playbook sync, decision governance and scoring. Partial overlap.
* Greptile, CodeRabbit, Qodo: AI reviewers with custom rules. Probabilistic and review time only.
* Sonar: likely to expand into architecture guardrails. Compete on speed, agent integration and developer experience.

Differentiators:
1. One platform to manage architecture across repos, with the repo as source of truth.
2. Inference from an existing repo with baseline mode.
3. One source producing agent context, tests, CI workflow and PR reviews together.
4. Protected, approved, expiring changes to the architecture itself.
5. Visual architecture view that engineers, managers and agents all consume.

## 14. Roadmap

Phase 1: CLI core and platform foundation (6 to 8 weeks, built as two tracks sharing one analysis core)
* Shared core library: inference, rule evaluation, test generation. Both the CLI and the platform call it, so behavior stays identical.
* CLI track: `init`, `infer`, `check`, `generate`, working offline from the repo file. This is what early users and agents try first.
* Platform track: accounts, orgs, roles (Owner, Team Leader, Member) and repo connection through the GitHub App.
* Inference for TypeScript repos, with review and approval in the platform.
* Architecture JSON format, written to the repo by PR.
* Test generation and GitHub Actions workflow install by PR.
* CLAUDE.md, AGENTS.md and Cursor rules generation.
* Baseline mode and a basic violations view.

Phase 2: Enforcement and agents
* PR review comments and status checks.
* MCP server with rule lookup and plan checking.
* Protected change flow with CODEOWNERS setup, ADR log and expiring exceptions.

Phase 3: Visual and team features
* Visual editor and diagram view.
* Drift history, dashboards and exception tracking.
* Org level rule sets with per repo overrides.
* Advisory AI rules.

Phase 4: Expansion
* GitLab CI, Python support through import linter, then other languages.
* Audit log exports, SSO and enterprise controls.

Phase 5: System design (proposed, see section 21)
* Protected contract files with breaking-change detection.
* Service dependency and communication rules, first in one monorepo, then across repositories.
* Data ownership, then infrastructure guardrails.

## 15. Business model

* Free and open source CLI and MCP server for single repos, working fully offline.
* Paid platform: GitHub App, inference and visual editor, dashboards and drift history, multi repo and org rules, audit log.
* Monthly subscription pricing. Plan tiers and price points to be set after talking to early users (candidates: a free tier, a Team plan, and an Organization plan with org level rules and audit log).
* Free tier on public repos or one private repo to drive adoption.

## 16. Success metrics

* Time from signing up to first enforced rule under 10 minutes.
* Share of inferred rules accepted without edit (target above 60 percent).
* Violations caught in PRs per week per repo.
* Share of agent sessions that call the MCP check before writing.
* Weekly active repos with the status check required.
* Number of approved architecture changes per org per month, as a sign the platform is actually used for evolving the design.

## 17. Risks and open questions

* Rule authoring fatigue: if inference is weak, adoption stalls. Inference quality is the main product risk.
* False positives erode trust fast. Blocking checks must be deterministic and well explained.
* Rule rigidity: teams may feel frozen. The evolve flow and exceptions must be easy.
* Trust and security: teams must be comfortable granting repo access. Start read only and keep write access to PRs.
* Crowded market: Archgate and incumbents are moving. Speed and a sharp niche matter.

## 18. Decisions made

* **Build order:** CLI and platform are built together on one shared analysis core, so neither lags behind.
* **Languages:** TypeScript and JavaScript only for v1. Python comes after inference quality is proven.
* **Deployment:** hosted only. The offline CLI covers teams with strict code policies for now.
* **Name:** Voxium. Do a trademark and domain check before public launch.
* **Pricing:** monthly subscription plans.
* **Data handling:** analysis only. No source code is stored.
* **AI checks:** advisory only and never blocking in v1, so false positives cannot stop a merge.
* **Approval:** Team Leaders work at the organization level and approve architecture changes and exceptions for all repos. Solo orgs can self approve with a logged reason.
* **Agents:** agents can suggest architecture changes and open proposals, but can never approve them. Every agent proposal waits for a Team Leader.

## 19. Remaining open questions

* Exact plan tiers and price points.
* Whether per repo Team Leader scoping is needed after v1 for larger orgs.
* The system design questions in section 21.13.

## 20. Next steps

1. Validate inference on three real repos (a Nuxt app, a Next app, a Node API).
2. Build the shared analysis core, then the CLI commands and the GitHub App setup PR flow on top of it.
3. Dogfood on an existing project, then talk to five developers who use agents daily and watch where drift hurts them most.

## 21. System design (proposed extension)

Status: proposal. Nothing in this section is built yet.

### 21.1 Why

Today Voxium governs the design inside one repository: which folders may import which. Agents also drift one level up. They add a direct call into another team's service or database because it is the shortest path, change an API that other services depend on, or publish to a topic another service owns. Diagrams of the intended system live in wikis and slide decks, so they rot the same way architecture docs do.

System design in Voxium means the same loop (define, feed agents, enforce, evolve) applied across services:

* which services may call which, and how (HTTP, gRPC, events)
* which service owns which data (tables, topics, buckets)
* which contracts (OpenAPI, protobuf, event schemas) other services depend on, and when a change to one needs approval

### 21.2 Non goals

* Runtime tracing or monitoring of deployed traffic. Detection stays static, from repository content, so checks remain deterministic and work offline.
* Judging whether a system design is good. Voxium enforces the design a team approved.
* Replacing a service catalog (Backstage) or a diagram tool (Structurizr). Voxium can read from them later, but its job is enforcement.

### 21.3 The system map

The organization keeps one file, `voxium/system.json`, in a repository it chooses (for example a platform or architecture repository). It holds:

* `services`: name, owning team, and where the code lives (repository plus path globs, so one monorepo can hold several services).
* `interfaces`: contract files and the service that owns each one (OpenAPI, protobuf, JSON schema or AsyncAPI files).
* `data`: tables, topics and buckets, each with exactly one owning service.
* `dependencies`: allowed calls between services, with the channel (`http`, `grpc`, `event`).
* `rules`: each with an id, plain description, rationale and severity (block or warn), as in section 9.
* `exceptions`: scoped, owned and expiring, as today.
* `meta`: version, last approved by, link to the decision log.

The repo stays the source of truth (section 6.2). The platform copies each service's slice of the map (its identity, what it may call, what it owns, which contracts it serves or consumes) into that repository's `voxium/architecture.json` through an approved pull request. This works the way organization rule sets already reach repositories. Each repository's check then reads only its own file, so CI and the CLI keep working without the platform.

### 21.4 New rule types

* `service_dependency`: a service may only call the services listed for it, over the listed channel. Example: "checkout may call payments over HTTP; nothing may call admin."
* `data_ownership`: only the owning service may write a table, publish to a topic or write to a bucket. Others may read only when the map allows it.
* `communication`: limits on how domains talk. Example: "between business domains, only through events, never direct calls."
* `contract_change`: a breaking change to a contract file fails until a Team Leader approves that exact commit. Additive changes pass.
* `no_opaque_service_calls`: optional. Reports calls whose target Voxium cannot work out, so they are not silently ignored.
* Later, `infra`: guardrails on infrastructure code, for example "every Terraform resource names an owning service" or "no public bucket without approval".

### 21.5 How Voxium sees a service call

Detection is static and deterministic. It uses signals already in the repository:

* imports of generated API clients, SDKs and protobuf stubs, through the existing import graph
* service base URLs and service names in config and environment variable names
* docker-compose and Kubernetes manifests that link services
* topic and queue names passed to known messaging clients
* table names in migrations, ORM models and SQL strings
* contract files owned by each service

A call whose target cannot be resolved (for example a URL built at runtime) is reported as opaque, the same way unclear imports are today. It is never counted as a pass. The first versions favour fewer, reliable signals over broad, noisy ones.

### 21.6 Contract changes

Contract files listed in the system map become protected files, like `voxium/architecture.json` today. On a pull request that changes one:

* Voxium compares it with the main branch and classifies the change: additive (new endpoint, new optional field) or breaking (removed endpoint or field, a field made required, a type changed, an event renamed).
* A breaking change fails the check until a Team Leader approves that exact commit. The summary names the consuming services from the map, so the approver knows who is affected.
* Additive changes pass and are recorded in the history.

### 21.7 What teams see on the platform

* **System map page:** services, data stores and their links, drawn from the approved map, with the observed links from the latest analyses laid over it. Links that break a rule are highlighted, in words and not only in colour.
* **Design change requests:** "add a service", "add a dependency", "move data ownership" and "approve a contract break" become change requests with a reason, an approver and a permanent entry in the decision log. This makes architecture decision records enforced rather than written and forgotten.
* **Impact preview:** before approving, see which services and repositories a change would affect and what would newly fail.
* **Drift and Insights:** new cross-service calls, new writers to a table and contract changes over time, per service and across the organization.

### 21.8 Agents

* The agent files (CLAUDE.md, AGENTS.md, Cursor rules) gain a short block: which service this code belongs to, what it may call, which data it owns, and which contracts it must not break.
* New MCP tools: `get_system_context` (which service owns this data, which API to call for it) and `check_service_call` (is this call allowed, and if not, what to use instead).
* Agents can propose design changes, as today. They can never approve them.

### 21.9 Inference

Setup drafts a first system map, with a confidence score per item, from:

* monorepo package boundaries and existing Voxium modules
* docker-compose and Kubernetes manifests
* contract files and their locations
* environment variable names and config
* migrations and ORM models

Nothing is enforced until a person reviews and approves the draft. Cross-service calls that exist on day one are recorded in the baseline as known issues, so the first check is green and only new calls fail (section 10).

### 21.10 Roles

* Team Leaders approve system design changes and contract breaks for the whole organization, consistent with section 7b.
* Each service names an owning team. In the first version this is information only (shown in summaries and used to notify), not a separate approval scope.

### 21.11 Phasing

* **S1, contract changes:** protected contract files with breaking-change detection for OpenAPI and protobuf. Smallest step, and it builds on the existing protected-file approval. *Built:* `contracts` in `voxium/architecture.json`, OpenAPI, protobuf and JSON Schema, on GitHub, GitLab and the CLI (see the README section "Contracts").
* **S2, service dependencies:** services as groups of modules, with `service_dependency` and `communication` rules from imports, clients and manifests. S2a (client packages, 21.16), S2b (services sharing a repository, 21.17), S2c (URLs, config and manifests, 21.23) and `communication` rules (21.24) are built.
* **S3, across repositories:** the organization system map, embedded into each repository through approved pull requests, using the organization rule set mechanism. Its first step, S3a (contracts linked across repositories), is built (21.15) and came before S2.
* **S4, data ownership:** tables, topics and buckets with owners and the `data_ownership` rule. S4a (tables written through SQL, 21.21) and S4b (ORMs, topics and buckets, 21.22) are built; reads are not.
* **S5, infrastructure:** guardrails on Terraform and Kubernetes code.

### 21.12 Success metrics

* Share of inferred services and dependencies accepted without edit.
* Breaking contract changes caught before merge, per month.
* New cross-service calls blocked or approved, per month.
* Share of agent sessions that call `get_system_context` or `check_service_call` before writing a cross-service call.
* Number of approved design change requests per organization per month.

### 21.13 Risks and open questions

* **Detection accuracy:** service calls are fuzzier than imports. Too many false positives would erode trust (section 17). Start with signals that can be resolved exactly, and keep the rest as warnings until proven.
* **Where the map lives** for polyrepo organizations, and how a new repository gets its slice.
* **Monorepo first or polyrepo first:** monorepos keep checks simple (the whole system is in one pull request); polyrepos are where cross-team drift hurts most.
* **Per-service approvers:** whether larger organizations need service owners to approve changes to their own contracts, beyond the organization-wide Team Leader role.
* **Contract formats** beyond OpenAPI and protobuf (GraphQL schemas, AsyncAPI, plain JSON schema) and how deep breaking-change detection should go for each.

### 21.15 Plan: S3a, contracts linked across repositories

*Built.* Differences from the plan below: notices go to Slack only, not the weekly digest; services must be in GitHub repositories connected to Voxium; the review reminder is for a map nobody saved in 90 days, not per contract. See the README section "Across repositories: the system map".

The first polyrepo step, taken before S2 because polyrepos are where cross-team drift hurts most. It answers one question: when a pull request breaks a contract, which other repositories does that break, and do their owners know? It adds no new rule types and no detection of service calls.

**What a team gets**

* An Owner or Team Leader describes the organization's services and contracts once, on a new **System** page of the organization: each service and the repository it lives in, each contract with the service that serves it, and the services that use each contract.
* Each repository takes its part of that map into its own `voxium/architecture.json` through an approved pull request, the way it takes organization rules today. Enforcement still reads only that file, so the CLI and CI keep working without the platform.
* When a pull request makes a breaking change to a contract, its status and its page name the repositories that use the contract, link to them, and say what breaks. The organization's Slack channel and the weekly digest hear about it when the change is approved and when it merges.
* The System page shows which repositories have the newest version of the map and which are behind, with a button that proposes the update.

**Decisions taken (to confirm)**

* **The map is kept in Voxium, versioned, like organization rule sets** (a new row for each saved version, never changed), not as `voxium/system.json` in a repository as 21.3 suggests. It needs no extra repository, reuses the rule set screens and delivery, and the repositories stay the source of truth for enforcement. Exporting the map to a repository can come later.
* **Consumers are told, not asked**, in S3a: approval stays with the organization's Owners and Team Leaders. Requiring someone with write access to each consumer repository to sign off is the per-service approver question in 21.13, and comes after.

**The map, version 1**

* `services`: up to 200, each a name (the same character rules as module names), the repository (`owner/name`), an optional description, and optional path globs when one repository holds several services.
* `contracts`: up to 200, each a path, the repository and the service that serves it, an optional `kind`, and `consumers`: services of the map, each with a channel (`http`, `grpc` or `event`).
* A contract's repository must be its service's repository. A consumer must be a service of the map. Names are one line of printable text. The whole map is at most 256 KB.

**What a repository's slice holds**

* `contracts` entries taken from the map are marked with `system: { version }`, as organization rules are marked with `org`. Their `consumers` become `{ "service": "billing", "channel": "grpc" }` objects, without the consumer's repository: everyone who can read the provider's file would otherwise learn the names of private repositories. The platform finds each service's repository in the map, and shows it only to people who can open it. Plain strings stay allowed for contracts a repository lists on its own. Applying the map replaces the marked entries, adds new ones and removes those the map dropped, and leaves the repository's own entries alone.
* `meta.system`: the organization, the version and the service or services this repository is. Agents get it through the agent rules block (and `get_system_context` later, 21.8).
* Applying is refused, with nothing changed, when the repository already lists a contract with the same path that is not from the map, or when a consumer entry would be invalid.

**Work, in order**

1. Core: the `SystemMap` type and `systemMapErrors`; `applySystemMap(arch, map, repo, org)` with conflicts, as `applyOrgRules`; structured consumers and `meta.system` in `validateArchitecture`; `describeRuleChanges` lines for a slice update ("Now used by billing (acme/billing) over grpc"), and consumers with repositories in the breaking contract line. Tests.
2. Platform storage: migration `org_system_maps` (versions) and `org_system_drafts`, store functions, audit events for saving a version.
3. The System page: a form, not JSON. Services are picked from the organization's repositories in Voxium, contracts by path, consumers from a list of the map's services. Owners and Team Leaders edit; members read. Saving shows what each repository's slice would change.
4. Delivery: a proposal per repository, as `org-update` does today ("System map version 3"), and "Propose to every repository that is behind". GitHub only, like proposals; GitLab projects can take the slice by hand and are enforced the same way.
5. Pull requests: on a breaking contract label, the page lists the consumer repositories, linked to their Voxium pages when Voxium knows them and only named otherwise, never revealing a repository the viewer cannot open. The status description gains "used by 2 services".
6. Notifications: a `contract_break` event for Slack and the digest, when a breaking change is approved and when it merges, naming the contract, the provider and the consumers.
7. Docs and site: the Contracts guide gains a section on the System page, plus a How it works item.

**Out of scope for S3a**

* `service_dependency` and `communication` rules, and detecting calls (S2).
* Consumer sign-off and per-service approvers.
* Copies of a contract kept in a consumer repository, and checking them against the original.
* Data ownership (S4) and infrastructure (S5).

**Risks**

* **A stale map:** a new consumer that nobody adds is not told. Until S2 can find calls, the PR page says the list comes from the map and which version, and the System page asks for a review when nobody has saved the map in 90 days.
* **Private repository names:** the map names repositories, so the System page and PR pages show a repository name only to someone who can open it, as `openRepo` decides today.

### 21.16 Plan: S2a, calls through client packages

*Built*, as planned below. See the README section "Across repositories: the system map".

The first step of S2, and the most reliable signal in 21.5: a service calls another when its code imports that service's generated client, SDK or protobuf stubs. The import graph already sees every package a file imports, so nothing is guessed.

* **The map** gains `clients` on each service: up to 10 package names whose import means calling it, such as `@acme/users-client`, `acme_users_client` or `github.com/acme/users/gen/go` (a Go path also covers the packages under it).
* **What a service may call** comes from the map as it is: the services whose contracts it uses (21.15). There is no second list to keep in step.
* **The slice** gives each repository one rule, `SYS-CALLS`, a `deny_external` rule over every module with the client packages of the services it may not call, marked `system: { version, services }` (package to service). The repository's own services and the services it uses are left out. Enforcement, baselines, the agent rules block and the MCP `check_import` tool already handle such a rule, so an agent hears "billing does not use ledger in the system map" before it writes the import.
* **Existing calls** show on the update's proposal as what newly fails, and the proposal can accept them as known issues, as for organization rules. Only new undeclared calls fail after that.
* **The message** of a violation names the service the package belongs to.

Limits of S2a: a repository holding several services forbids a client only when none of them may call that service; calls through raw URLs, config and manifests (the rest of 21.5) came with S2c (21.23); and `data_ownership` and `communication` rules come later.

### 21.17 S2b, services that share a repository (built)

The second step of S2, as reliable as the first because it reads the import graph. A service in the map can list its folders. A repository with at least two services that have folders gets the rule `SYS-SERVICES`, a new `service_dependency` type: the services with their folders, and which may import which, from the same "uses" relation as everything else. An import from one service's code into another's that the map does not allow fails; code in no service is free. It reaches agents through the rules block and `check_import`, and the approval summary says which services may now import which. Imports through files in no service are followed too, so a shared library cannot connect two services the map keeps apart (built later, with the agent tools); the signals of 21.5 beyond imports come later.

### 21.18 Drafting the map (built)

A first step of 21.9. The System page drafts a map from up to 20 repositories the person can open, one archive each, so a draft stays within what one request may do: services from repositories and service folders, contracts from OpenAPI and protobuf files that really are APIs, client packages, and uses from dependencies and docker-compose links. It only adds to the current map and is never saved or enforced without review. Each suggestion carries its evidence and how sure it is, shown only from repositories the viewer can open. Not yet: Kubernetes manifests, environment variables and config, migrations and ORM models, and a confidence threshold per kind of evidence.

### 21.19 The system diagram (built)

Part of 21.7. The System page draws the saved map, services that use others above the ones they use, with grey arrows for listed uses and red dashed arrows, with a count, for calls the map's rules found on main branches. Snapshots record those calls by service, so the picture needs no extra reading of code. It counts only repositories the viewer can open. Not yet: grouping by team or repository, zoom, and history of how the picture changed.

### 21.20 Agent tools for the system (built)

21.8's tools. Each repository's part of the map now also lists what its services use, with client packages and channels, so the tools answer from `voxium/architecture.json` alone, locally and on the hosted server: `get_system_context` and `check_service_call`. Names the repository's part of the map does not know get no verdict rather than a guess. "Which service owns this data" came with S4a (21.21).

### 21.21 S4a, tables and their owners (built)

The first step of S4. The map lists tables, topics and buckets, each with one owning service. Each repository gets `SYS-DATA`, the `data_ownership` rule of 21.4 for tables: only the owner's code may write one. Writes are found the way 21.5 asks, from reliable signals first: SQL statements that change a table, in `.sql` files and in strings of the code, judged only against the tables the map lists. Code in no service is judged as the services that import it, through the same import following as `SYS-SERVICES`. The platform reads SQL files only for repositories with the rule, and a SQL file it cannot read fails rather than passes. Agents learn who owns what through the rules block and `get_system_context`, and the draft suggests owners from the migrations that create each table. Not yet at first: reads (`readers` in 21.3), writes through ORMs and query builders, tables named at run time, and checks on topics and buckets.

### 21.22 S4b, ORMs, topics and buckets (built)

The rest of S4's writes. Model and table objects resolve to tables through their definitions (Prisma schemas, Drizzle, TypeORM, SQLAlchemy, Django, GORM), and query builders that name the table (Knex, Kysely, Supabase, GORM's Table) need none. Topics and buckets are checked by the literals in the calls that publish to them or write to them, for the common clients of Kafka, Pub/Sub, SNS, SQS, RabbitMQ, NATS, Redis, S3 and Cloud Storage; only names the map lists are judged, which keeps the many other literals harmless. SQL whose table is worked out at run time is reported, as 21.5 asks, but as a warning: it is usually the service's own table, and a block would make every such query an exception. Not yet: reads, names held in variables or config, and other ORMs.

### 21.23 S2c, calls by URL, config and manifests (built)

The rest of 21.5's call signals. Each repository gets `SYS-URLS`, a `service_calls` rule with the services it uses and every service of the map. Voxium reads hosts of URLs and addresses that can only be internal, environment variables whose names say where a service is, and docker-compose and Kubernetes links, and judges only names that are services of the map. Public hostnames are left out on purpose: a host like `auth.example.com` would make a service called auth a false positive in every repository. A manifest entry belongs to the docker-compose service or workload it is under. Snapshots count these calls with the others, so the diagram shows them. Not yet: names built at run time, and other config formats (Terraform, Helm values resolved through templates).

### 21.24 Communication rules between domains (built)

The `communication` rule of 21.4. A service of the map can name its business domain, and the map can say which channels services of two different domains may use with each other (`betweenDomains`, for example only `event`), with pairs of domains allowed more, one way (`allow`). Services in one domain, and services with no domain, are not limited. Saving refuses a map whose listed uses break the rule. Every signal a check finds in code (client imports, URLs, addresses, variables, manifest links, imports of another service's folder) is a direct call, so between two limited domains it needs a use over HTTP or gRPC: a use over events alone no longer lets a service call the other directly. This is enforced by narrowing `SYS-CALLS`, `SYS-SERVICES` and `SYS-URLS` rather than by a new rule type, so a repository's file keeps its shape and checks pinned to an older CLI judge the same; a newer CLI words the violation as the communication rule. Agents hear it through `check_service_call` and `get_system_context`, a draft does not record a direct call the rule forbids, and the System page shows domains in the diagram. In a repository of several services, client imports keep `SYS-CALLS`'s limit (forbidden only when none of the repository's services may call the target directly), since a per-service client rule would change the file's shape. Domain names are compared as written, and two spellings that differ only in capitals are refused. Not yet: a channel check for pairs the rule does not limit (a use over events still allows direct calls within a domain), and grouping the diagram by domain.

### 21.14 Competitive position

* Backstage catalogues services and owners but does not enforce anything.
* Structurizr and C4 tooling draw the intended design but do not check code against it.
* Pact and similar contract testing check that two sides of an API agree, but not who may depend on whom or who owns which data.
* Voxium would enforce the approved system design on every pull request, agents included, and make changing it an approved, recorded act. That extends differentiator 4 (section 13) from one repository to the whole system.
