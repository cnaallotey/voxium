import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { FeltScene } from "@/components/felt";
import type { CastName } from "@/components/felt-kit";
import { Mark } from "@/components/mark";
import type { OgImage } from "@/lib/seo";
import "./og-card.css";

/*
 * The social image of each page (public/og/<key>.png), drawn from the site's own pieces: the page's headline on a sheet
 * and its jungle felt scene underneath. scripts/social-images.py photographs this at 1200 x 630 from the dev server.
 * It exists in development only; the live site answers 404.
 */

type Card = { label: string; title: string; soft: string; scene: string; cast: CastName[] };

const CARDS: Record<OgImage, Card> = {
  default: {
    label: "Architecture guardrails",
    title: "Architecture guardrails",
    soft: "for coding agents.",
    scene: "hero",
    cast: ["tag", "bit", "vox", "loop", "note"],
  },
  home: { label: "Architecture guardrails", title: "Agents write.", soft: "Rules hold.", scene: "hero", cast: ["tag", "bit", "vox", "loop", "note"] },
  "how-it-works": {
    label: "How it works",
    title: "Define once. Feed every agent.",
    soft: "Enforce on every change.",
    scene: "how",
    cast: ["tag", "bit", "vox", "loop", "note"],
  },
  agents: { label: "For agents", title: "Give agents the rules", soft: "before they write.", scene: "agents", cast: ["note", "bit", "vox", "loop", "tag"] },
  security: {
    label: "Security",
    title: "Read what it needs. Keep only results.",
    soft: "Write only through pull requests.",
    scene: "security",
    cast: ["bit", "tag", "vox", "loop"],
  },
  pricing: { label: "Pricing", title: "Free on one repository.", soft: "Plans for every team.", scene: "pricing", cast: ["loop", "tag", "vox", "bit"] },
  docs: { label: "Docs", title: "Voxium docs.", soft: "Setup, rules, agents and CI.", scene: "docs", cast: ["note", "bit", "vox", "loop"] },
};

/* Short headlines are set large; long ones smaller, so each stays clear of the scene. */
const size = (c: Card) => {
  const n = Math.max(c.title.length, c.soft.length);
  return n <= 16 ? 108 : n <= 24 ? 92 : n <= 32 ? 76 : 62;
};

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function OgCard({ params }: { params: Promise<{ key: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { key } = await params;
  const card = CARDS[key as OgImage];
  if (!card) notFound();
  return (
    <div className="og-card">
      <div className="og-top">
        <span className="og-brand">
          <Mark size={38} />
          Voxium
        </span>
        <span className="og-label">{card.label}</span>
      </div>
      <h1 className="og-title" style={{ ["--og-size" as string]: `${size(card)}px` }}>
        {card.title} <span>{card.soft}</span>
      </h1>
      <FeltScene name={card.scene} set="jungle" cast={card.cast} className="og-scene" />
    </div>
  );
}
