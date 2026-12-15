import { NextResponse, type NextRequest } from "next/server";
import { line } from "@/lib/ai";
import { answerQuestion, ASK_COOKIE, ASK_SECONDS, MAX_QUESTION, MIN_QUESTION, sealAnswer } from "@/lib/ask";
import { askPath, isAskHost, openAsk, readRecords, sealFor } from "@/lib/ask-open";
import { getEnv } from "@/lib/env";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";

export const dynamic = "force-dynamic";

/** A form with one question, whatever it is written in. */
const MAX_BYTES = 8 * 1024;

/**
 * A question about a repository's architecture, from anyone who may open it right now. The answer goes back to their
 * browser in a sealed cookie for its page, so that neither it nor the question is stored or stands in an address.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ host: string; id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const { host, id } = await params;
  const open = isAskHost(host) ? await openAsk(host, id) : null;
  if (!open) return back("/dashboard", "Repository not found.");
  const page = askPath(open.place.host, open.id);
  const fields = await readForm(req, MAX_BYTES);
  if (!fields) return back(page, "The question was too long or not sent from Voxium.");
  const asked = (fields.find(([k]) => k === "question")?.[1] ?? "").trim();
  const question = line(asked, MAX_QUESTION);
  if (question.length < MIN_QUESTION || asked.length > MAX_QUESTION) return back(page, `Write a question of ${MIN_QUESTION} to ${MAX_QUESTION} characters.`);

  try {
    const records = await readRecords(open);
    if (!records) return back(page, "Voxium is not set up on the default branch, or its rules have a mistake.");
    const answer = await answerQuestion(env, { orgId: open.orgId, userId: open.userId }, question, records, open.place);
    const res = back(`${page}#answer`);
    res.cookies.set(ASK_COOKIE, await sealAnswer(env.SESSION_SECRET, sealFor(open, records), answer), {
      httpOnly: true,
      secure: env.APP_URL.startsWith("https://"),
      sameSite: "lax",
      path: page,
      maxAge: ASK_SECONDS,
    });
    return res;
  } catch (err) {
    console.error("voxium could not answer a question", open.name, (err as Error).message);
    return back(page, "The question could not be answered. Try again.");
  }
}
