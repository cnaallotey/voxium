import Script from "next/script";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { personal } from "@/lib/session-access";
import { ringlineBootstrap, ringlineSignature, RINGLINE_SCRIPT, type RinglineIdentity } from "@/lib/ringline";

/**
 * Loads Ringline on every page of the live site (lib/ringline.ts). A signed-in person is named to it, with a signature
 * made here from RINGLINE_SECRET_KEY; without that key, or when signing fails, everyone stays anonymous. Development
 * loads nothing, so local visits never reach the live account.
 */
export async function Ringline() {
  if (process.env.NODE_ENV !== "production") return null;
  let identity: RinglineIdentity | null = null;
  try {
    const secret = getEnv().RINGLINE_SECRET_KEY;
    // Their conversations with support are their own, not their company's: without a sign-in of their own, no name.
    const user = secret ? personal(await currentUser()) : null;
    if (secret && user) {
      const id = String(user.id);
      identity = { id, name: user.name || user.login, signature: await ringlineSignature(secret, id) };
    }
  } catch {
    // No request context (such as at build time) or no database: Ringline still loads, anonymously.
  }
  return (
    <>
      <Script id="ringline" strategy="afterInteractive">
        {ringlineBootstrap(identity)}
      </Script>
      <Script src={RINGLINE_SCRIPT} strategy="afterInteractive" />
    </>
  );
}
