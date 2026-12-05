import { MkFooter, MkNav } from "@/components/marketing";
import { SiteMotion } from "@/components/site-motion";
import "./(marketing)/marketing.css";

/** A page that does not exist, in the look of the public site. */
export default function NotFound() {
  return (
    <SiteMotion>
      <MkNav signedIn={false} />
      <main id="content">
        <section className="mk-page-hero">
          <div className="mk-glow" aria-hidden="true" />
          <div className="mk-grid-bg" aria-hidden="true" />
          <div className="mk-wrap">
            <p className="mk-eyebrow center">
              <span className="n">404</span>
            </p>
            <h1>This page is outside the architecture.</h1>
            <p className="mk-sub">The link may be old, or the page may have moved.</p>
            <div className="mk-actions center">
              <a className="mk-btn mk-btn-light" href="/">Back to Voxium</a>
            </div>
          </div>
        </section>
      </main>
      <MkFooter />
    </SiteMotion>
  );
}
