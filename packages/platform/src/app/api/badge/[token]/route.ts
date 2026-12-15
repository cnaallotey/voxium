import { getEnv } from "@/lib/env";
import { badgeSvg, healthOfBadge } from "@/lib/health-badge";

export const dynamic = "force-dynamic";

/** How long a README's image cache may keep a badge, and so how long one that was turned off may still show there. */
const CACHE_SECONDS = 300;

/**
 * A repository's score as a picture, for anyone who has the address. An address that never was, one that was turned off
 * and one that was replaced get the same answer, byte for byte, so that none tells there ever was a repository.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const health = token.endsWith(".svg") ? await healthOfBadge(getEnv().DB, token.slice(0, -4)) : null;
  return new Response(badgeSvg(health), {
    status: health ? 200 : 404,
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": `public, max-age=${CACHE_SECONDS}`,
      "content-security-policy": "default-src 'none'",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
    },
  });
}
