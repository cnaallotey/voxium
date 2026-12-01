import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * What the MCP server records of an agent's session, for `voxium report`: which tools it called and when, never which
 * files or what they hold. It is kept inside .git, which git never commits, and only in a git work tree.
 */
const LOG = "voxium/agent-sessions.jsonl";
const TOOLS = new Set(["get_architecture", "get_rules_for_path", "check_import", "check_change", "propose_architecture_change", "get_system_context", "check_service_call"]);
/** Past this size nothing more is noted until a report empties the log, so that a log nobody sends cannot fill a disk. */
const MAX_LOG_BYTES = 5 * 1024 * 1024;
/** The most sessions one request sends; the platform takes at most as many. */
const BATCH = 100;

function gitDir(root: string): string | null {
  try {
    const out = execFileSync("git", ["-c", "core.fsmonitor=false", "rev-parse", "--absolute-git-dir"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

const logPath = (root: string) => {
  const dir = gitDir(root);
  return dir ? path.join(dir, LOG) : null;
};

/** A recorder for one session of the MCP server. Recording never throws: a tool must work whether or not it is logged. */
export function sessionLog(root: string, env: NodeJS.ProcessEnv = process.env): (tool: string) => void {
  if (env.VOXIUM_NO_AGENT_LOG === "1") return () => {};
  const file = logPath(root);
  if (!file) return () => {};
  const session = randomUUID();
  return (tool) => {
    if (!TOOLS.has(tool)) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_LOG_BYTES) return;
      fs.appendFileSync(file, `${JSON.stringify({ session, tool, at: new Date().toISOString() })}\n`);
    } catch {
      // nothing to do: the tool's answer matters more than the log
    }
  };
}

export interface ReportedSession {
  id: string;
  started: string;
  calls: Record<string, number>;
}

/** The sessions in a log, by when they started. Lines that are not a session's are left out. */
export function sessionsOf(text: string): ReportedSession[] {
  const byId = new Map<string, ReportedSession>();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let e: { session?: unknown; tool?: unknown; at?: unknown };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof e.session !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(e.session) || typeof e.tool !== "string" || !TOOLS.has(e.tool)) continue;
    if (typeof e.at !== "string" || Number.isNaN(Date.parse(e.at))) continue;
    const at = new Date(e.at).toISOString();
    const s = byId.get(e.session) ?? { id: e.session, started: at, calls: {} };
    if (at < s.started) s.started = at;
    s.calls[e.tool] = (s.calls[e.tool] ?? 0) + 1;
    byId.set(e.session, s);
  }
  return [...byId.values()].sort((a, b) => (a.started < b.started ? -1 : 1));
}

function git(root: string, args: string[]): string | null {
  try {
    return execFileSync("git", ["-c", "core.fsmonitor=false", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Send the logged sessions to the platform, with the branch and commit they were on, and take them out of the log once
 * it has them. The log is moved aside first, so that what the MCP server writes meanwhile goes into a new one and is
 * sent next time. When sending fails, the sessions go back into the log.
 */
export async function report(root: string, url: string, token: string, out: (line: string) => void): Promise<number> {
  const file = logPath(root);
  if (!file || !fs.existsSync(file)) {
    out("No agent sessions to report.");
    return 0;
  }
  const sending = `${file}.sending`;
  // What an earlier report left behind, when it stopped half way, goes first.
  const left = fs.existsSync(sending) ? fs.readFileSync(sending, "utf8") : "";
  fs.renameSync(file, sending);
  if (left) fs.writeFileSync(sending, left + fs.readFileSync(sending, "utf8"));
  const text = fs.readFileSync(sending, "utf8");
  const sessions = sessionsOf(text);
  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const commit = git(root, ["rev-parse", "HEAD"]);
  try {
    for (let i = 0; i < sessions.length; i += BATCH) {
      const res = await fetch(new URL("/api/v1/agent-report", url), {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ branch: branch === "HEAD" ? null : branch, commit: commit && /^[0-9a-f]{40}$/.test(commit) ? commit : null, sessions: sessions.slice(i, i + BATCH) }),
      });
      if (!res.ok) {
        const why = await res.json().then((b: { error?: string }) => b.error).catch(() => undefined);
        throw new Error(`Voxium refused the report (${res.status})${why ? `: ${why}` : ""}.`);
      }
    }
  } catch (err) {
    // Back into the log, ahead of what was written meanwhile, so that nothing is lost.
    const meanwhile = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    fs.writeFileSync(file, text + meanwhile);
    fs.rmSync(sending, { force: true });
    throw err;
  }
  fs.rmSync(sending, { force: true });
  out(sessions.length ? `Reported ${sessions.length} agent session(s).` : "No agent sessions to report.");
  return sessions.length;
}

/** Where reports go: https, or http only to this machine, so that a token is never sent in the clear. */
export function reportUrl(value: string | undefined): string {
  if (!value) throw new Error("Set VOXIUM_URL, or pass --url, to the address of your Voxium, such as https://voxium.example.com.");
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new Error(`${value} is not an address.`);
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error("The Voxium address must use https, so that the token is not sent in the clear.");
  return u.origin;
}
