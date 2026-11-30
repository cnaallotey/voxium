import { getEnv } from "@/lib/env";
import { Notice, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Landing page for the GitHub App manifest flow. It only shows the one time code and the next command. */
export default async function GithubAppCreated({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code } = await searchParams;
  const safe = code && /^[A-Za-z0-9_-]{8,128}$/.test(code) ? code : null;
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(getEnv().APP_URL);
  return (
    <>
      <PageHeader title="GitHub app created" lead="One last step turns the new app into working keys for Voxium." />
      {safe ? (
        <>
          <p>
            Run this command on your computer within one hour. The code works only once.
          </p>
          <pre>
            node packages/platform/github-app/convert-manifest.mjs {safe}
            {local ? " --dev-vars" : ""}
          </pre>
          <p className="muted">
            {local
              ? "It saves the keys in .dev.vars. Then restart Voxium and sign in."
              : "Then follow the steps it prints to save the keys, and install the app on a repository."}
          </p>
        </>
      ) : (
        <Notice tone="error">This link has no valid code. Create the app again from the setup page.</Notice>
      )}
    </>
  );
}
