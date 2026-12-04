import type { Architecture, CheckResult, UnparsedFile, Violation } from "./types.js";

/*
 * A check as SARIF 2.1.0, the format GitHub code scanning and other tools read. Each rule of the architecture is a rule
 * of the run, with its description and why; each violation that counts is a result on its file and line. Accepted debt
 * (baseline and exceptions) is left out, as in the github format, so code scanning shows what a change must fix. A
 * result carries the violation's id as a fingerprint, so an alert stays the same alert when lines move.
 */

export const SARIF_SCHEMA = "https://json.schemastore.org/sarif-2.1.0.json";
/** GitHub code scanning takes at most 25,000 results a run. */
export const MAX_SARIF_RESULTS = 25_000;
/** Rule ids of results that are about the check itself rather than a rule of the architecture. */
export const UNREAD_RULE = "VOXIUM-UNREAD";
export const EXPIRED_RULE = "VOXIUM-EXPIRED";

const HELP_URI = "https://voxium.clientra.tech/docs";

type Level = "error" | "warning";

export interface SarifRule {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  help: { text: string };
  helpUri: string;
  defaultConfiguration: { level: Level };
  properties: { tags: string[] };
}

export interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: Level;
  message: { text: string };
  locations: Array<{ physicalLocation: { artifactLocation: { uri: string; uriBaseId: "%SRCROOT%" }; region?: { startLine: number } } }>;
  partialFingerprints: Record<string, string>;
}

export interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: Array<{
    tool: { driver: { name: "Voxium"; version: string; informationUri: string; rules: SarifRule[] } };
    results: SarifResult[];
    invocations: Array<{ executionSuccessful: boolean; toolExecutionNotifications?: Array<{ level: "note"; message: { text: string } }> }>;
  }>;
}

export interface SarifInput {
  arch: Architecture;
  result: CheckResult;
  unparsed: UnparsedFile[];
  /** The version of the Voxium that checked. */
  version: string;
  /** Where the architecture file is, repo relative, for results about exceptions and overrides. */
  archFile: string;
}

/** A repo relative path as a SARIF URI: each part percent-encoded, so spaces and # survive. */
export function sarifUri(file: string): string {
  return file
    .replace(/^\.?\//, "")
    .split("/")
    // A lone surrogate, which encodeURIComponent refuses, becomes U+FFFD.
    .map((part) => encodeURIComponent(part.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD")))
    .join("/");
}

/** Text without characters that steer a terminal or a viewer; line breaks and tabs stay. */
const plain = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, " ").trim();

export function toSarif({ arch, result, unparsed, version, archFile }: SarifInput): SarifLog {
  const rules: SarifRule[] = [];
  const index = new Map<string, number>();
  const rule = (id: string, description: string, rationale: string, level: Level, tag: string): number => {
    const known = index.get(id);
    if (known !== undefined) return known;
    index.set(id, rules.length);
    rules.push({
      id,
      name: id.replace(/[^A-Za-z0-9]+/g, "_"),
      shortDescription: { text: plain(description) || id },
      fullDescription: { text: plain(description) || id },
      help: { text: plain(rationale) || plain(description) || id },
      helpUri: HELP_URI,
      defaultConfiguration: { level },
      properties: { tags: ["architecture", tag] },
    });
    return rules.length - 1;
  };
  // Every rule of the architecture is listed, so a tool can show the rules a run had even where none broke.
  for (const r of arch.rules) {
    if (r.type === "advisory") continue;
    rule(r.id, r.description, r.rationale, r.severity === "block" ? "error" : "warning", r.type);
  }

  const results: SarifResult[] = [];
  let dropped = 0;
  const push = (r: SarifResult) => {
    if (results.length < MAX_SARIF_RESULTS) results.push(r);
    else dropped++;
  };
  const at = (file: string, line?: number): SarifResult["locations"] => [
    {
      physicalLocation: {
        artifactLocation: { uri: sarifUri(file), uriBaseId: "%SRCROOT%" },
        ...(line && line > 0 ? { region: { startLine: Math.floor(line) } } : {}),
      },
    },
  ];

  const counted = (v: Violation) => !v.baseline && !v.excepted;
  for (const v of result.violations) {
    if (!counted(v)) continue;
    const level: Level = v.severity === "block" ? "error" : "warning";
    // A violation of a rule that is not in the architecture, which a check does not make, still gets a rule of its own.
    const ruleIndex = index.get(v.ruleId) ?? rule(v.ruleId, v.ruleId, v.rationale, level, "architecture");
    push({
      ruleId: v.ruleId,
      ruleIndex,
      level,
      message: { text: plain(`${v.message} Fix: ${v.fix}`) },
      locations: at(v.file, v.line),
      partialFingerprints: { "voxiumViolation/v1": v.id },
    });
  }

  if (result.expiredExceptions.length || result.expiredOverrides.length) {
    const i = rule(EXPIRED_RULE, "An exception or override has expired.", "Expired exceptions and overrides fail a check until they are renewed or removed, so accepted debt is looked at again.", "error", "expiry");
    for (const ex of result.expiredExceptions) {
      push({
        ruleId: EXPIRED_RULE,
        ruleIndex: i,
        level: "error",
        message: { text: plain(`The exception for ${ex.rule} on ${ex.file} (owner ${ex.owner}) expired on ${ex.expires}: ${ex.reason}. Renew it with a new date and reason, or fix the code and remove it.`) },
        locations: at(archFile),
        partialFingerprints: { "voxiumViolation/v1": `expired-exception:${ex.rule}:${ex.file}:${ex.expires}` },
      });
    }
    for (const o of result.expiredOverrides) {
      push({
        ruleId: EXPIRED_RULE,
        ruleIndex: i,
        level: "error",
        message: { text: plain(`The override of ${o.rule} (owner ${o.owner}) expired on ${o.expires}, so the rule is enforced again: ${o.reason}. Renew or remove the override.`) },
        locations: at(archFile),
        partialFingerprints: { "voxiumViolation/v1": `expired-override:${o.rule}:${o.expires}` },
      });
    }
  }

  if (unparsed.length) {
    const i = rule(UNREAD_RULE, "Code that could not be read, so its imports are not checked.", "A file whose imports are not known could carry any import past the rules, so a check is not complete until it can be read or is ignored.", "error", "completeness");
    for (const u of unparsed) {
      push({
        ruleId: UNREAD_RULE,
        ruleIndex: i,
        level: "error",
        message: { text: plain(`${u.file} ${u.reason}, so its imports are not checked. Fix the file, or add it to "ignore" in ${archFile} if it is not source code.`) },
        locations: at(u.file),
        partialFingerprints: { "voxiumViolation/v1": `unread:${u.file}` },
      });
    }
  }

  return {
    $schema: SARIF_SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: { driver: { name: "Voxium", version, informationUri: "https://voxium.clientra.tech", rules } },
        results,
        invocations: [
          {
            executionSuccessful: unparsed.length === 0,
            ...(dropped ? { toolExecutionNotifications: [{ level: "note" as const, message: { text: `${dropped} more result(s) were left out: code scanning takes at most ${MAX_SARIF_RESULTS} a run.` } }] } : {}),
          },
        ],
      },
    ],
  };
}
