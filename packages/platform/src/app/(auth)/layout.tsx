import type { ReactNode } from "react";
import { Mark } from "@/components/mark";
import "../(marketing)/marketing.css";

/**
 * The sign-in pages: the site's look without its navigation and footer, so nothing pulls away from signing in. The
 * mark in the corner leads home.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mk mk-auth-shell">
      <a href="/" className="mk-logo mk-auth-home" aria-label="Voxium home">
        <Mark size={20} />
        <span>Voxium</span>
      </a>
      <main id="content">{children}</main>
    </div>
  );
}
