import { getEnv } from "@/lib/env";
import { LEGAL } from "@/lib/legal";

export const dynamic = "force-dynamic";

/** Where to report a vulnerability, in the standard form (RFC 9116). */
export function GET() {
  const base = getEnv().APP_URL;
  const text = [
    `Contact: mailto:${LEGAL.securityEmail}`,
    "Expires: 2027-12-02T00:00:00.000Z",
    "Preferred-Languages: en",
    `Canonical: ${base}/.well-known/security.txt`,
    `Policy: ${base}/security#disclosure`,
    "",
  ].join("\n");
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
