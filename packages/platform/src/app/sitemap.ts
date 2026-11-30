import type { MetadataRoute } from "next";
import { GUIDES } from "@/components/docs";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

/** Every public page: the site, the docs and the legal pages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = getEnv().APP_URL;
  const page = (path: string, priority: number, changeFrequency: "weekly" | "monthly" | "yearly" = "monthly") => ({ url: `${base}${path}`, priority, changeFrequency });
  return [
    page("/", 1, "weekly"),
    page("/how-it-works", 0.9),
    page("/agents", 0.9),
    page("/pricing", 0.8),
    page("/security", 0.7),
    page("/docs", 0.8, "weekly"),
    ...GUIDES.map((g) => page(`/docs/${g.slug}`, 0.7, "weekly")),
    page("/signup", 0.6),
    page("/signin", 0.3, "yearly"),
    page("/legal/privacy", 0.2, "yearly"),
    page("/legal/terms", 0.2, "yearly"),
    page("/legal/cookies", 0.1, "yearly"),
  ];
}
