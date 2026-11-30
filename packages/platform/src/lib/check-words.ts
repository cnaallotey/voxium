/*
 * How a pull request check reads to someone who is not an engineer. The raw text Voxium posts on GitHub stays available
 * on the pages, behind a details box.
 */
/** A check's result in one plain sentence, from its state, its new rule breaks and the text it posted on GitHub. */
export function checkInWords(state: string, breaks: number, posted: string): string {
  const rulesChanged = /architecture\.json|baseline|agent rules|Voxium block|workflow/i.test(posted);
  const needsApproval = /needs .*approval/i.test(posted);
  if (state === "success") return rulesChanged ? "Passed. It changes the rules, and that change was approved." : "Passed. No new rule breaks.";
  if (state === "pending") return "Being checked now.";
  if (state === "error") return "Voxium could not check it. Open it to see why.";
  const parts: string[] = [];
  if (breaks > 0) parts.push(`${breaks} new rule ${breaks === 1 ? "break" : "breaks"}`);
  if (needsApproval) parts.push("it changes the rules and needs approval from an Owner or Team Leader");
  if (!parts.length) return "Failed. Open it to see why.";
  const text = parts.join(", and ");
  return `Failed: ${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
