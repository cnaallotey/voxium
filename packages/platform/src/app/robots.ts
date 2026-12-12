import type { MetadataRoute } from "next";
import { getEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

/** The public site is for search engines; the app, the API and the one-time pages are not. */
export default function robots(): MetadataRoute.Robots {
  const base = getEnv().APP_URL;
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/dashboard", "/onboarding", "/settings", "/repos/", "/orgs/", "/gitlab/", "/bitbucket/", "/invite", "/reset", "/check-email", "/forgot"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
