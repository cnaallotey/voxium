import { MAX_DRAFT_FILE_BYTES, wantForDraft, type DraftEvidence, type RepoSnapshot } from "@voxium/core";
import { fetchTarball } from "./github";
import { readTarGz } from "./tar";

/** The most repositories one draft reads: each is one archive, and a request may only make so many. */
export const MAX_DRAFT_REPOS = 20;
const MAX_PATHS = 50_000;
const MAX_KEPT = 8_000_000;
const AT_ONCE = 4;

/**
 * Each repository's default branch as a draft reads it: every path, and the files the draft wants, from one archive.
 * A repository that cannot be read is said in the evidence and left out; it never stops the others.
 */
export async function readForDraft(token: string, repos: Array<{ full_name: string; default_branch: string }>): Promise<{ snapshots: RepoSnapshot[]; problems: DraftEvidence[] }> {
  const snapshots: RepoSnapshot[] = [];
  const problems: DraftEvidence[] = [];
  const queue = [...repos];
  const work = async () => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      const paths: string[] = [];
      try {
        // Every regular file passes the extra filter first, which only lists it, so listing costs no request of its own.
        const list = { want: (p: string) => (paths.length < MAX_PATHS && paths.push(p), false), maxFileBytes: 0, into: {} };
        const files = await readTarGz(await fetchTarball(token, r.full_name, r.default_branch), { want: wantForDraft, maxFileBytes: MAX_DRAFT_FILE_BYTES, maxKeptBytes: MAX_KEPT, extra: list });
        snapshots.push({ repo: r.full_name, paths, files });
      } catch (err) {
        console.error("system draft could not read", r.full_name, (err as Error).message);
        problems.push({ repo: r.full_name, text: "This repository could not be read, so nothing was drafted from it.", confidence: "medium" });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, repos.length) }, work));
  // The same order however the reads finished, so the same repositories give the same draft.
  snapshots.sort((a, b) => (a.repo < b.repo ? -1 : 1));
  return { snapshots, problems };
}
