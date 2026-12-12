import type { Metadata } from "next";

export const SITE_NAME = "Voxium";
export const SITE_DESCRIPTION =
  "Architecture guardrails for teams that ship with coding agents: define your architecture once, give it to Claude Code, Cursor and Codex, and check every pull request on GitHub, GitLab and Bitbucket.";

/** Bump when public/og is redrawn, so link previews that cached the old picture fetch the new one. */
export const OG_VERSION = 2;

export type OgImage = "default" | "home" | "how-it-works" | "agents" | "pricing" | "security" | "docs";

/**
 * A page's metadata for search engines and link previews: its title, description, address, and the social image made
 * for it (public/og). Pages that are not for search, such as password resets, say so with index: false.
 */
export function pageMeta(o: { title: string; description: string; path: string; image?: OgImage; index?: boolean; type?: "website" | "article" }): Metadata {
  const title = o.title.startsWith(SITE_NAME) ? o.title : `${o.title} · ${SITE_NAME}`;
  const image = { url: `/og/${o.image ?? "default"}.png?v=${OG_VERSION}`, width: 1200, height: 630, alt: o.title };
  return {
    title,
    description: o.description,
    alternates: { canonical: o.path },
    openGraph: { type: o.type ?? "website", siteName: SITE_NAME, title, description: o.description, url: o.path, images: [image], locale: "en_US" },
    twitter: { card: "summary_large_image", title, description: o.description, images: [image.url] },
    ...(o.index === false ? { robots: { index: false, follow: false } } : {}),
  };
}
