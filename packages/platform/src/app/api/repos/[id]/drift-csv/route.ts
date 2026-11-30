import { NextResponse, type NextRequest } from "next/server";
import { csvCell } from "@/lib/audit-export";
import { openRepo } from "@/lib/open-repo";
import { listSnapshots } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * The drift history of a repository as CSV, newest first: one row an analysis of the default branch, with its counts.
 * For anyone who can open the repository, as its drift page is. Counts only, no file names.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const open = await openRepo((await params).id);
  if (!open) return new NextResponse("Repository not found.", { status: 404 });
  const { env, repo } = open;
  const rows = await listSnapshots(env.DB, repo.id);
  const lines = [["analysed_at", "commit", "complete", "new_violations", "accepted_debt", "excepted", "warnings"].map(csvCell).join(",")];
  for (const r of rows) {
    // An incomplete analysis could not read some code, so its counts say nothing and are left empty.
    const n = (v: number) => (r.complete === 1 ? v : null);
    lines.push([r.created_at, r.commit_sha, r.complete === 1 ? "yes" : "no", n(r.new_count), n(r.baseline_count), n(r.excepted_count), n(r.warn_count)].map(csvCell).join(","));
  }
  const name = `${repo.full_name.replace(/[^A-Za-z0-9._-]+/g, "-")}-drift.csv`;
  return new NextResponse(`${lines.join("\r\n")}\r\n`, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
