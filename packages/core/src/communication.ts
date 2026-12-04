import { CHANNELS, serviceNameOk, type Channel } from "./contracts.js";

/*
 * The system map's communication rule: services belong to business domains, and services of two different domains talk
 * only over the channels the map allows between them, such as "only through events". Same-domain calls, and calls with a
 * service that has no domain, are not limited.
 *
 * It is enforced through the rules a repository already takes (SYS-CALLS, SYS-SERVICES and SYS-URLS): a use over events
 * alone between two domains does not let the caller import the other's client, its code or name its address. The
 * repository's file keeps its shape, so a check run by an older CLI judges the same.
 */

/** Pairs of domains that may use more channels than the map allows between domains in general. */
export const MAX_DOMAIN_PAIRS = 100;
/** The most domains a map can name. */
export const MAX_DOMAINS = 50;
/** Channels that are direct calls. Everything a check finds in code (a client import, an address, a link) is one. */
const DIRECT: ReadonlySet<string> = new Set<Channel>(["http", "grpc"]);

export interface DomainAllowance {
  /** The domain of the services that call. */
  from: string;
  /** The domain of the services called. */
  to: string;
  channels: Channel[];
}

export interface SystemCommunication {
  /** The channels services of two different domains may use with each other. Empty: they do not talk at all. */
  betweenDomains: Channel[];
  /** Pairs of domains that may also use other channels, one way: from the caller's domain to the domain it calls. */
  allow?: DomainAllowance[];
}

interface MapShape {
  services: Array<{ name: string; domain?: string }>;
  contracts: Array<{ service: string; consumers: Array<{ service: string; channel: string }> }>;
  communication?: SystemCommunication;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k));

/** A channel list: each a known channel, each once. */
const channelList = (v: unknown, min: number): v is Channel[] => Array.isArray(v) && v.length >= min && v.length <= CHANNELS.length && new Set(v).size === v.length && v.every((c) => CHANNELS.includes(c as never));

/** The channels in words: "over events", "over HTTP or events", "not at all". */
export function channelsInWords(list: Iterable<string>): string {
  const word: Record<string, string> = { http: "HTTP", grpc: "gRPC", event: "events" };
  const all = CHANNELS.filter((c) => [...list].includes(c)).map((c) => word[c]);
  if (!all.length) return "not at all";
  return `over ${all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} or ${all[all.length - 1]}`}`;
}

/** "only over events", or "not at all" when nothing is allowed. */
export function onlyInWords(list: Iterable<string>): string {
  const said = channelsInWords(list);
  return said === "not at all" ? said : `only ${said}`;
}

/**
 * The channels the map allows from one service to another, or null when the communication rule does not limit the pair:
 * there is no rule, the two are in one domain, or either has no domain.
 */
export function limitOf(map: MapShape): (from: string, to: string) => Set<string> | null {
  const rule = map.communication;
  if (!rule) return () => null;
  const domain = new Map(map.services.filter((s) => s.domain).map((s) => [s.name, s.domain!]));
  const extra = new Map<string, Channel[]>();
  for (const a of rule.allow ?? []) extra.set(`${a.from}\0${a.to}`, [...(extra.get(`${a.from}\0${a.to}`) ?? []), ...a.channels]);
  return (from, to) => {
    const a = domain.get(from);
    const b = domain.get(to);
    if (!a || !b || a === b) return null;
    return new Set([...rule.betweenDomains, ...(extra.get(`${a}\0${b}`) ?? [])]);
  };
}

/** The domains the services of a map belong to, in name order. */
export function domainsOf(map: Pick<MapShape, "services">): string[] {
  return [...new Set(map.services.map((s) => s.domain).filter((d): d is string => !!d))].sort();
}

/**
 * What is wrong with a map's domains and its communication rule, in words a person can act on. Expects the services and
 * contracts to have been checked already; reads them with care all the same.
 */
export function communicationErrors(map: MapShape): string[] {
  const errors: string[] = [];
  const domains = new Set<string>();
  const spelled = new Map<string, string>();
  for (const s of map.services) {
    if (!isObj(s) || s.domain === undefined) continue;
    if (!serviceNameOk(s.domain)) {
      errors.push(`Service ${s.name}: a domain is named with letters, digits, ".", "_" or "-", up to 64 characters.`);
      continue;
    }
    // Two spellings of one domain would make two domains, and calls between them would fail.
    const other = spelled.get(s.domain.toLowerCase());
    if (other !== undefined && other !== s.domain) errors.push(`The domains ${other} and ${s.domain} differ only in capitals. Write the domain the same way for every service.`);
    spelled.set(s.domain.toLowerCase(), other ?? s.domain);
    domains.add(s.domain);
  }
  if (domains.size > MAX_DOMAINS) errors.push(`At most ${MAX_DOMAINS} domains are allowed, there are ${domains.size}.`);
  const rule: unknown = map.communication;
  if (rule === undefined) return errors;
  if (!isObj(rule) || !onlyKeys(rule, ["betweenDomains", "allow"])) return [...errors, "communication has betweenDomains, the channels allowed between domains, and allow, the pairs of domains that may use more."];
  if (!channelList(rule.betweenDomains, 0)) errors.push(`communication.betweenDomains lists each of ${CHANNELS.join(", ")} at most once.`);
  if (rule.allow !== undefined) {
    if (!Array.isArray(rule.allow) || rule.allow.length > MAX_DOMAIN_PAIRS) errors.push(`communication.allow is a list of up to ${MAX_DOMAIN_PAIRS} pairs of domains.`);
    else {
      const pairs = new Set<string>();
      rule.allow.forEach((a, i) => {
        const at = `Domain pair ${i + 1}`;
        if (!isObj(a) || !onlyKeys(a, ["from", "to", "channels"])) return void errors.push(`${at} needs from, to and channels.`);
        if (typeof a.from !== "string" || !domains.has(a.from)) return void errors.push(`${at}: from must be the domain of a service of the map.`);
        if (typeof a.to !== "string" || !domains.has(a.to)) return void errors.push(`${at}: to must be the domain of a service of the map.`);
        if (a.from === a.to) return void errors.push(`${at}: services of ${a.from} already talk freely with each other.`);
        if (!channelList(a.channels, 1)) return void errors.push(`${at}: channels lists one or more of ${CHANNELS.join(", ")}, each once.`);
        const key = `${a.from}\0${a.to}`;
        if (pairs.has(key)) errors.push(`${at}: ${a.from} to ${a.to} is listed twice.`);
        pairs.add(key);
      });
    }
  }
  if (errors.length) return errors;

  // Every use the map lists keeps to the rule, so the map never says both "uses it over HTTP" and "only through events".
  const limit = limitOf(map);
  const domain = new Map(map.services.map((s) => [s.name, s.domain]));
  for (const c of map.contracts) {
    for (const u of c.consumers ?? []) {
      const allowed = limit(u.service, c.service);
      if (!allowed || allowed.has(u.channel)) continue;
      errors.push(`${u.service} uses ${c.service} over ${u.channel}, but services of ${domain.get(u.service)} may talk to services of ${domain.get(c.service)} ${onlyInWords(allowed)}. Change the channel, or allow it between the two domains.`);
    }
  }
  return errors;
}

/**
 * The services each service may call directly, through its client, its code or its address: those it uses over any
 * channel, except that between two domains the communication rule limits, only a use over HTTP or gRPC counts.
 */
export function directUsesOf(map: MapShape): Map<string, Set<string>> {
  const limit = limitOf(map);
  const out = new Map<string, Set<string>>();
  for (const c of map.contracts) {
    for (const u of c.consumers) {
      if (limit(u.service, c.service) && !DIRECT.has(u.channel)) continue;
      (out.get(u.service) ?? out.set(u.service, new Set()).get(u.service)!).add(c.service);
    }
  }
  return out;
}

/** The services some of `own` use, but only through events because of the communication rule: from each, to each. */
export function eventsOnly(map: MapShape, own: string[]): Array<{ from: string; to: string }> {
  const direct = directUsesOf(map);
  const mine = new Set(own);
  const out = new Map<string, { from: string; to: string }>();
  for (const c of map.contracts) {
    for (const u of c.consumers) {
      if (!mine.has(u.service)) continue;
      if (direct.get(u.service)?.has(c.service)) continue;
      out.set(`${u.service}\0${c.service}`, { from: u.service, to: c.service });
    }
  }
  return [...out.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}
