# Voxium for VS Code

Shows the architecture rule violations of `voxium/architecture.json` as you type, with the same engine as `voxium check`
and the Voxium check on pull requests.

- Every violation is a diagnostic with its rule id (`LAYER01`, `CYCLE01`, …). A `block` rule is an error and a `warn`
  rule a warning. The message says what is wrong, why the rule exists and how to fix it.
- Unsaved edits are checked too. An import you just typed that breaks a rule says so ("New import breaks a rule"). When
  it reaches into a module's insides past its `public_api` entries, a quick fix imports the entry file instead.
- Hover over a layer or cycle violation to see the layer order and what the file may import. The quick fix
  **Voxium: Explain the layer order** shows the same in a dialog, and **Open LAYER01 in voxium/architecture.json** jumps
  to the rule.
- **Voxium: Check workspace** reads every file and the rules again and sums up what it found.
- Violations accepted in `voxium/baseline.json` are hidden, as `voxium check` passes them. Turn on
  `voxium.showAcceptedDebt` to see them as information. Exceptions a Team Leader granted are never shown, and expired
  ones show on `voxium/architecture.json`.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `voxium.checkOnType` | `true` | Check unsaved changes as you type. Off: check on save. |
| `voxium.typingDelay` | `400` | Milliseconds after the last keystroke before checking. |
| `voxium.showAcceptedDebt` | `false` | Also show baseline violations, as information. |

## Run it from this repository

```bash
npm install
npm run build -w @voxium/core
npm run build -w voxium-vscode
```

Then open the repository in VS Code, choose **Run and Debug › Run the Voxium extension** (or press F5). A second window,
the Extension Development Host, opens on this repository with the extension loaded.

To build a `.vsix` to install by hand: `npm run package -w voxium-vscode`, then **Extensions › … › Install from VSIX**.

## How it is built

`src/extension.cts` is the only file that uses VS Code. It is CommonJS, as VS Code loads extensions, and imports the
engine (`src/engine.ts`, an ES module like `@voxium/core`) with `import()`. The engine turns the results of the check
into findings (`src/findings.ts`), explains the layer order (`src/layers.ts`) and keeps the saved files and the unsaved
text of open editors (`src/project.ts`). Those are tested with Vitest, without VS Code: `npm test -w voxium-vscode`.

What it reads differs from `voxium check` in two small ways: it does not look at the code from before a change for
accepted cycles, and it reads only source and config files, not the paths of every file of the tree.
