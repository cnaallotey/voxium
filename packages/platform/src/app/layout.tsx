import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { getEnv } from "@/lib/env";
import { OG_VERSION, SITE_DESCRIPTION, SITE_NAME } from "@/lib/seo";
import { PRELUDE } from "@/lib/motion-prelude";
import { requestTheme } from "@/lib/theme";
import { Ringline } from "@/components/ringline";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

// The header shows who is signed in, so every route, the built in 404 page too, is rendered for its request.
export const dynamic = "force-dynamic";

/** The site's address for every absolute link a crawler reads (images, canonical URLs), from APP_URL. */
export async function generateMetadata(): Promise<Metadata> {
  let base = "http://localhost:3000";
  try {
    base = getEnv().APP_URL || base;
  } catch {
    // Outside the Workers runtime, such as at build time: the local address will do.
  }
  return {
    metadataBase: new URL(base),
    title: { default: `${SITE_NAME}: architecture guardrails for coding agents`, template: `%s` },
    description: SITE_DESCRIPTION,
    applicationName: SITE_NAME,
    openGraph: { type: "website", siteName: SITE_NAME, images: [{ url: `/og/default.png?v=${OG_VERSION}`, width: 1200, height: 630, alt: SITE_NAME }] },
    twitter: { card: "summary_large_image", images: [`/og/default.png?v=${OG_VERSION}`] },
    icons: {
      icon: [
        { url: "/icon.svg", type: "image/svg+xml" },
        { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      ],
      shortcut: "/favicon.ico",
      apple: [{ url: "/apple-icon.png", sizes: "180x180" }],
    },
    manifest: "/manifest.webmanifest",
    // Proves to Google that the owner of the Google Cloud project behind "Sign in with Google" owns this site.
    verification: { google: "rEt7rTy_VZkMOE79FJGp07ykyXYvQuhvlcccr7L4FFk" },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f5f2" },
    { media: "(prefers-color-scheme: dark)", color: "#070707" },
  ],
  colorScheme: "light dark",
};

// Downloaded at build time and served from Voxium itself, so a page view never reaches Google.
const sans = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

/**
 * The document only. The marketing site and the app each bring their own header and footer, in their route groups. A
 * chosen theme is set on <html>; without one, the device's setting decides. The switch changes the attribute in the page,
 * so React is told not to mind it.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = await requestTheme();
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} data-theme={theme === "system" ? undefined : theme} suppressHydrationWarning>
      <head>
        {/* Hides what the public site's opening brings in until it plays; see lib/motion-prelude. */}
        <script dangerouslySetInnerHTML={{ __html: PRELUDE }} />
      </head>
      <body>
        {children}
        <Ringline />
      </body>
    </html>
  );
}
