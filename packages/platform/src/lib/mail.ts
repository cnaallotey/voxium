import type { Env } from "./env";

/**
 * Email, sent through Resend's HTTP API with RESEND_API_KEY from EMAIL_FROM. Plain text only, every header built here
 * from checked values. Without a key, a local Voxium (APP_URL on localhost) writes the message to its own log so that
 * sign-up can be tried; anywhere else nothing is sent and sending reports false.
 */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export async function sendMail(env: Env, mail: Mail): Promise<boolean> {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.APP_URL)) {
      console.log(`[voxium mail to ${mail.to}] ${mail.subject}\n${mail.text}`);
      return true;
    }
    console.error("voxium cannot send email: RESEND_API_KEY or EMAIL_FROM is not set");
    return false;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: `Voxium <${env.EMAIL_FROM}>`, to: [mail.to], subject: mail.subject, text: mail.text }),
      signal: AbortSignal.timeout(10_000),
      redirect: "manual",
    });
    if (!res.ok) console.error("voxium email not sent", res.status);
    return res.ok;
  } catch (err) {
    console.error("voxium email not sent", (err as Error).message);
    return false;
  }
}
