import type { NextRequest } from "next/server";
import { getUserByEmail, isEmail, issueToken, normalEmail, withinLimit } from "@/lib/accounts";
import { clientIp, toPage } from "@/lib/auth-routes";
import { getEnv } from "@/lib/env";
import { sendMail } from "@/lib/mail";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";

export const dynamic = "force-dynamic";

/** Send a link to set a new password, to an address with an account. The answer is the same either way. */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, "/forgot", { error: "That request did not come from Voxium." });
  const fields = await readForm(req);
  const email = normalEmail(fields?.find(([n]) => n === "email")?.[1] ?? "");
  if (!isEmail(email)) return toPage(env, "/forgot", { error: "Enter a valid email address." });
  if ((await withinLimit(env.DB, `forgot:email:${email}`, 3, 60)) && (await withinLimit(env.DB, `forgot:ip:${clientIp(req)}`, 20, 60))) {
    const user = await getUserByEmail(env.DB, email);
    if (user) {
      const token = await issueToken(env.DB, { purpose: "reset", email, user_id: user.id });
      await sendMail(env, {
        to: email,
        subject: "Set a new Voxium password",
        text: [
          "Set a new password for your Voxium account:",
          "",
          `${env.APP_URL}/reset?token=${token}`,
          "",
          "The link works once, within an hour, and signs you out everywhere else. If you did not ask for it, ignore this email.",
        ].join("\n"),
      });
    }
  }
  return toPage(env, "/check-email", { for: "reset" });
}
