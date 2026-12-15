import { NextResponse, type NextRequest } from "next/server";
import { hookSignatureMatches, parseEvent } from "@/lib/bitbucket";
import { runBitbucketPrCheck } from "@/lib/bitbucket-job";
import { ensurePushHook, runBitbucketPush } from "@/lib/bitbucket-snapshot";
import { checkedAlready, getBitbucketRepo, recordBitbucketApproval, removeBitbucketApproval } from "@/lib/bitbucket-store";
import { getEnv, waitUntil } from "@/lib/env";
import { openText } from "@/lib/notify";

export const dynamic = "force-dynamic";

const MAX_BODY = 2 * 1024 * 1024;

/**
 * A connected Bitbucket repository's webhook. Bitbucket signs each delivery with the secret Voxium gave it, as
 * X-Hub-Signature; anything unsigned or signed otherwise is answered as if there were nothing here. The work runs after
 * the answer, as Bitbucket expects one within seconds.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ rid: string }> }) {
  const env = getEnv();
  const nothing = () => new NextResponse(null, { status: 404 });
  const id = (await params).rid;
  if (!/^\d{1,10}$/.test(id)) return nothing();
  const repo = await getBitbucketRepo(env.DB, Number(id));
  if (!repo) return nothing();
  const text = await req.text();
  if (text.length > MAX_BODY) return new NextResponse(null, { status: 413 });
  const secret = await openText(env.SESSION_SECRET, repo.hook_secret_enc, "bitbucket-hook");
  if (!secret || !(await hookSignatureMatches(secret, text, req.headers.get("x-hub-signature")))) return nothing();
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const ev = parseEvent(req.headers.get("x-event-key"), payload);
  // An event about another repository, signed with this one's secret, changes nothing.
  if (ev.kind === "ignored" || ev.repoUuid !== repo.repo_uuid) return NextResponse.json({ ok: true });

  if (ev.kind === "push") {
    // Any branch: the main branch may have been changed on Bitbucket since it was saved, so the job asks first.
    waitUntil(runBitbucketPush(env, repo, ev.branches).catch((err) => console.error("voxium bitbucket snapshot failed", repo.full_name, (err as Error).message)));
    return NextResponse.json({ ok: true });
  }

  if (ev.kind === "approval") {
    // Counted for the commit the pull request had when it was approved, and only once a check confirms the approver.
    if (ev.approved) {
      if (ev.user.type !== "user") return NextResponse.json({ ok: true });
      await recordBitbucketApproval(env.DB, { bb_repo_id: repo.id, pr_id: ev.prId, head_sha: ev.head, user_uuid: ev.user.uuid, username: ev.user.name });
    } else {
      await removeBitbucketApproval(env.DB, repo.id, ev.prId, ev.user.uuid);
    }
  } else if (ev.action === "updated" && (await checkedAlready(env.DB, repo.id, ev.prId, ev.head, ev.target))) {
    // An edit of the title or description: the same commit into the same branch has its verdict already.
    return NextResponse.json({ ok: true });
  }
  waitUntil(
    runBitbucketPrCheck(env, repo, { prId: ev.prId })
      .catch((err) => console.error("voxium bitbucket check failed", repo.full_name, (err as Error).message))
      // A webhook made before Voxium analysed main branches does not report pushes yet.
      .then(() => ensurePushHook(env, repo)),
  );
  return NextResponse.json({ ok: true });
}
