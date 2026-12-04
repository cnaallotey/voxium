import fs from "node:fs";
import path from "node:path";
import { failing, toSarif } from "@voxium/core";
import { ARCH_FILE } from "@voxium/core/node";
import type { Architecture, CheckResult, UnparsedFile, Violation } from "@voxium/core";
import { VERSION } from "./version.js";

/*
 * How the CLI prints a check: text for people, JSON, GitHub's workflow commands, or SARIF for code scanning.
 */

export type Format = "text" | "json" | "github" | "sarif";
export const FORMATS: readonly Format[] = ["text", "json", "github", "sarif"];

/** Names from the project must not be able to end a line, or to steer the terminal. */
export const oneLine = (s: string) =>
  s.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, (c) => (c === "\n" ? "\\n" : c === "\r" ? "\\r" : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));

/** GitHub takes a line that starts with "::", after any spaces, and "##[" anywhere, for a command. */
const notACommand = (s: string) => s.replace(/::/g, "%3A%3A").replace(/##\[/g, "##%5B");

export type Print = (line: string) => void;
export const print: Print = (line) => console.log(oneLine(line));
export const printInLog: Print = (line) => print(notACommand(line));

function printViolation(v: Violation, print: Print): void {
  const tag = v.baseline ? " (baseline)" : v.excepted ? " (excepted)" : "";
  print(`  ${v.severity === "block" ? "ERROR" : "WARN "} ${v.ruleId}${tag}  ${v.file}${v.line ? `:${v.line}` : ""}`);
  print(`         ${v.message}`);
  if (!v.baseline && !v.excepted) {
    print(`         Fix: ${v.fix}`);
    print(`         Why: ${v.rationale}`);
  }
}

/** The result of a check, and the files that keep it from being complete. */
export interface TreeCheck {
  result: CheckResult;
  unparsed: UnparsedFile[];
  /** The rules the code was checked by, for the rules of a SARIF run. */
  arch: Architecture;
}

function reportText({ result, unparsed }: TreeCheck, print: Print): void {
  const fresh = result.violations.filter((v) => !v.baseline && !v.excepted);
  const old = result.violations.filter((v) => v.baseline || v.excepted);
  const { stats } = result;
  const unresolved = stats.unresolved ? `, ${stats.unresolved} that lead to no file` : "";
  console.log(`Checked ${stats.files} files (${stats.assigned} in ${stats.modules} modules, ${stats.edges} imports${unresolved}).`);
  if (fresh.length) {
    console.log(`\nNew violations: ${fresh.length}`);
    for (const v of fresh) printViolation(v, print);
  }
  if (result.expiredExceptions.length) {
    console.log(`\nExpired exceptions: ${result.expiredExceptions.length}`);
    for (const ex of result.expiredExceptions) {
      print(`  ${ex.rule} ${ex.file} (owner ${ex.owner}, expired ${ex.expires}): ${ex.reason}`);
    }
  }
  if (result.expiredOverrides.length) {
    console.log(`\nExpired overrides, whose rules are enforced again: ${result.expiredOverrides.length}`);
    for (const o of result.expiredOverrides) print(`  ${o.rule} (owner ${o.owner}, expired ${o.expires}): ${o.reason}`);
  }
  if (old.length) console.log(`\nAccepted debt (baseline or exceptions): ${old.length}`);
  if (unparsed.length) {
    console.log(`\nCould not be read, so their imports are not checked: ${unparsed.length}`);
    for (const u of unparsed) print(`  ${u.file} ${u.reason}`);
    console.log(`  Fix the code or config file, or add files that are not source code to "ignore" in ${ARCH_FILE}.`);
  }
  const bad = failing(result);
  if (unparsed.length && !bad.length) console.log("\nINCOMPLETE: not all code could be checked.");
  else console.log(bad.length ? `\nFAILED: ${bad.length} blocking violation(s).` : "\nPASSED: no new blocking violations.");
}

/** GitHub reads these lines as commands, so names from the project must not be able to end one or start another. */
export const ghText = (s: string) => oneLine(s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A"));
export const ghProperty = (s: string) => ghText(s).replace(/:/g, "%3A").replace(/,/g, "%2C");

function reportGithub(check: TreeCheck): void {
  const { result, unparsed } = check;
  for (const v of result.violations) {
    if (v.baseline || v.excepted) continue;
    const level = v.severity === "block" ? "error" : "warning";
    const msg = `${v.ruleId}: ${v.message} Fix: ${v.fix}`.replace(/\r?\n/g, " ");
    console.log(`::${level} file=${ghProperty(v.file)}${v.line ? `,line=${v.line}` : ""}::${ghText(msg)}`);
  }
  for (const ex of result.expiredExceptions) {
    console.log(`::error::${ghText(`Expired exception for ${ex.rule} on ${ex.file} (owner ${ex.owner}).`)}`);
  }
  for (const o of result.expiredOverrides) {
    console.log(`::error::${ghText(`Expired override of ${o.rule} (owner ${o.owner}). The rule is enforced again; renew or remove the override.`)}`);
  }
  for (const u of unparsed) console.log(`::error file=${ghProperty(u.file)}::${ghText(`${u.file} ${u.reason}, so its imports are not checked.`)}`);
  reportText(check, printInLog);
}

/** The check as SARIF, for GitHub code scanning and other tools. */
function sarifText({ arch, result, unparsed }: TreeCheck): string {
  return JSON.stringify(toSarif({ arch, result, unparsed, version: VERSION, archFile: ARCH_FILE }), null, 2);
}

export function report(check: TreeCheck, format: Format, sarifFile?: string): number {
  const { result, unparsed } = check;
  if (format === "json") console.log(JSON.stringify({ ...result, cycles: undefined, unparsed }, null, 2));
  else if (format === "github") reportGithub(check);
  else if (format === "sarif") console.log(sarifText(check));
  else reportText(check, print);
  if (sarifFile) {
    const file = path.resolve(sarifFile);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${sarifText(check)}\n`);
    // On stderr, so that the json and sarif formats stay what they are.
    console.error(oneLine(`SARIF written to ${sarifFile}.`));
  }
  if (unparsed.length) return 2;
  return failing(result).length > 0 || result.expiredExceptions.length > 0 || result.expiredOverrides.length > 0 ? 1 : 0;
}

