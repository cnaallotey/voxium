import { NextResponse, type NextRequest } from "next/server";
import { byteRange } from "@/lib/byte-range";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

/** The videos this route serves, from public/video. */
const FILES: Record<string, string> = { "voxium-explainer.mp4": "video/mp4" };

let cached: { name: string; bytes: ArrayBuffer } | null = null;

/** The whole file, read once from the static assets (in development, from the dev server's own public folder). */
async function load(req: NextRequest, name: string): Promise<ArrayBuffer | null> {
  if (cached?.name === name) return cached.bytes;
  const url = new URL(`/video/${name}`, req.url);
  const assets = (getEnv() as { ASSETS?: { fetch(u: URL | string): Promise<Response> } }).ASSETS;
  const res = assets ? await assets.fetch(url) : await fetch(url);
  if (!res.ok) return null;
  const bytes = await res.arrayBuffer();
  cached = { name, bytes };
  return bytes;
}

/**
 * The explainer video, with byte ranges. Safari and every iPhone browser play a video only from a server that answers
 * a Range request with 206 Partial Content, which the static assets do not.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const name = (await params).name;
  const type = FILES[name];
  if (!type) return new NextResponse(null, { status: 404 });
  const bytes = await load(req, name);
  if (!bytes) return new NextResponse(null, { status: 404 });
  const size = bytes.byteLength;
  const base = { "content-type": type, "accept-ranges": "bytes", "cache-control": "public, max-age=86400" };
  const asked = req.headers.get("range");
  if (!asked) return new NextResponse(bytes, { status: 200, headers: { ...base, "content-length": String(size) } });
  const range = byteRange(asked, size);
  if (!range) return new NextResponse(null, { status: 416, headers: { ...base, "content-range": `bytes */${size}` } });
  const part = bytes.slice(range.start, range.end + 1);
  return new NextResponse(part, {
    status: 206,
    headers: { ...base, "content-range": `bytes ${range.start}-${range.end}/${size}`, "content-length": String(part.byteLength) },
  });
}
