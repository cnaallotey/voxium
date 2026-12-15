import type { NextRequest } from "next/server";
import { toPage } from "@/lib/auth-routes";
import { currentUser } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { fromThisSite } from "@/lib/same-origin";
import { ONLY_SSO, personal } from "@/lib/session-access";
import { readForm } from "@/lib/setup";
import { audit } from "@/lib/store";
import { createWorkspace, MAX_WORKSPACES_PER_USER, workspaceName } from "@/lib/workspaces";

export const dynamic = "force-dynamic";

/** Create a workspace, with whoever creates it as its Owner, and go on to connect a GitLab project to it. */
export async function POST(req: NextRequest) {
  const env = getEnv();
  if (!fromThisSite(req, env.APP_URL)) return toPage(env, "/onboarding", { error: "That request did not come from Voxium." });
  const user = await currentUser();
  if (!user) return toPage(env, "/signin");
  if (!personal(user)) return toPage(env, "/onboarding", { error: ONLY_SSO });
  const fields = await readForm(req);
  const name = workspaceName(fields?.find(([n]) => n === "name")?.[1] ?? "");
  if (!name) return toPage(env, "/onboarding", { error: "Name the workspace in 2 to 60 letters, digits and spaces." });
  const id = await createWorkspace(env.DB, user.id, name);
  if (!id) return toPage(env, "/onboarding", { error: `You can own ${MAX_WORKSPACES_PER_USER} workspaces.` });
  await audit(env.DB, id, user.id, "workspace_created", name);
  return toPage(env, `/orgs/${id}/settings#gitlab`);
}
