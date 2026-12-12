import type { Guide } from "./docs";
import { Code, Note } from "./docs-bits";

/** The guide to the VS Code extension, which shows the rules as you type. */

export const vscodeGuide: Guide = {
  slug: "vscode",
  group: "Working with Voxium",
  icon: "eye",
  title: "VS Code extension",
  summary: "See the rule violations of voxium/architecture.json as you type, with the rule, its reason and a fix, before the check on the pull request does.",
  sections: [
    ["install", "Running the extension"],
    ["diagnostics", "What it shows"],
    ["typing", "Imports as you type"],
    ["layers", "The layer order"],
    ["check", "Checking the workspace"],
    ["settings", "Settings"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <h2 id="install">Running the extension</h2>
      <p>
        The extension is not on the Marketplace yet. It lives in <code>packages/vscode</code> of the Voxium repository. Build it, then open the
        repository in VS Code and start <strong>Run the Voxium extension</strong> from Run and Debug, or press F5:
      </p>
      <Code label="From the root of the Voxium repository">{`npm install
npm run build -w @voxium/core
npm run build -w voxium-vscode`}</Code>
      <p>
        A second window, the Extension Development Host, opens with the extension loaded. Open any folder with a <code>voxium/architecture.json</code>{" "}
        in it. To install it in your own VS Code instead, run <code>npm run package -w voxium-vscode</code> and choose{" "}
        <strong>Install from VSIX</strong> in the Extensions view.
      </p>

      <h2 id="diagnostics">What it shows</h2>
      <p>
        It checks your files with the same engine as <code>voxium check</code> and the check on pull requests, against the rules in your
        repository. Each violation appears in the editor and in the Problems panel:
      </p>
      <ul>
        <li>
          with its rule id, such as <code>LAYER01</code> or <code>CYCLE01</code>, which links to <a href="/docs/rules">Rules</a>;
        </li>
        <li>
          as an error for a <code>block</code> rule and a warning for a <code>warn</code> rule;
        </li>
        <li>with what is wrong, why the rule exists (its rationale) and how to fix it.</li>
      </ul>
      <p>
        An import is underlined at its module name. A rule about the whole file, such as the file size, shows on the first line. A file that cannot be
        read to its end is an error too, since what it imports is not known. Expired exceptions show on <code>voxium/architecture.json</code>.
      </p>
      <Note>
        Violations accepted in <code>voxium/baseline.json</code> are hidden, as the check passes them. Exceptions a Team Leader granted are never
        shown.
      </Note>

      <h2 id="typing">Imports as you type</h2>
      <p>
        Unsaved changes are checked a moment after you stop typing. A violation your edit makes, which the saved files do not have, says{" "}
        <strong>New import breaks a rule</strong>. It is the answer the <code>check_import</code> tool gives an agent, shown where you type. When the
        import reaches into a module past its <code>public_api</code> entry files, a quick fix replaces it with an import of the entry file.
      </p>

      <h2 id="layers">The layer order</h2>
      <p>
        Hover over a layer, deny or cycle violation to see the layers top to bottom, which modules the file may import and which it must not, by
        which rule. The quick fix <strong>Voxium: Explain the layer order</strong> shows the same in a dialog, and{" "}
        <strong>Open LAYER01 in voxium/architecture.json</strong> jumps to the rule. The command <strong>Voxium: Show the layer order</strong> works
        from any file.
      </p>

      <h2 id="check">Checking the workspace</h2>
      <p>
        <strong>Voxium: Check workspace</strong>, from the Command Palette or the Voxium item in the status bar, reads every file and the rules again
        and sums up what it found. The extension also reads the rules again whenever <code>voxium/architecture.json</code> or the baseline changes.
      </p>

      <h2 id="settings">Settings</h2>
      <ul>
        <li>
          <code>voxium.checkOnType</code>, on by default: check unsaved changes. Off, files are checked when you save them.
        </li>
        <li>
          <code>voxium.typingDelay</code>, 400 by default: milliseconds after the last keystroke before checking.
        </li>
        <li>
          <code>voxium.showAcceptedDebt</code>, off by default: show baseline violations too, as information.
        </li>
      </ul>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>
          The rules are read, never changed. To change them, send a proposal, as described in <a href="/docs/rules-map">Changing the rules on the map</a>.
        </li>
        <li>It does not read the code from before your change, so an accepted cycle that your change shrinks can still show.</li>
        <li>Each workspace folder needs its own <code>voxium/architecture.json</code> at its root.</li>
      </ul>
    </>
  ),
};
