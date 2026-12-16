/**
 * Addresses that people give Voxium to call: a self-managed GitLab, or where an organization's webhooks go. Only a
 * public host name is taken, never an IP address or a name that only means something inside a network. A public name
 * can still resolve to a private address: the Worker runs with global_fetch_strictly_public, which reaches the public
 * internet only.
 */

const INSIDE = /\.(local|localhost|localdomain|internal|lan|home|corp|intranet|arpa|onion|invalid)$/;

export function isPublicHost(name: string): boolean {
  const host = name.toLowerCase();
  if (host.length > 253 || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) return false;
  // A name made of digits only is an IP address in disguise, and no top level domain is a number.
  if (/(^|\.)[0-9]+$/.test(host)) return false;
  return !INSIDE.test(host);
}

/** An https address on a public host, without credentials or a port of its own. Null for anything else. */
export function publicHttpsUrl(input: string): URL | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  return isPublicHost(url.hostname) ? url : null;
}

const MAX_HOOK_URL = 2000;

/**
 * Where a webhook may be sent, as it is kept, or null. A path and a query are allowed, since many receivers put a key
 * there; a fragment is never sent, so it is refused rather than dropped. Voxium's own address is refused.
 */
export function webhookUrl(input: string, appUrl: string): string | null {
  if (input.length > MAX_HOOK_URL || /[\s\p{C}]/u.test(input.trim())) return null;
  const url = publicHttpsUrl(input);
  if (!url || url.hash || input.includes("#")) return null;
  if (url.hostname === new URL(appUrl).hostname) return null;
  return url.href;
}
