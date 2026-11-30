import { pageMeta } from "@/lib/seo";
import { notFound } from "next/navigation";
import { DocsShell } from "@/components/docs-shell";
import { GUIDES, guideBySlug } from "@/components/docs";

// The header shows who is signed in, so every page is rendered for its request.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const guide = guideBySlug((await params).slug);
  return guide
    ? pageMeta({ title: `${guide.title} · Docs`, description: guide.summary, path: `/docs/${guide.slug}`, image: "docs", type: "article" })
    : pageMeta({ title: "Docs", description: "Voxium docs.", path: "/docs", image: "docs", index: false });
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const guide = guideBySlug((await params).slug);
  if (!guide) notFound();
  const at = GUIDES.indexOf(guide);
  const prev = GUIDES[at - 1];
  const next = GUIDES[at + 1];
  return (
    <DocsShell current={guide.slug}>
      <article className="doc-article">
        <header className="doc-head">
          <p className="doc-crumbs">
            <a href="/docs">Docs</a> / {guide.group}
          </p>
          <h1>{guide.title}</h1>
          <p className="lead">{guide.summary}</p>
        </header>
        <nav className="doc-toc" aria-label="On this page">
          <strong>On this page</strong>
          <ol>
            {guide.sections.map(([id, heading]) => (
              <li key={id}>
                <a href={`#${id}`}>{heading}</a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="doc-body">{guide.body}</div>
        <nav className="doc-pager" aria-label="More guides">
          {prev ? (
            <a href={`/docs/${prev.slug}`} rel="prev">
              <span>Previous</span>
              {prev.title}
            </a>
          ) : (
            <span />
          )}
          {next && (
            <a href={`/docs/${next.slug}`} rel="next" className="next">
              <span>Next</span>
              {next.title}
            </a>
          )}
        </nav>
      </article>
    </DocsShell>
  );
}
