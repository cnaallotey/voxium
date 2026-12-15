# Voxium for JetBrains IDEs

Shows the architecture rule violations of `voxium/architecture.json` as you type in IntelliJ IDEA, WebStorm, PyCharm,
GoLand, Rider and the other IDEs built on the IntelliJ Platform, with the same engine as `voxium check`, the Voxium
check on pull requests and the VS Code extension.

- Every violation is highlighted at its import with its rule id, what is wrong, why the rule exists and how to fix it. A
  `block` rule is an error and a `warn` rule a warning.
- Unsaved edits are checked too, in the background. A violation they make says "New import breaks a rule".
- Quick fixes import a module's entry file instead of one of its insides, explain the layer order, and open the rule in
  `voxium/architecture.json`.
- The **Voxium** tool window lists every violation of the project, and the status bar counts them.
- **Tools › Voxium › Check Project** reads every file and the rules again and sums up what it found.
- Violations accepted in `voxium/baseline.json` are hidden unless the settings say otherwise.

Needs an IDE of version 2024.3 or newer and Node.js 20 or newer. The plugin is not on the JetBrains Marketplace.

## Build and install

Needs JDK 21 and Node.js. The first build downloads Gradle and an IDE to compile against, about 1 GB.

```bash
npm install                 # once, at the root of the repository
cd packages/jetbrains
./gradlew buildPlugin       # build/distributions/voxium-0.0.1.zip
```

In the IDE: **Settings › Plugins › gear menu › Install Plugin from Disk**, and pick the zip.

| Command | What it does |
| --- | --- |
| `./gradlew test` | The tests, some of them in an IDE without a window |
| `./gradlew testCurrentIde` | The same tests in the current release |
| `./gradlew verifyPlugin` | The plugin verifier against the oldest and the current release, about 1.5 GB more |
| `./gradlew runIde` | The oldest supported IDE in a sandbox, with the plugin in it |
| `./gradlew runCurrentIde` | The same with the current release |
| `npm run test:jetbrains` | The engine's side, from the root of the repository |

If Gradle runs on another Java, point `JAVA_HOME` at a JDK 21. It downloads none by itself.

## Settings

**Settings › Tools › Voxium**, for the whole IDE and never read from a project:

| Setting | Default | What it does |
| --- | --- | --- |
| Check unsaved changes as you type | on | Off: check on save. |
| Milliseconds to wait after the last keystroke | `400` | |
| Also show violations accepted in voxium/baseline.json | off | Shown as weak warnings. |
| Node.js program | empty | Empty: the first on the `PATH` that is new enough, then the usual places of Homebrew, nvm, Volta and the installers. |

## How it is built

`engine/` is the Node.js side. It wraps the engine of the VS Code extension (`packages/vscode/src/engine.ts`, which has
no VS Code in it) in a process that reads one JSON request per line and answers the same way. `engine/bundle.mjs` makes
one file of it, which the plugin brings along. It is bundled, and not the project's installed CLI, so that a project
cannot bring the program that runs, the plugin and the engine always fit, and a keystroke rereads one file instead of
starting a process that reads them all.

`src/main/java/…/engine` is the Java side of that: the messages, the process, finding Node.js and placing a violation in
a text. It uses nothing of the IDE. The package above it hands the results to the IDE.

The process starts once the project is trusted and has rules, gets its program and arguments as a list and never through
a shell, and ends when the project closes. A Node.js or git inside the opened project is passed over. Nothing makes a
network request.

`packages/jetbrains` has no `package.json`, so npm does not take it for a workspace.
