import { NextResponse, type NextRequest } from "next/server";
import { tokenFromRequest } from "@/lib/api-tokens";
import { getEnv } from "@/lib/env";
import { callTool, PROTOCOL_VERSIONS, ToolError, TOOLS } from "@/lib/hosted-mcp";

export const dynamic = "force-dynamic";

const MAX_BODY = 512 * 1024;
const INSTRUCTIONS =
  "Voxium enforces this repository's architecture. Before editing a file call get_rules_for_path; before adding an import call check_import; before finishing call check_change with the full new content of each changed file. To change the rules, propose it in a pull request: you cannot approve a change.";

type Id = string | number | null;
const reply = (id: Id, result: unknown) => NextResponse.json({ jsonrpc: "2.0", id, result }, { headers: { "cache-control": "no-store" } });
const fail = (id: Id, code: number, message: string, status = 200) =>
  NextResponse.json({ jsonrpc: "2.0", id, error: { code, message } }, { status, headers: { "cache-control": "no-store" } });

/**
 * The hosted MCP server, over the Streamable HTTP transport with plain JSON answers: one JSON-RPC request a POST, with a
 * repository token that allows it as "Authorization: Bearer vxr_...". Cookies are never read, and a request from a web
 * page of another site is refused.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(env.APP_URL).origin) return fail(null, -32600, "Requests from web pages of other sites are not accepted.", 403);
  const auth = await tokenFromRequest(env.DB, req);
  if (!auth) {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "A Voxium repository token is needed, as Authorization: Bearer vxr_..." } },
      { status: 401, headers: { "www-authenticate": 'Bearer realm="voxium"' } },
    );
  }
  if (auth.token.mcp !== 1) return fail(null, -32001, "This token is not allowed to use the MCP server. Create one with that box ticked in the repository's settings.", 403);
  const text = await req.text();
  if (text.length > MAX_BODY) return fail(null, -32600, "The request is too large.", 413);
  let msg: { jsonrpc?: unknown; id?: Id; method?: unknown; params?: Record<string, unknown> };
  try {
    msg = JSON.parse(text);
  } catch {
    return fail(null, -32700, "The request is not JSON.", 400);
  }
  if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return fail(null, -32600, "Send one JSON-RPC 2.0 request.", 400);
  const id: Id = typeof msg.id === "string" || typeof msg.id === "number" ? msg.id : null;
  // A notification gets no answer.
  if (msg.id === undefined) return new NextResponse(null, { status: 202 });
  const params = msg.params && typeof msg.params === "object" ? msg.params : {};

  switch (msg.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return reply(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "voxium", version: "0.0.1" },
        instructions: `${INSTRUCTIONS} This server answers for ${auth.repo.full_name}, branch ${auth.repo.default_branch}.`,
      });
    }
    case "ping":
      return reply(id, {});
    case "tools/list":
      return reply(id, { tools: TOOLS });
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? (params.arguments as Record<string, unknown>) : {};
      try {
        const result = await callTool(env, auth.token, auth.repo, name, args);
        return reply(id, { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result });
      } catch (err) {
        if (err instanceof ToolError) return reply(id, { content: [{ type: "text", text: err.message }], isError: true });
        console.error("hosted mcp tool failed", auth.repo.full_name, name, (err as Error).message);
        return reply(id, { content: [{ type: "text", text: "Voxium could not answer. Try again." }], isError: true });
      }
    }
    default:
      return fail(id, -32601, `Unknown method ${String(msg.method).slice(0, 60)}.`);
  }
}

export async function GET() {
  return new NextResponse(null, { status: 405, headers: { allow: "POST" } });
}
