/**
 * Everything the extension uses that is not VS Code, in one ES module. The extension's entry is CommonJS, as VS Code
 * loads it, and imports this with a literal import(), since @voxium/core is an ES module.
 */
export { Project, type CheckOptions, type Report } from "./project.js";
export { layerOrder, moduleOf, type LayerOrder } from "./layers.js";
export { byFile, formatMessage, importRange, relativeSpecifier, summarize, summaryText, type Finding, type Level } from "./findings.js";
export { ARCH_FILE_PATH, BASELINE_FILE_PATH, IGNORE_DIRS } from "@voxium/core";
