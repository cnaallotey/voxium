import type { ReactNode } from "react";
import { currentUser } from "@/lib/auth";
import { requestTheme } from "@/lib/theme";
import { MkFooter, MkNav } from "@/components/marketing";
import "./marketing.css";

/** The public site: light or dark, a floating navigation and a footer with the wordmark and the theme switch. */
export default async function MarketingLayout({ children }: { children: ReactNode }) {
  // A page must not fail because the header could not tell who is signed in.
  const user = await currentUser().catch(() => null);
  return (
    <div className="mk">
      <a className="mk-skip" href="#content">Skip to content</a>
      <MkNav signedIn={Boolean(user)} />
      <main id="content">{children}</main>
      <MkFooter theme={await requestTheme()} />
    </div>
  );
}
