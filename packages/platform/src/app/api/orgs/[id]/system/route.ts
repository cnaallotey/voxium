import { draftSystemMap, systemMapErrors } from "@voxium/core";
import { NextResponse, type NextRequest } from "next/server";
import { needPlan } from "@/lib/billing";
import { getEnv } from "@/lib/env";
import { isWorkspace, openManagedOrg } from "@/lib/open-org";
import { cleanNote, MAX_NOTE } from "@/lib/org-rules";
import { fromThisSite } from "@/lib/same-origin";
import { readForm } from "@/lib/setup";
import { audit, deleteSystemDraft, getSystemDraft, latestSystemMap, listReposForUser, orgRepoNames, saveSystemDraft, saveSystemMap } from "@/lib/store";
import { mapOf, readSentMap, systemDraftHash } from "@/lib/system-map";
import { MAX_DRAFT_REPOS, readForDraft } from "@/lib/system-draft-job";

export const dynamic = "force-dynamic";

/**
 * Preview the next version of an organization's system map, or save it. For Owners and Team Leaders whose standing
 * GitHub confirms now. Saving changes no repository: each takes its part through its own pull request.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const env = getEnv();
  const back = (path: string, error?: string) => {
    const url = new URL(path, env.APP_URL);
    if (error) url.searchParams.set("error", error);
    return NextResponse.redirect(url, 303);
  };
  if (!fromThisSite(req, env.APP_URL)) return back("/dashboard", "That request did not come from Voxium.");
  const open = await openManagedOrg((await params).id);
  if (!open) return back("/dashboard", "Organization not found.");
  const { user, org } = open;
  const page = `/orgs/${org.id}/system`;
  const fields = await readForm(req);
  if (!fields) return back(page, "The form was too large or not sent from Voxium.");
  const value = (k: string) => fields.find(([name]) => name === k)?.[1];
  const current = await latestSystemMap(env.DB, org.id);
  const version = current?.version ?? 0;
  // Changing a map the organization has already is never stopped; starting one needs the Organization plan.
  if (!current && value("action") !== "discard") {
    const why = await needPlan(env, org.id, "org", "The system map");
    if (why) return back(page, why);
  }

  if (value("action") === "check") {
    // The page was made from the draft when there was one on this version, else from the newest version.
    const draft = await getSystemDraft(env.DB, org.id);
    const base = draft && draft.based_on === version ? mapOf(draft) : mapOf(current);
    if (current && !base) return back(page, "The saved map cannot be read. Ask Voxium support.");
    const visible = new Map((await listReposForUser(env.DB, user.id, org.id)).map((r) => [r.full_name.toLowerCase(), r.full_name]));
    const parsed = readSentMap(value("map"), base, visible);
    if (!parsed.ok) return back(page, parsed.errors.join(" ").slice(0, 900));
    const note = cleanNote(value("note"));
    if (!note) return back(page, `Write why, in one line of 3 to ${MAX_NOTE} characters.`);
    // Editing a drafted map keeps why it was drafted, for whoever reviews it next.
    const evidence = draft && draft.based_on === version ? (draft.evidence_json ?? null) : null;
    await saveSystemDraft(env.DB, { org_id: org.id, based_on: version, map_json: parsed.text, note, user_id: user.id, evidence_json: evidence });
    return back(`${page}#preview`);
  }
  if (value("action") === "save") {
    const draft = await getSystemDraft(env.DB, org.id);
    if (!draft) return back(page, "Preview the map first.");
    if (String(draft.based_on) !== value("based_on") || (await systemDraftHash(draft)) !== value("draft")) return back(page, "The draft changed since you previewed it. Look at it again.");
    if (draft.based_on !== version) return back(page, `Version ${version} was saved since this draft was made. Preview the map again on top of it.`);
    const map = mapOf(draft);
    if (!map) return back(page, "The draft is not a valid map. Preview it again.");
    // A repository can leave Voxium after the preview; the map only names repositories it knows.
    const known = new Set((await orgRepoNames(env.DB, org.id)).map((n) => n.toLowerCase()));
    if (map.services.some((s) => !known.has(s.repo.toLowerCase())) || systemMapErrors(map).length) return back(page, "A repository in the map is no longer connected to Voxium. Preview the map again.");
    const saved = await saveSystemMap(env.DB, { org_id: org.id, based_on: version, map_json: draft.map_json, note: draft.note, updated_by: user.id });
    if (saved === null) return back(page, "Someone saved a version at the same time. Preview the map again on top of it.");
    await deleteSystemDraft(env.DB, org.id);
    await audit(env.DB, org.id, user.id, "system_map_saved", `version ${saved}: ${draft.note}`);
    return back(page);
  }
  if (value("action") === "draft") {
    // Read only what this person can open, and from GitHub, where Voxium can read a repository's archive.
    if (isWorkspace(org)) return back(page, "Drafting reads GitHub repositories, so it is not available for a GitLab workspace. Describe the services by hand.");
    const draft = await getSystemDraft(env.DB, org.id);
    const base = draft && draft.based_on === version ? mapOf(draft) : mapOf(current);
    const mine = await listReposForUser(env.DB, user.id, org.id);
    if (!mine.length) return back(page, "There is no repository you can open to draft from.");
    const picked = mine.slice(0, MAX_DRAFT_REPOS);
    const { snapshots, problems } = await readForDraft(open.token, picked);
    const drafted = draftSystemMap(snapshots, base);
    const evidence = [...drafted.evidence, ...problems];
    if (mine.length > picked.length) evidence.push({ repo: "", text: `Read ${picked.length} of the ${mine.length} repositories you can open. Draft again after saving to read more.`, confidence: "medium" });
    const text = `${JSON.stringify({ services: drafted.map.services, contracts: drafted.map.contracts, ...(drafted.map.data?.length ? { data: drafted.map.data } : {}), ...(drafted.map.communication ? { communication: drafted.map.communication } : {}) }, null, 2)}\n`;
    const note = draft && draft.based_on === version ? draft.note : `Drafted by Voxium from ${snapshots.length} ${snapshots.length === 1 ? "repository" : "repositories"}, then reviewed`;
    await saveSystemDraft(env.DB, { org_id: org.id, based_on: version, map_json: text, note, user_id: user.id, evidence_json: JSON.stringify(evidence.slice(0, 300)) });
    await audit(env.DB, org.id, user.id, "system_map_drafted", `${snapshots.length} repositories read`);
    return back(`${page}#preview`);
  }
  if (value("action") === "discard") {
    await deleteSystemDraft(env.DB, org.id);
    return back(page);
  }
  return back(page, "Unknown action.");
}
