// Runtime agnostic entry point. No node:* imports, safe for Cloudflare Workers.
// Disk helpers live in "@voxium/core/node".
export * from "./types.js";
export { buildGraphFromFiles, expandSymlinks, isSourcePath, IGNORE_DIRS, SOURCE_EXT } from "./graph.js";
export type { FileMap, BuildGraphOptions, ScanCache } from "./graph.js";
export { isConfigPath, readJsonc } from "./resolve.js";
export { isGoModPath, scanGo } from "./go.js";
export { extractImports, extractVueScript, findImports, scanImports, blankCommentsAndTemplates } from "./imports.js";
export type { FoundImport, ImportScan, ManyImports, OpaqueImport, ScanOptions } from "./imports.js";
export { checkArchitecture, failing, uncheckedPaths, unparsedFiles, assignModules, findCycles, fileDependencies, moduleConnections, moduleDependencies, needsConnections } from "./check.js";
export type { Dependency } from "./check.js";
export { locateCycle } from "./cycles.js";
export { inferArchitecture, orderLayers, detectBuildOutput, detectFrameworks, rateArchitecture, defaultRules, layersDescription } from "./infer.js";
export { applyTemplate, isTemplateName, TEMPLATE_NAMES } from "./templates.js";
export type { TemplateName } from "./templates.js";
export { addedPathErrors, applyEdits, globCost, globWork, MAX_GLOB_WORK, referencedModules } from "./edit.js";
export type { ArchitectureEdits, ModuleEdit, RuleEdit, EditCounts, EditResult } from "./edit.js";
export { validateArchitecture, exceptionErrors, EVERY_MODULE, NAMING_STYLES, DATA_RULE_ID, URLS_RULE_ID, MAX_READERS, readersErrors } from "./schema.js";
export { namingProblem, nameStem } from "./conventions.js";
export {
  renderAgentRules,
  renderWorkflow,
  workflowHasCodeScanning,
  renderCodeowners,
  upsertBlock,
  mergeMcpConfig,
  parseCliPackage,
  cliPackageInWorkflow,
  buildSetupFiles,
  renderCursorRules,
  renderGitlabCi,
  renderPreCommit,
  expectedBlock,
  BLOCK_START,
  BLOCK_END,
  PRE_COMMIT_PATH,
  CODEOWNERS_PATH,
} from "./generate.js";
export { dependencyCruiserRules, renderDependencyCruiser, globSource, DEPCRUISE_FILE_PATH } from "./depcruise.js";
export type { CruiserRule } from "./depcruise.js";
export type { SetupFilesInput, WorkflowOptions } from "./generate.js";
export { compileGlobs, globToRegExp, matchesAny, matchesGlob } from "./glob.js";
export {
  ARCH_FILE_PATH,
  BASELINE_FILE_PATH,
  WORKFLOW_FILE_PATH,
  GITLAB_FILE_PATH,
  PROTECTED_FILES,
  AGENT_FILES,
  CURSOR_RULES_PATH,
  CURSOR_FRONTMATTER,
  parseBaseline,
  tightenBaseline,
  findProtectedChanges,
  blockState,
  agentFileState,
  blockLabel,
  isBlockLabel,
  blocksToCompare,
  changedBlocks,
} from "./protect.js";
export type { ProtectedContents, BlockState } from "./protect.js";
export { describeRuleChanges } from "./changes.js";
export { MAX_OWNERS, OWNER, ownedChange, ownerIsLogin, ownerTeam, ownersErrors } from "./owners.js";
export type { OwnedPart } from "./owners.js";
export { advisoryRules, cleanFindings, diffParts, MAX_ADVISORY_RULES, MAX_DIFF_CHARS, MAX_FINDINGS, MAX_PARTS, numberedPatch, parseUnifiedDiff, review, reviewRequest } from "./review.js";
export type { AdvisoryRule, CallModel, DiffFile, Finding, Review } from "./review.js";
export { toSarif, sarifUri, SARIF_SCHEMA, MAX_SARIF_RESULTS, UNREAD_RULE, EXPIRED_RULE } from "./sarif.js";
export type { SarifLog, SarifInput, SarifResult, SarifRule } from "./sarif.js";
export {
  CONTRACT_KINDS,
  CONTRACT_UNREADABLE,
  contractPathOk,
  MAX_CONTRACTS,
  MAX_CONTRACT_BYTES,
  contractLabel,
  contractPathOf,
  contractsOf,
  diffContract,
  findContractChanges,
  isContractLabel,
} from "./contracts.js";
export { CHANNELS, consumerName, repoNameOk, serviceNameOk } from "./contracts.js";
export type { Channel, ContractConsumer, ContractDef, ContractDiff, ContractKind } from "./contracts.js";
export { callFindings, findManifestRefs, findServiceRefs, isManifestPath, refNames } from "./calls.js";
export { DATA_KINDS, dataNameOk, findTableWrites, findUnclearWrites, isDataPath, isSqlPath, MAX_DATA, sameTable, tableNameOk } from "./data.js";
export { findOrmWrites, isPrismaPath, modelTables } from "./orm.js";
export { findOrmReads, findReceives, findTableReads } from "./reads.js";
export { describeInfraCheck, infraFindings, INFRA_CHECK_KINDS, isInfraPath, MAX_TF_BYTES, terraformOf } from "./infra.js";
export type { InfraCheck, InfraFinding, TerraformGraph, TfBlock } from "./infra.js";
export { parseHcl } from "./hcl.js";
export { changeCoupling, changesWith, couplingNotes, HIDDEN_CONFIDENCE, MAX_FILES_PER_COMMIT, MIN_TOGETHER } from "./coupling.js";
export type { CouplingOptions, CouplingReport, FileCoupling, ModuleCoupling } from "./coupling.js";
export type { HclBlock, HclValue } from "./hcl.js";
export { findSends, sameTarget } from "./sends.js";
export type { DataKind } from "./data.js";
export { applySystemMap, dataRule, inSystemMap, urlsRule, MAX_MAP_BYTES, MAX_MAP_CONTRACTS, MAX_SERVICES, systemMapErrors, systemSlice } from "./system.js";
export { draftSystemMap, MAX_DRAFT_FILE_BYTES, wantForDraft } from "./system-draft.js";
export { channelsInWords, communicationErrors, domainsOf, onlyInWords, limitOf, MAX_DOMAIN_PAIRS, MAX_DOMAINS } from "./communication.js";
export type { DomainAllowance, SystemCommunication } from "./communication.js";
export type { DraftEvidence, RepoSnapshot, SystemDraft } from "./system-draft.js";
export type { SystemApplied, SystemConsumer, SystemContract, SystemDataItem, SystemMap, SystemMapVersion, SystemService } from "./system.js";
export {
  getArchitectureSummary,
  getRulesForPath,
  checkImport,
  checkChange,
  checkServiceCall,
  getSystemContext,
  createProposal,
  parseProposal,
  MAX_PROPOSAL_BYTES,
} from "./tools.js";
export type { ToolContext, ChangedFile, ProposalInput, Proposal, ProposalChange, ParsedProposal } from "./tools.js";
export { buildSnapshot, forbiddenEdge, MAX_DEBT_GROUPS, MAX_SNAPSHOT_BYTES } from "./snapshot.js";
export type { DebtGroup, ServiceCall, Snapshot } from "./snapshot.js";
export { applyOrgRules, effectiveRules, matchesOrgRule, orgRuleErrors, overrideErrors, MAX_ORG_RULES, MAX_OVERRIDES, ORG_PREFIX, ORG_RULE_TYPES } from "./org.js";
export type { OrgApplied, OrgRuleSet } from "./org.js";
