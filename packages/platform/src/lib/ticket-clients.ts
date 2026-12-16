import { adf, completedState, doneTransition, jiraIssue, linearIssue, linearMarkdown, type TicketDraft, type TrackerKind } from "./tickets";

/*
 * Jira Cloud's REST API (v3, with an API token and the email address it belongs to) and Linear's GraphQL API (with a
 * personal API key). Each request has a timeout and follows no redirect, and Jira is only ever asked at a site of
 * atlassian.net, checked when it was connected. Errors carry the status only, never what the tracker answered, which
 * can echo the credential's owner.
 */

const TIMEOUT_MS = 8000;
const LINEAR_API = "https://api.linear.app/graphql";

export class TrackerError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Fetch = typeof fetch;

export interface Credentials {
  kind: TrackerKind;
  site: string;
  account: string | null;
  token: string;
}

/** Where a repository's tickets go. project is a Jira project key or a Linear team id. */
export interface Destination {
  project: string;
  issueType: string | null;
}

export interface Created {
  id: string;
  key: string;
  url: string;
}

export interface TrackerClient {
  /** Who the credential is, to show it was taken. */
  whoami(): Promise<{ name: string; site: string }>;
  /** A project or team by its key: its id, key and name. */
  project(key: string): Promise<{ id: string; key: string; name: string; issueTypes: string[] } | null>;
  create(d: TicketDraft, to: Destination): Promise<Created>;
  comment(id: string, text: string): Promise<void>;
  /** Move the ticket to a done state with a comment. False when no done state could be reached; the comment is still made. */
  resolve(id: string, text: string): Promise<boolean>;
  /** A ticket that carries a Voxium reference, if one was made by a run that died before recording it. */
  findByRef(ref: string, to: Destination): Promise<Created | null>;
  /** How many requests this client has sent. */
  requests(): number;
}

export function trackerClient(c: Credentials, f: Fetch = fetch): TrackerClient {
  return c.kind === "jira" ? jiraClient(c, f) : linearClient(c, f);
}

function counter(f: Fetch) {
  let n = 0;
  const send: Fetch = (input, init) => {
    n++;
    return f(input, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual" });
  };
  return { send, count: () => n };
}

function jiraClient(c: Credentials, f: Fetch): TrackerClient {
  const { send, count } = counter(f);
  const auth = `Basic ${btoa(`${c.account ?? ""}:${c.token}`)}`;
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await send(`${c.site}${path}`, {
      method,
      headers: { authorization: auth, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new TrackerError(res.status, `Jira answered ${res.status}`);
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  }
  const browse = (key: string) => `${c.site}/browse/${encodeURIComponent(key)}`;
  return {
    requests: count,
    async whoami() {
      const me = await call<{ displayName?: string; accountId: string }>("GET", "/rest/api/3/myself");
      return { name: me.displayName || c.account || "Jira user", site: c.site };
    },
    async project(key) {
      try {
        const p = await call<{ id: string; key: string; name: string; issueTypes?: Array<{ name: string; subtask?: boolean }> }>("GET", `/rest/api/3/project/${encodeURIComponent(key)}`);
        return { id: p.id, key: p.key, name: p.name, issueTypes: (p.issueTypes ?? []).filter((t) => !t.subtask).map((t) => t.name) };
      } catch (err) {
        if (err instanceof TrackerError && err.status === 404) return null;
        throw err;
      }
    },
    async create(d, to) {
      const body = jiraIssue(d, to.project, to.issueType || "Task");
      let made: { id: string; key: string };
      try {
        made = await call("POST", "/rest/api/3/issue", body);
      } catch (err) {
        // A project whose create screen has no labels refuses them: made again without, the reference stays in the text.
        if (!(err instanceof TrackerError) || err.status !== 400) throw err;
        const { labels: _labels, ...fields } = body.fields;
        made = await call("POST", "/rest/api/3/issue", { fields });
      }
      return { id: made.id, key: made.key, url: browse(made.key) };
    },
    async comment(id, text) {
      await call("POST", `/rest/api/3/issue/${encodeURIComponent(id)}/comment`, { body: adf([text]) });
    },
    async resolve(id, text) {
      await call("POST", `/rest/api/3/issue/${encodeURIComponent(id)}/comment`, { body: adf([text]) });
      const { transitions } = await call<{ transitions: Array<{ id: string; to?: { statusCategory?: { key?: string } } }> }>("GET", `/rest/api/3/issue/${encodeURIComponent(id)}/transitions`);
      const done = doneTransition(transitions ?? []);
      if (!done) return false;
      await call("POST", `/rest/api/3/issue/${encodeURIComponent(id)}/transitions`, { transition: { id: done } });
      return true;
    },
    async findByRef(ref, to) {
      // By its label, or its text where labels could not be set. Key and reference are ours: the JQL holds no outside text.
      const found = await call<{ issues?: Array<{ id: string; key: string }> }>("POST", "/rest/api/3/search/jql", { jql: `project = "${to.project}" AND (labels = "${ref}" OR description ~ "\\"${ref}\\"")`, maxResults: 1, fields: ["key"] });
      const hit = found.issues?.[0];
      return hit ? { id: hit.id, key: hit.key, url: browse(hit.key) } : null;
    },
  };
}

/** Linear's address of an issue, only when it is one: it is shown as a link. */
const linearUrl = (url: string, key: string) => (/^https:\/\/linear\.app\/[^\s"<>]+$/.test(url) ? url : `https://linear.app/issue/${encodeURIComponent(key)}`);

function linearClient(c: Credentials, f: Fetch): TrackerClient {
  const { send, count } = counter(f);
  async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await send(LINEAR_API, { method: "POST", headers: { authorization: c.token, "content-type": "application/json" }, body: JSON.stringify({ query, variables }) });
    if (!res.ok) throw new TrackerError(res.status, `Linear answered ${res.status}`);
    const body = (await res.json()) as { data?: T; errors?: unknown[] };
    if (body.errors?.length || !body.data) throw new TrackerError(400, "Linear refused the request");
    return body.data;
  }
  return {
    requests: count,
    async whoami() {
      const d = await gql<{ viewer: { name: string }; organization: { urlKey: string } }>("query { viewer { name } organization { urlKey } }");
      return { name: d.viewer.name, site: `https://linear.app/${d.organization.urlKey}` };
    },
    async project(key) {
      const d = await gql<{ teams: { nodes: Array<{ id: string; key: string; name: string }> } }>("query ($key: String!) { teams(filter: { key: { eq: $key } }, first: 1) { nodes { id key name } } }", { key });
      const t = d.teams.nodes[0];
      return t ? { id: t.id, key: t.key, name: t.name, issueTypes: [] } : null;
    },
    async create(d, to) {
      const r = await gql<{ issueCreate: { success: boolean; issue: { id: string; identifier: string; url: string } | null } }>(
        "mutation ($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url } } }",
        { input: linearIssue(d, to.project) },
      );
      if (!r.issueCreate.success || !r.issueCreate.issue) throw new TrackerError(400, "Linear did not create the issue");
      const i = r.issueCreate.issue;
      return { id: i.id, key: i.identifier, url: linearUrl(i.url, i.identifier) };
    },
    async comment(id, text) {
      await gql("mutation ($input: CommentCreateInput!) { commentCreate(input: $input) { success } }", { input: { issueId: id, body: linearMarkdown([text]) } });
    },
    async resolve(id, text) {
      await this.comment(id, text);
      const d = await gql<{ issue: { team: { states: { nodes: Array<{ id: string; type: string; position: number }> } } } }>(
        'query ($id: String!) { issue(id: $id) { team { states(filter: { type: { eq: "completed" } }) { nodes { id type position } } } } }',
        { id },
      );
      const state = completedState(d.issue.team.states.nodes);
      if (!state) return false;
      await gql("mutation ($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }", { id, input: { stateId: state } });
      return true;
    },
    async findByRef(ref, to) {
      const d = await gql<{ issues: { nodes: Array<{ id: string; identifier: string; url: string }> } }>(
        "query ($team: ID!, $ref: String!) { issues(filter: { team: { id: { eq: $team } }, description: { contains: $ref } }, first: 1) { nodes { id identifier url } } }",
        { team: to.project, ref },
      );
      const i = d.issues.nodes[0];
      return i ? { id: i.id, key: i.identifier, url: linearUrl(i.url, i.identifier) } : null;
    },
  };
}
