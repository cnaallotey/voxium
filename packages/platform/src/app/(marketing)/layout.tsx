import type { ReactNode } from "react";
import { currentUser } from "@/lib/auth";
import { requestTheme } from "@/lib/theme";
import { MkFooter, MkNav } from "@/components/marketing";
import { SiteMotion } from "@/components/site-motion";
import "./marketing.css";
import "./editorial.css";
import "./sheets.css";
import "./desktop.css";
import "./menu.css";
import "./iso.css";
import "./jungle.css";
import "./jungle-felt.css";
import "./rhythm.css";

/** The public site: light or dark, rounded sheets in a grey frame under a navigation tab, and a footer with the name in dots and the theme switch. */
export default async function MarketingLayout({ children }: { children: ReactNode }) {
  // A page must not fail because the header could not tell who is signed in.
  const user = await currentUser().catch(() => null);
  return (
    <SiteMotion>
      <a className="mk-skip" href="#content">Skip to content</a>
      <MkNav signedIn={Boolean(user)} />
      <main id="content">{children}</main>
      <MkFooter theme={await requestTheme()} />
    </SiteMotion>
  );
}
