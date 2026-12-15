import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { orgTokenFromRequest, type Rate } from "@/lib/org-tokens";
import { answer, ApiError } from "@/lib/public-api";

export const dynamic = "force-dynamic";

const rateHeaders = (r: Rate) => ({ "x-ratelimit-limit": String(r.limit), "x-ratelimit-remaining": String(r.remaining), "x-ratelimit-reset": String(r.reset) });

function failed(err: ApiError, headers: Record<string, string> = {}): Response {
  return NextResponse.json({ error: { code: err.code, message: err.message } }, { status: err.status, headers: { "cache-control": "no-store", ...headers } });
}

/**
 * The public API, every endpoint of it: read only, with an organization's token as "Authorization: Bearer vxo_...".
 * One route, so that it adds little to the Worker. /api/v1/agent-report has its own, with a repository's token.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const env = getEnv();
  const now = new Date();
  let headers: Record<string, string> = {};
  try {
    const auth = await orgTokenFromRequest(env.DB, req, now);
    if (!auth.ok && auth.why === "invalid") {
      return failed(new ApiError("unauthorized", "A valid Voxium API token is needed, as Authorization: Bearer vxo_..."), { "www-authenticate": 'Bearer realm="voxium"' });
    }
    if (!auth.ok) {
      const wait = Math.max(1, auth.rate.reset - Math.floor(now.getTime() / 1000));
      return failed(new ApiError("rate_limited", `This token has made its ${auth.rate.limit} requests for this hour.`), { ...rateHeaders(auth.rate), "retry-after": String(wait) });
    }
    headers = rateHeaders(auth.rate);
    return NextResponse.json(await answer(env, auth.token, (await params).path, new URL(req.url).searchParams), { headers: { "cache-control": "no-store", ...headers } });
  } catch (err) {
    if (err instanceof ApiError) return failed(err, headers);
    console.error("api request failed", (err as Error).message);
    return failed(new ApiError("internal_error", "Voxium could not answer. Try again."), headers);
  }
}

const readOnly = () => failed(new ApiError("method_not_allowed", "The API only reads: use GET."), { allow: "GET" });
export { readOnly as POST, readOnly as PUT, readOnly as PATCH, readOnly as DELETE };
