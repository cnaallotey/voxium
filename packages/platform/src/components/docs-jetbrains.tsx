import type { Guide } from "./docs";
import { Code, Note } from "./docs-bits";

/** The guide to the JetBrains plugin, which shows the rules in the IDEs built on the IntelliJ Platform. */

export const jetbrainsGuide: Guide = {
  slug: "jetbrains",
  group: "Working with Voxium",
  icon: "eye",
  title: "JetBrains plugin",
  summary: "See the rule violations of voxium/architecture.json as you type in IntelliJ IDEA, WebStorm, PyCharm, GoLand, Rider and other JetBrains IDEs.",
  sections: [
    ["requirements", "What it needs"],
    ["install", "Installing from a file"],
    ["shows", "What it shows"],
    ["typing", "Imports as you type"],
    ["fixes", "Quick fixes"],
    ["check", "Checking the project"],
    ["settings", "Settings"],
    ["safety", "What it runs"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <h2 id="requirements">What it needs</h2>
      <ul>
        <li>A JetBrains IDE of version 2024.3 or newer. The plugin uses only the part all of them share, so one file fits every IDE.</li>
        <li>
          Node.js 20 or newer. The plugin runs the same engine as <code>voxium check</code>, and that runs on Node.js.
        </li>
        <li>
          A <code>voxium/architecture.json</code> in the folder you open, or in a content root of the project.
        </li>
      </ul>

      <h2 id="install">Installing from a file</h2>
      <p>
        The plugin is not on the JetBrains Marketplace. It lives in <code>packages/jetbrains</code> of the Voxium repository, and you build the file
        to install yourself. That needs a JDK 21, and the first build downloads Gradle and an IDE to compile against, about 1 GB:
      </p>
      <Code label="From the root of the Voxium repository">{`npm install
cd packages/jetbrains
./gradlew buildPlugin`}</Code>
      <p>
        The file is <code>packages/jetbrains/build/distributions/voxium-0.0.1.zip</code>. In the IDE, open <strong>Settings › Plugins</strong>, choose{" "}
        <strong>Install Plugin from Disk</strong> from the gear menu and pick the file. Do not unpack it. To update, build it again and install the new
        file over the old one.
      </p>

      <h2 id="shows">What it shows</h2>
      <p>
        Each violation is highlighted at the module name of its import: as an error for a <code>block</code> rule and a warning for a{" "}
        <code>warn</code> rule. Hover over it to read the rule id, what is wrong, why the rule exists and how to fix it. For a layer, deny or cycle
        violation the same popup lists the layers and what the file may import. All rules are described in <a href="/docs/rules">Rules</a>.
      </p>
      <p>
        The <strong>Voxium</strong> tool window lists the violations of the whole project, also in files that are not open. Double-click one to go to
        it. The Voxium item in the status bar counts them. A rule about the whole file, such as the file size, shows on the first line, and expired
        exceptions show on <code>voxium/architecture.json</code>.
      </p>
      <Note>
        Violations accepted in <code>voxium/baseline.json</code> are hidden, as the check passes them. Exceptions a Team Leader granted are never
        shown.
      </Note>

      <h2 id="typing">Imports as you type</h2>
      <p>
        Unsaved changes are checked in the background a moment after you stop typing, and a newer edit replaces a check that still waits. A violation
        your edit makes, which the saved files do not have, says <strong>New import breaks a rule</strong>. JetBrains IDEs also save files by
        themselves, and from then on it is a violation like the others.
      </p>

      <h2 id="fixes">Quick fixes</h2>
      <p>Place the caret on a violation and press Alt+Enter (Option+Enter on a Mac):</p>
      <ul>
        <li>
          <strong>Import from … instead</strong> replaces a new import that reaches into a module past its <code>public_api</code> entry files with
          one of the entry file;
        </li>
        <li>
          <strong>Voxium: Explain the layer order</strong> shows the layers in a dialog;
        </li>
        <li>
          <strong>Voxium: Open LAYER01 in voxium/architecture.json</strong> goes to the rule.
        </li>
      </ul>

      <h2 id="check">Checking the project</h2>
      <p>
        <strong>Tools › Voxium › Check Project</strong>, or a click on the Voxium item in the status bar, reads every file and the rules again and sums
        up what it found. <strong>Show the Layer Order</strong> in the same menu works from any file. The plugin also reads the rules again whenever{" "}
        <code>voxium/architecture.json</code> or the baseline changes.
      </p>

      <h2 id="settings">Settings</h2>
      <p>
        They are in <strong>Settings › Tools › Voxium</strong> and apply to every project of the IDE. They are never read from a project.
      </p>
      <ul>
        <li>
          <strong>Check unsaved changes as you type</strong>, on by default. Off, files are checked when they are saved.
        </li>
        <li>
          <strong>Milliseconds to wait after the last keystroke</strong>, 400 by default.
        </li>
        <li>
          <strong>Also show violations accepted in voxium/baseline.json</strong>, off by default: they show as weak warnings.
        </li>
        <li>
          <strong>Node.js program</strong>, empty by default: the plugin takes the first one on your <code>PATH</code> that is new enough, then looks where Homebrew, nvm,
          Volta and the Node.js installers put it.
        </li>
      </ul>

      <h2 id="safety">What it runs</h2>
      <ul>
        <li>It starts one Node.js process for each open project with rules, which runs the engine inside the plugin and reads your files with git.</li>
        <li>It does nothing until you trust the project in the IDE.</li>
        <li>
          It never runs a Node.js or git that the opened project brings, such as one in <code>node_modules</code>, unless you choose it in the
          settings.
        </li>
        <li>It makes no network requests and collects nothing.</li>
      </ul>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>
          It is tested in IntelliJ IDEA and PyCharm on macOS. The other IDEs, Windows and Linux use the same parts but have not been tried.
        </li>
        <li>
          The rules are read, never changed. To change them, send a proposal, as described in <a href="/docs/rules-map">Changing the rules on the map</a>.
        </li>
        <li>It does not read the code from before your change, so an accepted cycle that your change shrinks can still show.</li>
        <li>
          Every folder to check needs its own <code>voxium/architecture.json</code> at its root.
        </li>
        <li>Highlights in the editor stop while the IDE is in Power Save Mode. The tool window still follows the checks.</li>
        <li>
          In remote development the plugin has to be installed on the host, where the code and Node.js are. This has not been tried.
        </li>
      </ul>
    </>
  ),
};
