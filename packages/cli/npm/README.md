# voxium

Keep developers and coding agents inside your architecture.

Voxium writes your architecture to `voxium/architecture.json`, gives it to coding agents in `CLAUDE.md`, `AGENTS.md` and the Cursor rules, answers them through an MCP server while they work, and checks every change against it in CI and before a commit. All of that runs on your machine and sends nothing. Two commands do use the network, only when you run them: `review` sends your changes to Anthropic, and `report` sends Voxium which tools your agents called.

Works on TypeScript, JavaScript (React included), Vue, Svelte, Astro, Python, Go, Java, Kotlin, C#, PHP, Rust, Ruby, Swift and Dart.

## Start

```sh
npx voxium@latest init     # infer modules, layers and rules, and write them with a baseline
npx voxium@latest check    # fail on new violations
```

`init` records today's violations in `voxium/baseline.json`, so you start green and only new ones fail.

## Commands

| Command | What it does |
| --- | --- |
| `voxium init` | Infer the architecture, or start from a template, and write it with a baseline and the agent rules. |
| `voxium check` | Exit 1 on new blocking violations, 2 when some code could not be read. `--format json`, `github` or `sarif`. |
| `voxium check --staged` | Check what git has staged, by the rules of the last commit. What the pre-commit hook runs. |
| `voxium check --changed <ref>` | Only the files changed since a ref and the files that import them. |
| `voxium generate` | Regenerate the agent rules, the CI workflow, a GitLab job, a pre-commit hook and `.mcp.json`. |
| `voxium mcp` | Run the MCP server over stdio for Claude Code, Cursor, Codex or any MCP client. |
| `voxium coupling` | Show the modules and files that change together in the git history. |
| `voxium review` | Ask Claude whether your changes go against the rules you wrote in words, with your own `ANTHROPIC_API_KEY`. The diff goes to Anthropic. It only advises, unless you pass `--fail-on-findings`. |
| `voxium propose` | Save a proposal to change the rules, for a Team Leader to approve on the platform. |
| `voxium report` | Send Voxium which tools agents called, never files or code. |

`voxium --help` lists every option.

## Coding agents

Add the MCP server to `.mcp.json` (Claude Code) or `.cursor/mcp.json` (Cursor), pinned to the version you use:

```json
{
  "mcpServers": {
    "voxium": { "command": "npx", "args": ["--yes", "voxium@0.5.0", "mcp"] }
  }
}
```

`voxium generate --cli-package voxium@0.5.0` writes it for you, with the CI workflow and the pre-commit hook pinned to the same version.

The tools: `get_architecture`, `get_rules_for_path`, `check_import`, `check_change`, `get_system_context`, `check_service_call`, `get_change_coupling` and `propose_architecture_change`.

## The platform

[Voxium](https://voxium.clientra.tech) adds a check on every pull request, approvals for rule changes, a map of your services across repositories, and drift history. The CLI works without it.

Docs: https://voxium.clientra.tech/docs

## License

Proprietary. Copyright © 2026 clientraTech. See [LICENSE](LICENSE).
