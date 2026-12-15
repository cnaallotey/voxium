import {
  ARCH_FILE_PATH,
  BASELINE_FILE_PATH,
  checkChange,
  checkImport,
  checkServiceCall,
  getSystemContext,
  getArchitectureSummary,
  getRulesForPath,
  parseBaseline,
  type ToolContext,
} from "@voxium/core";
import { parseArch } from "./analysis";
import type { ApiTokenRow } from "./api-tokens";
import { readBranch } from "./change-pr";
import type { D1Database } from "./d1";
import type { Env } from "./env";
import { getBranchSha, getFileAtRef, getInstallationToken } from "./github";
import { getOrg, type RepoRow } from "./store";

/**
 * The hosted MCP server: the read-only tools of `voxium mcp` for agents that run in the cloud, against the default
 * branch of the token's repository. A token only reaches its own repository, and only when whoever created it allowed
 * the MCP server. Proposing is left out: an agent proposes in a pull request, as the platform imports it from there.
 */

export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
/** Downloads of a branch, a token and a repository, in an hour. Answers from memory do not count. */
export const MAX_LOADS_PER_TOKEN = 30;
export const MAX_LOADS_PER_REPO = 60;
/** How long a downloaded branch answers from memory, if the Worker keeps it. */
const CACHE_MS = 5 * 60_000;
const CACHE_SIZE = 2;
const MAX_CHANGES = 50;
const MAX_CHANGE_BYTES = 400_000;

export const TOOLS = [
  {
    name: "get_architecture",
    description:
      "Get the project's enforced architecture: layers top to bottom, modules and their paths, and every rule with its reason. Read this before planning a change that touches several modules.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_rules_for_path",
    description:
      "Before editing or creating a file, ask which module it belongs to and what it may and may not import: allowed and forbidden modules, banned packages, entry files, the file name style and the applicable rules.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Repo relative path of the file you are about to edit or create" } },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "check_import",
    description:
      "Check one planned import before you write it. Target is a repo relative file path or a package name (an import path for Go, a dotted module name for Python, a constant or required path for Ruby, a module for Swift, a package: address for Dart). Returns whether it is allowed, and if not, why and how to fix it.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Repo relative path of the importing file" },
        target: { type: "string", description: "Repo relative path of the imported file, or a package name such as 'pg'" },
      },
      required: ["from", "target"],
      additionalProperties: false,
    },
  },
  {
    name: "get_system_context",
    description:
      "Before calling another service, changing an API this repository offers or writing to a table, ask the organization's system map: which service a file is in, which services it may call and which client package to import, which it must not call, the contracts it offers, and which service owns a table, topic or bucket.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Repo relative path of the file you are working on, to learn which service it is in" },
        data: { type: "string", description: "A table, topic or bucket name such as 'orders', to learn which service owns it and whether this code may write it and read it" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "check_service_call",
    description:
      "Check one planned call to another service before you write it. Target is a service name, one of its client packages, a URL or address such as http://billing:8080, or an environment variable such as BILLING_URL. Returns whether the system map allows it, which client package to import, and if not, why and what to call instead.",
    inputSchema: {
      type: "object",
      properties: {
        from: { type: "string", description: "Repo relative path of the file that would make the call" },
        target: { type: "string", description: "A service name such as 'billing', or a client package such as '@acme/billing-client'" },
      },
      required: ["from", "target"],
      additionalProperties: false,
    },
  },
  {
    name: "check_change",
    description:
      "Check planned file changes against the architecture of the default branch before you finish. Pass the full new content of each changed file (null deletes it). Returns only the violations your change would introduce.",
    inputSchema: {
      type: "object",
      properties: {
        changes: {
          type: "array",
          minItems: 1,
          maxItems: MAX_CHANGES,
          items: {
            type: "object",
            properties: { path: { type: "string" }, content: { type: ["string", "null"] } },
            required: ["path", "content"],
            additionalProperties: false,
          },
        },
      },
      required: ["changes"],
      additionalProperties: false,
    },
  },
] as const;

/** A repo relative path as the CLI's tools take it: no leading "./" or "/", and no "..". */
export function cleanPath(p: unknown): string {
  if (typeof p !== "string" || !p || p.length > 1000 || /[\u0000-\u001f]/.test(p)) throw new ToolError("The path is not a repo relative path.");
  const parts = p.replace(/\\/g, "/").replace(/^\.?\//, "").split("/").filter((x) => x !== "" && x !== ".");
  if (!parts.length || parts.includes("..")) throw new ToolError("The path is not a repo relative path.");
  return parts.join("/");
}

export class ToolError extends Error {}

const cache = new Map<string, { at: number; ctx: ToolContext }>();

/** Count one download of a branch, within the token's and the repository's hourly caps. */
async function claimLoad(db: D1Database, tokenId: number, repoId: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO mcp_loads (token_id, repo_id) SELECT ?, ?
       WHERE (SELECT COUNT(*) FROM mcp_loads WHERE token_id = ? AND created_at > datetime('now', '-1 hour')) < ?
         AND (SELECT COUNT(*) FROM mcp_loads WHERE repo_id = ? AND created_at > datetime('now', '-1 hour')) < ?
       RETURNING id`,
    )
    .bind(tokenId, repoId, tokenId, MAX_LOADS_PER_TOKEN, repoId, MAX_LOADS_PER_REPO)
    .first<{ id: number }>();
  return row !== null;
}

/** What the tools need: the rules of the default branch, and for the checks, its code, read in memory. */
async function context(env: Env, token: ApiTokenRow, repo: RepoRow, withCode: boolean, now = Date.now()): Promise<ToolContext> {
  const org = await getOrg(env.DB, repo.org_id);
  if (!org) throw new ToolError("The repository is no longer on Voxium.");
  const gh = await getInstallationToken({ appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_PRIVATE_KEY }, org.installation_id);
  const sha = await getBranchSha(gh, repo.full_name, repo.default_branch);
  const key = `${repo.id}:${sha}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.ctx;
  if (!withCode) {
    const arch = parseArch(await getFileAtRef(gh, repo.full_name, ARCH_FILE_PATH, sha));
    if (!arch) throw new ToolError(`Voxium is not set up on ${repo.default_branch}, or its rules are invalid.`);
    return { arch, files: {}, baseline: [] };
  }
  if (!(await claimLoad(env.DB, token.id, repo.id))) throw new ToolError("That is as many checks against new code as can be run for now. Try again within the hour.");
  const branch = await readBranch(gh, repo.full_name, repo.default_branch);
  if (!branch) throw new ToolError(`${repo.full_name} is too large to read completely.`);
  const arch = parseArch(branch.protectedFiles[ARCH_FILE_PATH]);
  if (!arch) throw new ToolError(`Voxium is not set up on ${repo.default_branch}, or its rules are invalid.`);
  const ctx: ToolContext = { arch, files: branch.files, baseline: parseBaseline(branch.protectedFiles[BASELINE_FILE_PATH]) ?? [] };
  cache.set(key, { at: now, ctx });
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return ctx;
}

/** Forget what is held in memory. For tests. */
export const clearMcpCache = () => cache.clear();

/** Run one tool. Throws ToolError for what the caller got wrong or cannot have. */
export async function callTool(env: Env, token: ApiTokenRow, repo: RepoRow, name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "get_architecture":
      return getArchitectureSummary(await context(env, token, repo, false));
    case "get_rules_for_path":
      return getRulesForPath(await context(env, token, repo, false), cleanPath(args.path));
    case "check_import": {
      const from = cleanPath(args.from);
      if (typeof args.target !== "string" || !args.target || args.target.length > 500) throw new ToolError("The target is not a path or a package name.");
      const target = /^[./]|\//.test(args.target) && !args.target.startsWith("@") && !from.endsWith(".go") ? cleanPath(args.target) : args.target;
      return checkImport(await context(env, token, repo, true), from, target);
    }
    case "get_system_context":
      if (args.data !== undefined && (typeof args.data !== "string" || !args.data || args.data.length > 255)) throw new ToolError("data is the name of a table, topic or bucket.");
      return getSystemContext(await context(env, token, repo, false), args.path === undefined ? undefined : cleanPath(args.path), args.data as string | undefined);
    case "check_service_call": {
      if (typeof args.target !== "string" || !args.target || args.target.length > 300) throw new ToolError("The target is not a service name or a package name.");
      return checkServiceCall(await context(env, token, repo, false), cleanPath(args.from), args.target);
    }
    case "check_change": {
      const changes = args.changes;
      if (!Array.isArray(changes) || !changes.length || changes.length > MAX_CHANGES) throw new ToolError(`Pass 1 to ${MAX_CHANGES} changed files.`);
      let bytes = 0;
      const list = changes.map((c) => {
        const { path, content } = (c ?? {}) as { path?: unknown; content?: unknown };
        if (content !== null && typeof content !== "string") throw new ToolError("Each change needs content: the whole new file, or null to delete it.");
        bytes += typeof content === "string" ? content.length : 0;
        return { path: cleanPath(path), content };
      });
      if (bytes > MAX_CHANGE_BYTES) throw new ToolError(`The changes are larger than ${MAX_CHANGE_BYTES} characters. Check fewer files at a time.`);
      return checkChange(await context(env, token, repo, true), list);
    }
    default:
      throw new ToolError(`Unknown tool ${name.slice(0, 60)}.`);
  }
}
