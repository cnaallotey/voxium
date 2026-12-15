import { b64urlEncode } from "./crypto";
import type { D1Database } from "./d1";
import { bandOf, type Health } from "./health";
import { repoHealth } from "./health-store";

/**
 * The README badge: a picture of a repository's score at an address nobody can guess. Off until an Owner or Team Leader
 * turns it on, and gone at once when they turn it off. It shows the number and nothing else of the repository.
 */

const TOKEN = /^[A-Za-z0-9_-]{32}$/;

/** 192 random bits. */
const newToken = () => b64urlEncode(crypto.getRandomValues(new Uint8Array(24)));

export const badgePath = (token: string) => `/api/badge/${token}.svg`;

export interface BadgeRow {
  token: string;
  created_at: string;
}

/** A repository's badge, or null when it is off. One turned on under another organization is off. */
export async function getBadge(db: D1Database, repoId: number): Promise<BadgeRow | null> {
  return db
    .prepare("SELECT b.token, b.created_at FROM score_badges b JOIN repos r ON r.id = b.repo_id AND r.org_id = b.org_id WHERE b.repo_id = ?")
    .bind(repoId)
    .first<BadgeRow>();
}

/** Turn a repository's badge on, always at a new address: one that was on before answers no more. */
export async function turnBadgeOn(db: D1Database, repoId: number, orgId: number, userId: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO score_badges (repo_id, org_id, token, created_by) VALUES (?, ?, ?, ?)
       ON CONFLICT (repo_id) DO UPDATE SET org_id = excluded.org_id, token = excluded.token, created_by = excluded.created_by, created_at = datetime('now')`,
    )
    .bind(repoId, orgId, newToken(), userId)
    .run();
}

export async function turnBadgeOff(db: D1Database, repoId: number): Promise<void> {
  await db.prepare("DELETE FROM score_badges WHERE repo_id = ?").bind(repoId).run();
}

/** The health behind a badge's address, or null for one that never was, was turned off or was replaced. */
export async function healthOfBadge(db: D1Database, token: string, now = new Date()): Promise<Health | null> {
  if (!TOKEN.test(token)) return null;
  const row = await db
    .prepare("SELECT b.repo_id FROM score_badges b JOIN repos r ON r.id = b.repo_id AND r.org_id = b.org_id WHERE b.token = ?")
    .bind(token)
    .first<{ repo_id: number }>();
  return row ? ((await repoHealth(db, [row.repo_id], now)).get(row.repo_id)?.health ?? null) : null;
}

/** White on each of these passes 4.5:1. */
const COLOR = { good: "#1a7f37", fair: "#9a6700", poor: "#cf222e", none: "#59636e" };

/** The badge as SVG: fixed words and a number, so that nothing has to be escaped. Null is an address that shows nothing. */
export function badgeSvg(health: Health | null): string {
  const label = "architecture health";
  const value = !health ? "not available" : health.ok ? `${health.score}/100` : "no score yet";
  const color = health?.ok ? COLOR[bandOf(health.score)] : COLOR.none;
  // Set to these widths with textLength, as each reader's fonts differ.
  const lw = label.length * 6;
  const vw = value.length * 6.2;
  const left = lw + 12;
  const width = Math.round(left + vw + 12);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${label}: ${value}">`,
    `<title>${label}: ${value}</title>`,
    `<clipPath id="r"><rect width="${width}" height="20" rx="4"/></clipPath>`,
    `<g clip-path="url(#r)"><rect width="${left}" height="20" fill="#24292f"/><rect x="${left}" width="${width - left}" height="20" fill="${color}"/></g>`,
    `<g fill="#fff" font-family="Verdana,DejaVu Sans,Geneva,sans-serif" font-size="11">`,
    `<text x="6" y="14" textLength="${lw}">${label}</text>`,
    `<text x="${left + 6}" y="14" textLength="${vw.toFixed(1)}">${value}</text>`,
    `</g></svg>`,
  ].join("");
}
