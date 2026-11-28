import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

// The header shows who is signed in, so every route, the built in 404 page too, is rendered for its request.
export const dynamic = "force-dynamic";

export const metadata = {
  title: "Voxium",
  description: "Keep developers and coding agents inside your architecture.",
};

// Downloaded at build time and served from Voxium itself, so a page view never reaches Google.
const sans = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });

/** The document only. The marketing site and the app each bring their own header and footer, in their route groups. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
