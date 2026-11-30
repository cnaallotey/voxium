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
* **S2, service dependencies in one monorepo:** services as groups of modules, with `service_dependency` and `communication` rules from imports, clients and manifests.
* **S3, across repositories:** the organization system map, embedded into each repository through approved pull requests, using the organization rule set mechanism.
* **S4, data ownership:** tables, topics and buckets with owners and the `data_ownership` rule.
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

### 21.14 Competitive position

* Backstage catalogues services and owners but does not enforce anything.
* Structurizr and C4 tooling draw the intended design but do not check code against it.
* Pact and similar contract testing check that two sides of an API agree, but not who may depend on whom or who owns which data.
* Voxium would enforce the approved system design on every pull request, agents included, and make changing it an approved, recorded act. That extends differentiator 4 (section 13) from one repository to the whole system.
