import { healthOf, MAX_UNREAD_SHARE, MIN_FILES, REASON_TEXT, WEIGHTS, type HealthFacts, type ReasonKey } from "@/lib/health";
import type { Guide } from "./docs";
import { Code, Note } from "./docs-bits";

/** The guide to the architecture health score. Its numbers come from the formula itself, so they cannot drift apart. */

const WHAT: Record<ReasonKey, string> = {
  fresh: "New rule breaks on the main branch, of rules that block. They got past the check.",
  known: "Known issues: breaks accepted as debt in the baseline.",
  cycles: "Cycles between modules, new or known.",
  expired: "Exceptions, and overrides of organization rules, that have run out. Each makes every pull request fail.",
  warnings: "Breaks of rules that only warn.",
  opaque: "Files with opaque imports, which hide what they load.",
  unread: "Files that could not be read or parsed, where a problem would not be seen.",
  rise: "More new and known issues than about four weeks before.",
};
const PER = { files: "per 100 files", modules: "per 10 modules", each: "in all" } as const;

const base: HealthFacts = { files: 200, modules: 8, fresh: 0, known: 0, warnings: 0, cycles: 0, opaque: 0, unread: 0, expired: 0, rise: 0, rules: 5 };
const EXAMPLES: Array<[string, Partial<HealthFacts>]> = [
  ["200 files, nothing found", {}],
  ["200 files, 10 known issues", { known: 10 }],
  ["200 files, 60 known issues, a cycle and 20 warnings", { known: 60, cycles: 1, warnings: 20 }],
  ["200 files, 6 new rule breaks", { fresh: 6 }],
  ["2,000 files, 60 new rule breaks", { files: 2000, modules: 20, fresh: 60 }],
  ["200 files, 40 known issues, 8 of them since last month, and 2 expired exceptions", { known: 40, rise: 8, expired: 2 }],
];
const example = (f: Partial<HealthFacts>) => {
  const h = healthOf({ ...base, ...f });
  return h.ok ? { score: h.score, why: h.reasons.map((r) => `${REASON_TEXT[r.key](r.count)}: ${r.lost}`).join(", ") || "nothing" } : { score: 0, why: "" };
};

export const healthScore: Guide = {
  slug: "health-score",
  group: "Working with Voxium",
  icon: "chart",
  title: "Architecture health score",
  summary: "One number from 0 to 100 that says how well a main branch keeps to its architecture, what cost points, and how to raise it.",
  sections: [
    ["formula", "How it is worked out"],
    ["examples", "Examples"],
    ["raise", "How to raise it"],
    ["missing", "When there is no score"],
    ["organization", "The organization's score"],
    ["history", "Change over time"],
    ["badge", "A badge for the README"],
    ["data", "What Voxium keeps"],
  ],
  body: (
    <>
      <p>
        Each analysis of the main branch gives a repository a health score. It is on the repository&apos;s page, on its <strong>Trend</strong> page, on
        the organization&apos;s overview and in the weekly email, on every plan.
      </p>

      <h2 id="formula">How it is worked out</h2>
      <p>
        Every repository starts at 100 and loses points for what the analysis found. Each reason has a most it can cost. The first problems cost the
        most and each further one a little less, so every fix raises the score and one kind of problem cannot hide the others.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>What costs points</th><th>At most</th><th>Half of that is lost at</th></tr>
          </thead>
          <tbody>
            {(Object.keys(WEIGHTS) as ReasonKey[]).map((k) => (
              <tr key={k}>
                <td>{WHAT[k]}</td>
                <td>{WEIGHTS[k].most}</td>
                <td>{WEIGHTS[k].half} {PER[WEIGHTS[k].per]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Code label="Points lost for one reason">{"most × amount ÷ (amount + half), rounded up to a whole point"}</Code>
      <ul>
        <li>
          The amount is counted against the size of the code, so a large repository is not worse off for being large: 60 rule breaks in 2,000 files cost
          what 6 cost in 200. Fewer than {MIN_FILES} files count as {MIN_FILES}.
        </li>
        <li>Expired exceptions are not: one is enough to make every pull request fail, however large the code is.</li>
        <li>Each break counts once. A cycle or an opaque import costs points under its own name, not as a new or known issue as well.</li>
        <li>What an exception covers costs nothing until the exception ends.</li>
        <li>Anything found costs at least 1 point, so 100 means nothing was found. The score never goes below 0.</li>
      </ul>
      <Note>
        The score judges the code by the rules you have, not the rules themselves. Cycles and opaque imports count only when a rule looks for them, and a
        looser architecture scores higher.
      </Note>

      <h2 id="examples">Examples</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Repository</th><th>Score</th><th>Points lost</th></tr>
          </thead>
          <tbody>
            {EXAMPLES.map(([name, f]) => {
              const { score, why } = example(f);
              return (
                <tr key={name}>
                  <td>{name}</td>
                  <td>{score}</td>
                  <td>{why}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h2 id="raise">How to raise it</h2>
      <p>
        The repository&apos;s page names the one or two things that would raise the score most, with a link to where each is dealt with:{" "}
        <a href="/docs/debt-paydown">debt paydown</a> for known issues, the map for cycles, the list of exceptions for those that have run out.
      </p>

      <h2 id="missing">When there is no score</h2>
      <p>Voxium shows no number, and says why, when:</p>
      <ul>
        <li>the repository is not set up, or its main branch has not been analysed yet;</li>
        <li>the last analysis ended in an error. An older number is not shown in its place;</li>
        <li>more than {MAX_UNREAD_SHARE * 100}% of the files could not be read, or Voxium cannot tell how many;</li>
        <li>there are no code files, or no rules that a check can judge.</li>
      </ul>

      <h2 id="organization">The organization&apos;s score</h2>
      <p>
        It is the average of its repositories&apos; scores, where each counts by its number of files (at least {MIN_FILES}), rounded down. Repositories
        without a score are left out, and the page says how many count. Only repositories you can open are in it, so two people can see different
        numbers. GitLab projects and Bitbucket repositories have no score yet.
      </p>

      <h2 id="history">Change over time</h2>
      <p>
        The change over a week compares with the score that stood seven days ago. Each score is kept with the version of the formula that gave it and is
        never worked out again: if the formula changes, earlier scores stay as they were, and scores of different versions are not compared. Scores are
        kept from the first analysis after this feature was added.
      </p>

      <h2 id="badge">A badge for the README</h2>
      <p>
        An Owner, or a Team Leader of the repository, with write access can turn on a badge under the repository&apos;s <strong>Settings</strong>. It is
        off until then. The settings page gives the line to paste into the README.
      </p>
      <ul>
        <li>Anyone who has the badge&apos;s address sees the score, also when the repository is private. The address is random and cannot be guessed.</li>
        <li>It shows the number, or that there is no score yet, and nothing else: no name, no reasons, no date.</li>
        <li>
          Turning it off or giving it a new address stops the old one at once. An address that was turned off answers exactly like one that never was.
          Image caches, such as GitHub&apos;s, may show the old picture for some minutes more.
        </li>
      </ul>

      <h2 id="data">What Voxium keeps</h2>
      <p>
        With each analysis: the score, the version of the formula, how many files could not be read, and how many issues were added or removed in four
        weeks. For a badge: its address, who turned it on and when. No code. Turning a badge on or off and renewing its address go into the activity log.
      </p>
    </>
  ),
};
