import { REQUESTS_PER_HOUR, MAX_ORG_TOKENS } from "@/lib/org-tokens";
import { MAX_ATTEMPTS, MAX_GIVEN_UP } from "@/lib/webhook-events";
import { MAX_LISTED } from "@/lib/webhook-payloads";
import { LOG_DAYS, MAX_ENDPOINTS } from "@/lib/webhook-store";
import type { Guide } from "./docs";
import { Code, Note } from "./docs-bits";

/** The guide to Teams and Discord, outgoing webhooks and the public API. */

const REPOSITORY = `"repository": { "id": "gh_12", "host": "github", "name": "acme/shop" }`;

const CHECK = `{
  "id": "evt_4f0c1f7a9f0b4c1d8e2a6b3c5d7e9f10",
  "type": "check.finished",
  "created_at": "2026-12-15T09:30:00.000Z",
  "organization": { "id": 3, "name": "acme" },
  "data": {
    ${REPOSITORY},
    "check": {
      "pull_request": 42,
      "commit": "9b1c…",
      "result": "failure",
      "new_violations": 1,
      "new_warnings": 0,
      "known_issues": 12,
      "rule_change_approved_by": null,
      "complete": true,
      "target_branch": "main",
      "violations": [
        { "rule": "LAYER01", "severity": "block", "file": "src/data/orders.ts", "line": 3 }
      ],
      "url": "https://voxium.clientra.tech/repos/12/pulls/42"
    }
  }
}`;

const VIOLATIONS = `"data": {
  ${REPOSITORY},
  "branch": "main",
  "commit": "9b1c…",
  "new_violations": 3,
  "previous_new_violations": 0,
  "rules": [{ "rule": "LAYER01", "new_violations": 3 }],
  "url": "https://voxium.clientra.tech/repos/12/drift"
}`;

const PROPOSAL = `"data": {
  ${REPOSITORY},
  "proposal": {
    "id": 7,
    "title": "Let the jobs module use the mailer",
    "requested_by": "dana",
    "decided_by": null,
    "pull_request": null,
    "url": "https://voxium.clientra.tech/repos/12/proposals/7"
  }
}`;

const RULES = `"data": {
  ${REPOSITORY},
  "decision": {
    "pull_request": 43,
    "kind": "approved",
    "commit": "9b1c…",
    "changes": ["…what changed in the rules, a line each"],
    "approved_by": "lee",
    "merged_by": "dana",
    "url": "https://voxium.clientra.tech/repos/12/pulls/43"
  }
}`;

const EXPIRING = `"data": {
  ${REPOSITORY},
  "expiring": [
    { "kind": "exception", "rule": "LAYER01", "file": "src/legacy/**", "expires": "2026-12-20" }
  ],
  "url": "https://voxium.clientra.tech/repos/12"
}`;

const NODE = `import { createHmac, timingSafeEqual } from "node:crypto";

// secret: the whole whsec_… value. body: the raw request body, before any JSON parsing.
export function fromVoxium(secret, headers, body) {
  const id = headers["webhook-id"];
  const timestamp = headers["webhook-timestamp"];
  const given = headers["webhook-signature"] ?? "";
  if (!id || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const expected = Buffer.from("v1," + createHmac("sha256", key).update(\`\${id}.\${timestamp}.\${body}\`).digest("base64"));
  return given.split(" ").some((s) => {
    const got = Buffer.from(s);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}`;

const PYTHON = `import base64, hashlib, hmac, time

# secret: the whole whsec_… value. body: the raw request body, as bytes.
def from_voxium(secret, headers, body):
    msg_id, timestamp = headers.get("webhook-id", ""), headers.get("webhook-timestamp", "")
    if not msg_id or not timestamp.isdigit() or abs(time.time() - int(timestamp)) > 300:
        return False
    key = base64.b64decode(secret[len("whsec_"):])
    mac = hmac.new(key, f"{msg_id}.{timestamp}.".encode() + body, hashlib.sha256).digest()
    expected = "v1," + base64.b64encode(mac).decode()
    return any(hmac.compare_digest(s, expected) for s in headers.get("webhook-signature", "").split(" "))`;

const REPO_JSON = `{
  "id": "gh_12",
  "host": "github",
  "name": "acme/shop",
  "default_branch": "main",
  "private": true,
  "set_up": true,
  "url": "https://voxium.clientra.tech/repos/12"
}`;

const LATEST = `{
  "id": 981,
  "pull_request": 42,
  "commit": "9b1c…",
  "result": "failure",
  "new_violations": 1,
  "new_warnings": 0,
  "known_issues": 12,
  "rule_change_approved_by": null,
  "complete": true,
  "checked_at": "2026-12-15T09:30:00Z",
  "url": "https://voxium.clientra.tech/repos/12/pulls/42",
  "violations": {
    "data": [{ "rule": "LAYER01", "severity": "block", "file": "src/data/orders.ts", "line": 3 }],
    "next_cursor": null
  }
}`;

const ENDPOINTS: Array<[path: string, what: string]> = [
  ["/api/v1/repositories", "The repositories the token may read, on GitHub, GitLab and Bitbucket."],
  ["/api/v1/repositories/{id}", "One repository, with default_branch_state: the counts of the newest complete analysis of its default branch, or null."],
  ["/api/v1/repositories/{id}/checks/latest", "The newest pull request check, with its first 100 violations. ?pull_request=42 asks for that pull request's."],
  ["/api/v1/repositories/{id}/checks/{check_id}/violations", "All the violations of a check, in pages."],
  ["/api/v1/repositories/{id}/rules", "The layers, modules, rules and exceptions on the default branch, read from the repository and kept for a minute."],
  ["/api/v1/repositories/{id}/proposals", "Proposals, newest first. ?status= takes pending, pr_open, merged or rejected. GitHub repositories only: others give an empty list."],
  ["/api/v1/repositories/{id}/decisions", "The decision log, newest first: each merged rule change, who approved it and why. GitHub repositories only, as above."],
];

const ERRORS: Array<[code: string, status: number, what: string]> = [
  ["invalid_request", 400, "A parameter is unknown or has a value it cannot have."],
  ["unauthorized", 401, "The token is missing, wrong, revoked or expired."],
  ["not_found", 404, "It does not exist, or this token may not read it."],
  ["not_set_up", 404, "The default branch has no valid rules."],
  ["method_not_allowed", 405, "The API only answers GET."],
  ["rate_limited", 429, "The token has used its requests for the hour. Retry-After says how many seconds to wait."],
  ["internal_error", 500, "Voxium could not answer. Try again."],
  ["upstream_unavailable", 502, "GitHub, GitLab or Bitbucket could not be read for the rules. Try again."],
];

export const webhooksApi: Guide = {
  slug: "webhooks-api",
  group: "Reference",
  icon: "terminal",
  title: "Webhooks and API",
  summary: "Send what happens in Voxium to Teams, Discord or your own server, and read checks, rules and decisions through the API.",
  sections: [
    ["channels", "Teams and Discord"],
    ["webhooks", "Adding a webhook"],
    ["events", "Events"],
    ["verify", "Checking a signature"],
    ["retries", "Retries and the delivery log"],
    ["api", "Using the API"],
    ["endpoints", "Endpoints"],
    ["paging", "Pages"],
    ["errors", "Limits and errors"],
    ["data", "What Voxium keeps and sends"],
  ],
  body: (
    <>
      <p>
        An Owner sets all of this up on the organization&apos;s <strong>Settings</strong>. Teams, Discord, webhooks and the API need the Team plan, as
        Slack does.
      </p>

      <h2 id="channels">Teams and Discord</h2>
      <p>
        Voxium can post to Slack, Microsoft Teams and Discord at once. They share one choice of what to post about. Paste the address of an incoming
        webhook under <strong>Slack, Teams and Discord</strong>, save, and send a test.
      </p>
      <ul>
        <li>
          <strong>Microsoft Teams:</strong> in the channel&apos;s menu open <strong>Workflows</strong>, choose the template that posts to a channel
          when a webhook request is received, and copy the address it gives. Addresses on <code>webhook.office.com</code> belong to the connectors
          Microsoft turned off in May 2026, so they are not accepted.
        </li>
        <li>
          <strong>Discord:</strong> in the channel&apos;s settings open <strong>Integrations → Webhooks</strong>, make a webhook and copy its URL.
        </li>
      </ul>

      <h2 id="webhooks">Adding a webhook</h2>
      <ol>
        <li>
          Under <strong>Webhooks</strong>, give a name, the address and the events to send. An organization can have {MAX_ENDPOINTS}.
        </li>
        <li>Copy the signing secret from the next page. It is shown once; a new one can be made at any time, and replaces the old one at once.</li>
        <li>
          Click <strong>Send a test</strong>. Your server gets an event of type <code>ping</code>.
        </li>
      </ol>
      <p>
        The address must be <code>https</code>, on a public host name and the usual port. IP addresses and names inside a network are refused, and
        redirects are not followed. Each delivery is a <code>POST</code> of JSON. Answer with any status from 200 to 299 within 5 seconds, and do slow
        work afterwards. Voxium reads nothing of the answer but its status.
      </p>

      <h2 id="events">Events</h2>
      <p>
        Every event has the same outside: <code>id</code>, <code>type</code>, <code>created_at</code>, <code>organization</code> and <code>data</code>.
        Lists hold at most {MAX_LISTED} entries; the counts are of all of them. New fields may be added, so ignore those you do not know.
      </p>
      <p>
        <code>check.finished</code>: a pull request or merge request was checked, on GitHub, GitLab or Bitbucket. <code>result</code> is{" "}
        <code>success</code>, <code>failure</code> or <code>error</code>. A check that Voxium could not run at all sends nothing.
      </p>
      <Code label="check.finished, the whole body">{CHECK}</Code>
      <p>
        <code>violations.new</code>: the default branch has more new violations than when it was last analysed. On GitHub, GitLab and Bitbucket.
      </p>
      <Code label="violations.new">{VIOLATIONS}</Code>
      <p>
        <code>proposal.opened</code>, <code>proposal.approved</code> and <code>proposal.rejected</code>: someone asked for a rule change, an Owner or
        Team Leader approved its pull request, or it was turned down or its pull request closed. <code>decided_by</code> is null when the pull request
        was closed on GitHub.
      </p>
      <Code label="proposal.opened">{PROPOSAL}</Code>
      <p>
        <code>rules.changed</code>: a pull request that changes the rules was merged. <code>kind</code> is <code>setup</code>, <code>approved</code>,{" "}
        <code>self_approved</code> or <code>unapproved</code>.
      </p>
      <Code label="rules.changed">{RULES}</Code>
      <p>
        <code>exception.expiring</code>: exceptions, or overrides of organization rules, run out within 7 days. One event a repository, each exception
        told once, for GitHub repositories. Once it has run out, every check fails until it is renewed or removed.
      </p>
      <Code label="exception.expiring">{EXPIRING}</Code>

      <h2 id="verify">Checking a signature</h2>
      <p>
        Anyone can post to your address, so check each request before you trust it. Voxium follows the{" "}
        <a href="https://www.standardwebhooks.com">Standard Webhooks</a> specification, so its libraries work with the secret as it is. Three headers
        come with each delivery:
      </p>
      <ul>
        <li>
          <code>webhook-id</code>: the event&apos;s id. It is the same on every retry, so keep the ids you have handled and ignore repeats.
        </li>
        <li>
          <code>webhook-timestamp</code>: when this attempt was made, in seconds since 1970. Refuse one more than 5 minutes off, so that a recorded
          request cannot be sent again later.
        </li>
        <li>
          <code>webhook-signature</code>: <code>v1,</code> and the base64 of an HMAC-SHA256 over <code>id.timestamp.body</code>. The key is the part of
          the secret after <code>whsec_</code>, decoded from base64.
        </li>
      </ul>
      <Code label="Node.js">{NODE}</Code>
      <Code label="Python">{PYTHON}</Code>
      <Note tone="warn">Use the body exactly as it arrived. Parsing the JSON and writing it again can change it, and then no signature matches.</Note>

      <h2 id="retries">Retries and the delivery log</h2>
      <ul>
        <li>
          A delivery that fails is tried again by an hourly run, after about 1, 2, 4, 8 and 16 hours: {MAX_ATTEMPTS} attempts in all. When many are
          waiting, it can take longer. Events can therefore arrive out of order; use <code>created_at</code>.
        </li>
        <li>
          When {MAX_GIVEN_UP} deliveries in a row have been given up, Voxium turns the webhook off and emails the Owners. Nothing is kept for a webhook
          that is off.
        </li>
        <li>
          The settings page shows each webhook&apos;s last 10 deliveries with the time, the event and the status. The log goes back {LOG_DAYS} days.
        </li>
      </ul>

      <h2 id="api">Using the API</h2>
      <p>
        Under <strong>API tokens</strong>, make a token for every repository or for the ones you choose, for 30, 90 or 365 days. It is shown once. An
        organization can have {MAX_ORG_TOKENS}. Send it with each request:
      </p>
      <Code>{`curl -H "Authorization: Bearer $VOXIUM_API_TOKEN" \\
  https://voxium.clientra.tech/api/v1/repositories`}</Code>
      <p>
        These tokens start with <code>vxo_</code> and only read. A repository&apos;s own tokens, which start with <code>vxr_</code>, are for agent
        reports and the hosted MCP server. Neither works in the other&apos;s place.
      </p>

      <h2 id="endpoints">Endpoints</h2>
      <p>
        All are <code>GET</code>. A repository&apos;s id starts with <code>gh_</code>, <code>gl_</code> or <code>bb_</code>, for where it is hosted.
      </p>
      <ul>
        {ENDPOINTS.map(([path, what]) => (
          <li key={path}>
            <code>{path}</code>: {what}
          </li>
        ))}
      </ul>
      <Code label="A repository">{REPO_JSON}</Code>
      <Code label="/api/v1/repositories/gh_12/checks/latest">{LATEST}</Code>
      <p>
        A violation&apos;s message is left out, as it can quote a line of code. The check&apos;s <code>url</code> opens it in Voxium.
      </p>

      <h2 id="paging">Pages</h2>
      <p>
        Lists answer with <code>data</code> and <code>next_cursor</code>. Send <code>?limit=</code> for 1 to 100 entries a page, 50 without it. While{" "}
        <code>next_cursor</code> is not null, ask again with <code>?cursor=</code> and its value for the next page.
      </p>

      <h2 id="errors">Limits and errors</h2>
      <p>
        A token can make {REQUESTS_PER_HOUR} requests an hour, counted from the full hour. Each answer says where you are in{" "}
        <code>X-RateLimit-Limit</code>, <code>X-RateLimit-Remaining</code> and <code>X-RateLimit-Reset</code>, which is in seconds since 1970. To hear of
        changes, use webhooks rather than asking again and again.
      </p>
      <p>Every error has the same shape. Go by the code; the message is for people.</p>
      <Code>{`{ "error": { "code": "not_found", "message": "There is nothing here that this token can read." } }`}</Code>
      <ul>
        {ERRORS.map(([code, status, what]) => (
          <li key={code}>
            <code>{code}</code> ({status}): {what}
          </li>
        ))}
      </ul>

      <h2 id="data">What Voxium keeps and sends</h2>
      <p>
        Webhook addresses and signing secrets are stored encrypted with AES-GCM, and an address is shown only by its host and last characters. Of an API
        token only a SHA-256 hash is stored. The body of a delivery is kept until it was taken or given up; the log then keeps its time, event and
        status. Webhooks and chat messages carry the names of repositories, rules, modules and files, the titles of proposals, what changed in the rules
        and people&apos;s login names, never code. The API also gives the text of proposals, the reasons of decisions and your rules as they are in the
        repository. Adding, changing and removing webhooks and tokens goes into the activity log.
      </p>
    </>
  ),
};
