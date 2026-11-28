import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const config: NextConfig = {
  reactStrictMode: true,
  // A dev server can build into its own folder, so it does not touch the build that the local preview serves.
  distDir: process.env.VOXIUM_NEXT_DIST || ".next",
};

// `next dev` gets the same bindings as the Worker (the local D1 and the variables in .dev.vars), so signed-in pages render.
if (process.env.NODE_ENV === "development") void initOpenNextCloudflareForDev();

export default config;
