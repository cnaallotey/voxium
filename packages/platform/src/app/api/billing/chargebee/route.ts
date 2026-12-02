import { NextResponse, type NextRequest } from "next/server";
import { syncSubscription } from "@/lib/billing";
import { chargebeeOn, webhookAuthorized } from "@/lib/chargebee";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

const MAX_BODY = 512 * 1024;

/**
 * Chargebee's webhook. The event only says which subscription changed: Voxium reads that subscription back from
 * Chargebee with its API key, so a forged or replayed event cannot give a plan, and events arriving out of order or
 * twice do no harm. An answer other than 2xx makes Chargebee send the event again.
 */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (!chargebeeOn(env) || !webhookAuthorized(req.headers.get("authorization"), env.CHARGEBEE_WEBHOOK_USER, env.CHARGEBEE_WEBHOOK_PASSWORD)) {
    return new NextResponse(null, { status: 401, headers: { "www-authenticate": 'Basic realm="voxium"' } });
  }
  const text = await req.text().catch(() => "");
  if (text.length > MAX_BODY) return new NextResponse(null, { status: 413 });
  let event: { event_type?: unknown; content?: { subscription?: { id?: unknown } } };
  try {
    event = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const subId = event.content?.subscription?.id;
  if (typeof subId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(subId)) return NextResponse.json({ ignored: true });
  try {
    const result = await syncSubscription(env, subId);
    return NextResponse.json({ synced: !!result });
  } catch (err) {
    console.error("chargebee webhook could not sync", String(event.event_type), subId, (err as Error).message);
    return new NextResponse(null, { status: 502 });
  }
}
