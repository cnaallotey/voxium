import { CHAT_NAMES, type ChatKind } from "@/lib/chat-channels";
import type { OrgNotifications } from "@/lib/notify";

const PLACEHOLDER: Record<ChatKind, string> = {
  slack: "https://hooks.slack.com/services/…",
  teams: "https://….logic.azure.com/workflows/…",
  discord: "https://discord.com/api/webhooks/…",
};
const KINDS: ChatKind[] = ["slack", "teams", "discord"];

/** Slack, Microsoft Teams and Discord, on an organization's settings page. They share one choice of events. */
export function ChannelsCard({ orgId, notify, owner }: { orgId: number; notify: OrgNotifications; owner: boolean }) {
  const action = `/api/orgs/${orgId}/notifications`;
  const on = KINDS.filter((k) => notify.channels[k] !== null);
  return (
    <section className="card settings-card" id="notifications">
      <div className="row">
        <h3>Slack, Teams and Discord</h3>
        <span className={`badge ${on.length ? "ok" : ""}`}>{on.length ? on.map((k) => `${CHAT_NAMES[k]} on ${notify.channels[k]}`).join(", ") : "off"}</span>
      </div>
      <p className="muted small">
        Voxium posts to a channel when something needs attention. Messages name repositories, rules and files, never your code.{" "}
        <a href="/docs/webhooks-api#channels">How to get a webhook address</a>
      </p>
      {owner ? (
        <>
          <form method="post" action={action}>
            <input type="hidden" name="action" value="save" />
            {KINDS.map((k) => (
              <label key={k}>
                {CHAT_NAMES[k]} webhook address {notify.channels[k] !== null && <span className="muted small">(leave empty to keep the current one)</span>}
                <input type="url" name={k} placeholder={PLACEHOLDER[k]} autoComplete="off" spellCheck={false} />
              </label>
            ))}
            <fieldset className="checks">
              <legend>What to post about</legend>
              <label className="check">
                <input type="checkbox" name="proposal" defaultChecked={notify.events.proposal} /> New change requests waiting for approval
              </label>
              <label className="check">
                <input type="checkbox" name="violation" defaultChecked={notify.events.violation} /> New rule breaks on the main branch
              </label>
              <label className="check">
                <input type="checkbox" name="expiring" defaultChecked={notify.events.expiring} /> Exceptions ending within 7 days
              </label>
              <label className="check">
                <input type="checkbox" name="contract" defaultChecked={notify.events.contract} /> Changes that break an API other services use, when approved and when merged
              </label>
            </fieldset>
            <p className="muted small">Each alert is sent once, to every channel set here.</p>
            <div className="form-actions">
              <button type="submit">Save notification settings</button>
            </div>
          </form>
          {on.map((k) => (
            <div className="form-actions" key={k}>
              <form method="post" action={action}>
                <input type="hidden" name="action" value="test" />
                <input type="hidden" name="channel" value={k} />
                <button type="submit" className="secondary">Send a test to {CHAT_NAMES[k]}</button>
              </form>
              <form method="post" action={action}>
                <input type="hidden" name="action" value="remove" />
                <input type="hidden" name="channel" value={k} />
                <button type="submit" className="danger">Stop posting to {CHAT_NAMES[k]}</button>
              </form>
            </div>
          ))}
        </>
      ) : (
        <p className="muted small">Only an Owner can set this up.</p>
      )}
    </section>
  );
}
