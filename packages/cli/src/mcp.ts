import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  changesWith,
  checkChange,
  checkImport,
  checkServiceCall,
  getSystemContext,
  createProposal,
  getArchitectureSummary,
  getRulesForPath,
  type ToolContext,
} from "@voxium/core";
import { gitHistory, loadArchitecture, loadBaseline, readProjectFiles, saveProposal } from "@voxium/core/node";
import { architectureOf } from "./coupling.js";
import { sessionLog } from "./agent-log.js";
import { VERSION } from "./version.js";

/** Read the project fresh on every call, so the agent always sees the current code and rules. */
function context(root: string): ToolContext {
  return { arch: loadArchitecture(root), files: readProjectFiles(root), baseline: loadBaseline(root) };
}

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function fail(err: unknown) {
  return { isError: true, content: [{ type: "text" as const, text: `Voxium error: ${(err as Error).message}` }] };
}

function guard<T>(fn: () => T) {
  try {
    return json(fn());
  } catch (err) {
    return fail(err);
  }
}

/** Repo relative posix path, never escaping the root. */
function cleanPath(p: string): string {
  const out: string[] = [];
  for (const seg of p.replace(/\\/g, "/").split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") throw new Error(`Path "${p}" must stay inside the project.`);
    out.push(seg);
  }
  return out.join("/");
}

export function createServer(root: string, env: NodeJS.ProcessEnv = process.env): McpServer {
  const server = new McpServer({ name: "voxium", version: VERSION });
  // Every tool call is noted for `voxium report`: which tool, never its arguments or answer.
  const note = sessionLog(root, env);
  const register = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  (server as unknown as { registerTool: (...args: unknown[]) => unknown }).registerTool = (name: unknown, config: unknown, handler: unknown) =>
    register(name, config, (...args: unknown[]) => {
      note(String(name));
      return (handler as (...a: unknown[]) => unknown)(...args);
    });

  server.registerTool(
    "get_architecture",
    {
      description:
        "Get the project's enforced architecture: layers top to bottom, modules and their paths, and every rule with its reason. Read this before planning a change that touches several modules.",
      inputSchema: {},
    },
    async () => guard(() => getArchitectureSummary(context(root))),
  );

  server.registerTool(
    "get_rules_for_path",
    {
      description:
        "Before editing or creating a file, ask which module it belongs to and what it may and may not import. Returns allowed modules, forbidden modules, banned packages, the entry files of modules it may import, the file name style and the modules a file like it belongs in, and applicable rules.",
      inputSchema: { path: z.string().describe("Repo relative path of the file you are about to edit or create") },
    },
    async ({ path }) => guard(() => getRulesForPath(context(root), cleanPath(path))),
  );

  server.registerTool(
    "check_import",
    {
      description:
        "Check one planned import before you write it. Target is a repo relative file path or a package name (a constant or required path for Ruby, a module for Swift, a package: address for Dart). Returns whether it is allowed, and if not, why and how to fix it, with the entry files to import instead when the target is internal to its module.",
      inputSchema: {
        from: z.string().describe("Repo relative path of the importing file"),
        target: z.string().describe("Repo relative path of the imported file, or a package name such as 'pg'"),
      },
    },
    async ({ from, target }) =>
      guard(() => checkImport(context(root), cleanPath(from), /^[.\/]|\//.test(target) && !target.startsWith("@") ? cleanPath(target) : target)),
  );

  server.registerTool(
    "get_system_context",
    {
      description:
        "Before calling another service, changing an API this repository offers or writing to a table, ask the organization's system map: which service a file is in, which services it may call and which client package to import for each, which it must not call, the contracts it offers with the services that use them, and which service owns a table, topic or bucket.",
      inputSchema: {
        path: z.string().optional().describe("Repo relative path of the file you are working on, to learn which service it is in"),
        data: z.string().optional().describe("A table, topic or bucket name such as 'orders', to learn which service owns it and whether this code may write it and read it"),
      },
    },
    async ({ path, data }) => guard(() => getSystemContext(context(root), path === undefined ? undefined : cleanPath(path), data === undefined ? undefined : data.slice(0, 255))),
  );

  server.registerTool(
    "check_service_call",
    {
      description:
        "Check one planned call to another service before you write it. Target is a service name, one of its client packages, a URL or address such as http://billing:8080, or an environment variable such as BILLING_URL. Returns whether the system map allows it, which client package to import when it does, and when it does not, why and which services this code may call instead.",
      inputSchema: {
        from: z.string().describe("Repo relative path of the file that would make the call"),
        target: z.string().describe("A service name such as 'billing', a client package such as '@acme/billing-client', a URL such as 'http://billing:8080' or a variable such as 'BILLING_URL'"),
      },
    },
    async ({ from, target }) => guard(() => checkServiceCall(context(root), cleanPath(from), target.slice(0, 300))),
  );

  server.registerTool(
    "get_change_coupling",
    {
      description:
        "Before you finish a change, ask which files usually change together with a file you changed, from the git history. A file that changed with it in most past commits, with no import between them, often needs the same change too: a shared format, a copy of the logic, a test or a migration.",
      inputSchema: {
        path: z.string().describe("Repo relative path of a file you are changing"),
        maxCommits: z.number().int().min(1).max(5000).optional().describe("How many recent commits to read, 500 by default"),
      },
    },
    async ({ path, maxCommits }) =>
      guard(() => {
        const file = cleanPath(path);
        const commits = gitHistory(root, { max: maxCommits });
        if (!commits.length) return { file, commits: 0, changesWith: [], note: "No git history to read here." };
        const { arch, graph } = architectureOf(root);
        return { ...changesWith(commits, file, graph, { ignore: arch.ignore }), read: commits.length };
      }),
  );

  server.registerTool(
    "check_change",
    {
      description:
        "Check planned file changes against the architecture before you finish. Pass the full new content of each changed file (content null means delete). Returns only the violations your change would introduce, and files whose code cannot be read to its end, which have to be fixed first.",
      inputSchema: {
        changes: z
          .array(
            z.object({
              path: z.string().describe("Repo relative path"),
              content: z.string().nullable().describe("Full new file content, or null to delete the file"),
            }),
          )
          .min(1),
      },
    },
    async ({ changes }) =>
      guard(() => checkChange(context(root), changes.map((c) => ({ path: cleanPath(c.path), content: c.content })))),
  );

  server.registerTool(
    "propose_architecture_change",
    {
      description:
        "Suggest a change to the architecture itself, for example a new module, a different layer order or an exception. You can suggest but cannot approve: the proposal is saved in voxium/proposals as pending, and once it is committed in a pull request a Team Leader decides on the Voxium platform. Do not edit voxium/architecture.json yourself.",
      inputSchema: {
        title: z.string().min(3).max(200),
        summary: z.string().describe("What should change"),
        rationale: z.string().describe("Why the current architecture blocks the work"),
        suggestedChange: z.string().optional().describe("Optional concrete suggestion in words"),
        architecture: z.record(z.string(), z.unknown()).optional().describe("Optional: the whole architecture as it should be, in the format of voxium/architecture.json"),
        exception: z
          .object({ rule: z.string(), file: z.string(), owner: z.string(), reason: z.string(), expires: z.string().describe("YYYY-MM-DD") })
          .optional()
          .describe("Optional: one exception to add, instead of a whole architecture"),
        acceptDebt: z.boolean().optional().describe("Accept as debt the violations the change would make new on the default branch"),
      },
    },
    async (input) =>
      guard(() => {
        const proposal = createProposal({ ...input, requestedBy: "agent" });
        const saved = saveProposal(root, proposal);
        return { saved: saved.path, ...proposal, id: saved.id };
      }),
  );

  return server;
}

export async function runMcp(root: string): Promise<void> {
  // Fail fast with a clear message if the project is not set up.
  loadArchitecture(root);
  const server = createServer(root);
  await server.connect(new StdioServerTransport());
}
