import { THEME_COOKIE, themeOf } from "./theme";

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The page that shows a new token or secret, once. It answers the form that made it, is not cached and has nothing in
 * the address bar, so it is in no history. Every part but the secret and the links is HTML that its caller escaped.
 */
export function shownOnce(req: Request, p: { title: string; secret: string; intro: string; keep: string; scope: string; back: string; backLabel: string }): Response {
  const theme = themeOf(new RegExp(`(?:^|;\\s*)${THEME_COOKIE}=([^;]*)`).exec(req.headers.get("cookie") ?? "")?.[1]);
  // The colour scheme the theme switch chose, or both so the device decides; light-dark() follows it.
  const scheme = theme === "system" ? "light dark" : theme;
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${p.title} · Voxium</title>
<meta name="color-scheme" content="${scheme}">
<style>:root{color-scheme:${scheme}}
body{font:15px/1.6 system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 20px;color:light-dark(#0b0b0a,#f3f2ef);background:light-dark(#f6f5f2,#070707)}
code{display:block;padding:12px 14px;background:light-dark(#fff,#151515);border:1px solid light-dark(#ddd,#333);border-radius:10px;font:13px ui-monospace,monospace;word-break:break-all;user-select:all}
a{color:inherit}</style></head><body>
<h1>${p.title}</h1>
<p>${p.intro}</p>
<code>${escapeHtml(p.secret)}</code>
<p><strong>Copy it now.</strong> ${p.keep}</p>
<p>${p.scope}</p>
<p><a href="${escapeHtml(p.back)}">${p.backLabel}</a></p>
</body></html>`;
  return new Response(page, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}
