/*
 * The first paint of the public site, before any script of the page has loaded. What the opening animation brings in
 * starts out of sight, so the finished page never flashes before it plays; the site's motion takes over from these rules
 * as soon as it runs, and they lift on their own after a few seconds in case it never does. Nothing is hidden when the
 * person asked for reduced motion. No imports: the root layout inlines this into <head>.
 */

/** What the opening animation brings in, under `.mk`. */
export const ENTRANCE = [
  ".mk-hero-top",
  ".mk-hero .mk-display",
  ".mk-hero-side .mk-sub",
  ".mk-hero-side .mk-actions",
  ".mk-hero-after .mk-logos",
  ".mk-page-hero h1",
  ".mk-page-hero .mk-sub",
  ".mk-page-hero-side > *",
];

export const PRELUDE_ID = "mk-prelude";

const css = `${ENTRANCE.map((s) => `.mk ${s}`).join(",")}{opacity:0}`;

/** The inline script: adds the hiding rules, then removes them after 3s at the latest. */
export const PRELUDE = `(function(){try{if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;var s=document.createElement("style");s.id=${JSON.stringify(PRELUDE_ID)};s.textContent=${JSON.stringify(css)};document.head.appendChild(s);setTimeout(function(){s.remove()},3000)}catch(e){}})()`;
