import { NextResponse, type NextRequest } from "next/server";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { EMAIL, setDigestEmail, verifiedEmail } from "@/lib/notify";
import { fromThisSite } from "@/lib/same-origin";
import { ONLY_SSO, personal } from "@/lib/session-access";
import { readForm } from "@/lib/setup";

export const dynamic = "force-dynamic";

/** The weekly digest on or off. It goes only to your account's own verified address, and that is only used for it here. */
export async function POST(req: NextRequest) {
  const env = getEnv();
  const back = (error?: string) => {
    const url = new URL("/settings#notifications", env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("That request did not come from Voxium.");
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL("/api/auth/login", env.APP_URL), 303);
  if (!personal(user)) return back(ONLY_SSO);
  const fields = await readForm(req);
  if (!fields) return back("The form was too large or not sent from Voxium.");
  const text = (k: string) => fields.find(([name]) => name === k)?.[1] ?? "";
  if (text("action") === "stop") {
    await setDigestEmail(env.DB, user.id, null);
    return back();
  }
  // Only to the account's own verified address: a digest holds what private repositories contain.
  const own = await verifiedEmail(env.DB, user.id);
  if (!own) return back("Verify your account's email address first: the weekly email goes only to it.");
  const email = text("email").trim() || own;
  if (email.length > 254 || !EMAIL.test(email)) return back("That does not look like an email address.");
  if (email.toLowerCase() !== own.toLowerCase()) return back("The weekly email goes only to your account's verified address. Change that address first to use another.");
  await setDigestEmail(env.DB, user.id, own);
  return back();
}
