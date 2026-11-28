import { NextResponse, type NextRequest } from "next/server";
import { MAX_REPORT_BYTES, parseReport, saveReport, tokenFromRequest } from "@/lib/api-tokens";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

const reply = (status: number, body: object) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/**
 * What coding agents did through the Voxium MCP server, sent by `voxium report` with a repository's token. It is only
 * ever counted: which tools each session called. Nothing here can read code, change rules or approve.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  const auth = await tokenFromRequest(env.DB, req);
  if (!auth) return reply(401, { error: "A valid Voxium token is needed, as Authorization: Bearer vxr_..." });
  if (auth.token.scope !== "report") return reply(403, { error: "This token cannot send reports." });
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_REPORT_BYTES) return reply(413, { error: `A report may be at most ${MAX_REPORT_BYTES / 1024} KB.` });
  // Read as a stream and stop at the limit, so that a body without a length cannot be read whole into memory.
  const text = await readCapped(req, MAX_REPORT_BYTES);
  if (text === null) return reply(413, { error: `A report may be at most ${MAX_REPORT_BYTES / 1024} KB.` });
  const parsed = parseReport(text);
  if (!parsed.ok) return reply(400, { error: parsed.error });
  const saved = await saveReport(env.DB, auth.token, parsed.report);
  if (saved === null) return reply(429, { error: "Too many sessions in the last hour. Send fewer, less often." });
  return reply(200, { accepted: saved });
}

async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}
