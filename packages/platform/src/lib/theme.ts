import { cookies } from "next/headers";

/*
 * Light or dark: a person's choice, kept in a cookie so the server renders the right theme and nothing flashes. Without
 * one the device's setting decides. The cookie holds no personal data and is not needed for the site to work.
 */

export const THEME_COOKIE = "voxium_theme";
export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** A cookie's value as a theme; anything else is the device's setting. */
export const themeOf = (value: string | undefined): Theme => (value === "light" || value === "dark" ? value : "system");

/** The theme this request asked for. */
export async function requestTheme(): Promise<Theme> {
  try {
    return themeOf((await cookies()).get(THEME_COOKIE)?.value);
  } catch {
    // Outside a request, such as at build time.
    return "system";
  }
}
