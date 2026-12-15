import type { OpaqueImport } from "./imports.js";
import type { ContractDef } from "./contracts.js";
import type { InfraCheck, TerraformGraph } from "./infra.js";

export type Severity = "block" | "warn";

export type NamingStyle = "kebab" | "camel" | "pascal" | "snake";

export interface ModuleDef {
  /** Glob patterns relative to the repo root. First matching module wins. */
  paths: string[];
  description?: string;
  /**
   * GitHub logins or teams of the organization ("@acme/payments") who may approve changes to the rules about this
   * module alone and to the contracts it owns (owners.ts).
   */
  owners?: string[];
}

/** Where an organization rule came from: the version of the organization's rule set it was copied from. */
export interface OrgMark {
  version: number;
}

export type Rule = (
  | { id: string; type: "layers"; description: string; rationale: string; severity: Severity }
  | { id: string; type: "no_cycles"; description: string; rationale: string; severity: Severity }
  | {
      id: string;
      type: "deny_dependency";
      from: string;
      to: string;
      description: string;
      rationale: string;
      severity: Severity;
    }
  | {
      id: string;
      type: "deny_external";
      /** A module, or "*" for every module except those in `except`. */
      module: string;
      packages: string[];
      except?: string[];
      description: string;
      rationale: string;
      severity: Severity;
    }
  /** File names matching `files`, in a module or in every file ("*"), are written in one style. */
  | {
      id: string;
      type: "naming";
      module: string;
      files: string;
      style: NamingStyle;
      /** Endings of a name that are left out before its style is judged, such as "_test". */
      ignoreSuffixes?: string[];
      description: string;
      rationale: string;
      severity: Severity;
    }
  /** Files matching `files` belong in one of these modules. */
  | { id: string; type: "placement"; files: string; modules: string[]; description: string; rationale: string; severity: Severity }
  /** Other modules may only import the files of a module that match one of its entries. */
  | { id: string; type: "public_api"; module: string; entries: string[]; description: string; rationale: string; severity: Severity }
  /** Loading a module that cannot be told from the code. */
  | { id: string; type: "no_opaque_imports"; description: string; rationale: string; severity: Severity }
  /**
   * A rule in words that no static check can express, such as "controllers stay thin". The platform can have a model
   * review a pull request's diff against it, reported as the voxium/advisory status. It never blocks: its severity is
   * always warn, and voxium check does not evaluate it.
   */
  | { id: string; type: "advisory"; description: string; rationale: string; severity: Severity }
  /**
   * Services that share a repository, each with its folders, and which may import which. An import from one service's
   * files into another's that `allowed` does not list breaks it. Files in no service, and imports within one, are free.
   */
  | {
      id: string;
      type: "service_dependency";
      services: Array<{ name: string; paths: string[] }>;
      allowed: Array<{ from: string; to: string }>;
      description: string;
      rationale: string;
      severity: Severity;
    }
  /**
   * Which service owns each table, and the services this repository is. A file may write a table only when it is the
   * code of the owning service. With one service, every file of the repository is its code; with several, their folders
   * say whose each file is. See dataFindings.
   */
  | {
      id: string;
      type: "data_ownership";
      /** At least one of tables, topics and buckets has an entry. */
      tables?: DataOwnership[];
      topics?: DataOwnership[];
      buckets?: DataOwnership[];
      services: Array<{ name: string; paths?: string[] }>;
      description: string;
      rationale: string;
      severity: Severity;
    }
  /**
   * Calls to other services by URL, address, environment variable or manifest link: the services this repository is,
   * which of them uses which service, and the services references are judged against. See callFindings.
   */
  | {
      id: string;
      type: "service_calls";
      services: Array<{ name: string; paths?: string[] }>;
      uses: Array<{ from: string; to: string }>;
      known: string[];
      description: string;
      rationale: string;
      severity: Severity;
    }
  /**
   * Guardrails on the Terraform code in `files` (every .tf file when absent): tags each resource needs, and what may not
   * be open to the public or the internet, or exist at all. See infraFindings.
   */
  | {
      id: string;
      type: "infra";
      files?: string[];
      checks: InfraCheck[];
      description: string;
      rationale: string;
      severity: Severity;
    }
  | {
      id: string;
      type: "max_file_lines";
      max: number;
      description: string;
      rationale: string;
      severity: Severity;
    }
) & {
  /** Set on a rule copied from the organization's rule set. Only such a rule can have an override. */
  org?: OrgMark;
  /** Set on the rule the organization's system map gives: the version, and the service each package is the client of. */
  system?: SystemMark;
};

/** A service a repository's services use, as the system map lists it: how to call it and over what. */
export interface SystemUse {
  service: string;
  clients?: string[];
  channels?: string[];
}

/**
 * A table, topic or bucket of a data_ownership rule: the service that owns it, the only one that may write it, and, when
 * listed, the other services that may read it. Without readers, reads are not checked; with them, even an empty list,
 * only the owner and the readers may read it.
 */
export interface DataOwnership {
  name: string;
  owner: string;
  readers?: string[];
}

/** A table, topic or bucket of the system map, the service that owns it, and the services that may read it, if listed. */
export interface SystemData {
  name: string;
  kind: "table" | "topic" | "bucket";
  owner: string;
  readers?: string[];
}

export interface SystemMark {
  version: number;
  services?: Record<string, string>;
}

/** A repo's approved way out of an organization rule: turned off, or a warning, until it expires. */
export interface Override {
  /** The id of a rule marked org. */
  rule: string;
  action: "disable" | "warn";
  owner: string;
  reason: string;
  /** ISO date, YYYY-MM-DD. An expired override stops applying, so the rule is enforced again, and is reported. */
  expires: string;
}

export interface Exception {
  rule: string;
  /** Glob matched against the violating file. For a cycle: files whose imports do not count towards it. */
  file: string;
  owner: string;
  reason: string;
  /** ISO date, YYYY-MM-DD. Expired exceptions stop applying and are reported. */
  expires: string;
}

export interface Architecture {
  version: 1;
  modules: Record<string, ModuleDef>;
  /** Top to bottom. A module may import itself or any module listed after it. */
  layers: string[];
  rules: Rule[];
  exceptions: Exception[];
  /** Globs for files that are not source, for example committed build output. They are not checked. */
  ignore?: string[];
  /**
   * Module names and what they stand for, as tsconfig paths have them: "@app/*" to ["src/app/*"], repo relative. They add
   * to what the config files of the code say, and come from the base branch, so a change cannot drop them.
   */
  aliases?: Record<string, string[]>;
  /** Overrides of organization rules, approved like any change to the rules. */
  overrides?: Override[];
  /**
   * API and message definitions other services depend on. Read from the base branch: a pull request that changes one in a
   * way that can break those services needs approval of that exact commit.
   */
  contracts?: ContractDef[];
  meta?: { approvedBy?: string; updated?: string; /** The organization rule set the org rules come from. */ orgRules?: { org: string; version: number };
    /** The organization's system map this repository's part of it comes from, and the services this repository is. */
    system?: { org: string; version: number; services: string[]; uses?: SystemUse[]; /** The map's tables, topics and buckets, with their owners. */ data?: SystemData[] };
  };
}

export interface ImportEdge {
  from: string;
  /** Resolved repo relative file path, when the import is internal. */
  to?: string;
  /** Package name, when the import is external. */
  pkg?: string;
  specifier: string;
  /** Line of the import in the file, counting from 1. */
  line?: number;
  /**
   * For an import of a Go package, or of a target of a Swift package, its folder ("" for the root). The import has an edge
   * to each file of it, and the rules judge it once, by the folder, so that a file added to the package is no new violation.
   */
  goPackage?: string;
}

/** A place where a file loads something that cannot be told from its code. */
export interface OpaqueUse extends OpaqueImport {
  file: string;
}

/** A statement in SQL that changes a table: in a .sql file, or in a string of the code. */
export interface TableWrite {
  file: string;
  line: number;
  /** Lower case, without quotes, as written: orders or public.orders. */
  table: string;
  /** The SQL verb, such as INSERT or ALTER. */
  op: string;
}

/** Where code or a manifest may name another service: a URL or address host, an environment variable, a link. */
export interface ServiceRef {
  file: string;
  line: number;
  kind: "url" | "address" | "env" | "depends";
  /** The host, the variable or the linked name, as written. */
  name: string;
  /** In a manifest, the docker-compose service or Kubernetes workload it belongs to. */
  from?: string;
}

/** A call that publishes to a topic or queue, or writes to a bucket, with one string literal of its arguments. */
export interface DataSend {
  file: string;
  line: number;
  kind: "topic" | "bucket";
  /** A literal of the call: the topic, queue or bucket, or an ARN or URL that ends with it, or something else entirely. */
  target: string;
  /** The call, such as send or PutObjectCommand. */
  via: string;
}

export interface UnparsedFile {
  file: string;
  /** Goes on from the name of the file, as in "ends inside a string". */
  reason: string;
}

export interface ProjectGraph {
  root: string;
  files: string[];
  lines: Record<string, number>;
  edges: ImportEdge[];
  opaque: OpaqueUse[];
  /**
   * Files that could not be read to their end. They have no edges, so a check is complete only when uncheckedPaths leaves
   * none of them. Config files that cannot be read and could change what code below them imports are here too.
   */
  unparsed: UnparsedFile[];
  /** The tables the SQL of each file changes, for data_ownership rules. */
  writes?: TableWrite[];
  /** SQL statements that change a table whose name is worked out at run time, such as INSERT INTO ${table}. */
  unclearWrites?: Array<{ file: string; line: number; op: string }>;
  /** Literals of the calls that publish to topics or write to buckets, for data_ownership rules. */
  sends?: DataSend[];
  /** The tables the SQL and ORM calls of each file read, for data_ownership rules that list readers. */
  reads?: TableWrite[];
  /** Literals of the calls that consume from topics and queues or read from buckets, for rules that list readers. */
  receives?: DataSend[];
  /** Where code and manifests may name other services, for service_calls rules. */
  refs?: ServiceRef[];
  /** The resources and providers of the Terraform files, for infra rules. */
  terraform?: TerraformGraph;
  /** docker-compose and Kubernetes files of the tree whose contents were not read. */
  unreadManifests?: string[];
  /** SQL and Prisma schema files of the tree whose contents were not read, so what they write is not known. */
  unreadSql?: string[];
  /** Relative or alias imports, and names a mapping was meant for, that lead to no file. */
  unresolved?: number;
  /** Aliases the root config files declare, as inferArchitecture proposes them for the architecture. */
  aliases?: Record<string, string[]>;
  /** What config files say that is left out on purpose, such as an extends of a generated file, for whoever sets up the rules. */
  notes?: string[];
}

export interface Violation {
  id: string;
  ruleId: string;
  severity: Severity;
  file: string;
  /** Line of the import that breaks the rule, when it is about one. */
  line?: number;
  message: string;
  fix: string;
  rationale: string;
  /**
   * Another id that accepts this violation when a baseline lists it. A public_api import through a file outside the
   * modules is one violation for the whole module once it reaches more than MAX_REACHED files that are not entries,
   * and one per file below that. Each per-file violation carries the whole-module id, so reaching fewer files never
   * fails.
   */
  acceptedAs?: string;
  baseline?: boolean;
  excepted?: boolean;
}

/** An import between two modules of a cycle. */
export interface CycleImport {
  file: string;
  line?: number;
  to: string;
  /** The file outside every module that it passes through, when it is indirect. */
  via?: string;
  fromMod: string;
  toMod: string;
  /** Goes against the layer order. */
  up: boolean;
  /** Accepted debt under another rule. */
  accepted: boolean;
}

export interface Cycle {
  modules: string[];
  /** The imports that keep the cycle going. */
  imports: CycleImport[];
  /** It lies within an accepted cycle, so it depends on the connections from before the change, which are not known. */
  undecided?: boolean;
}

export interface CheckResult {
  violations: Violation[];
  /** What each violation that is a cycle consists of, by violation id. */
  cycles: Map<string, Cycle>;
  expiredExceptions: Exception[];
  /** Overrides that ran out. Their rules are enforced again, and like expired exceptions they fail a check. */
  expiredOverrides: Override[];
  /** In the files of modules, and in those outside that they lead to. */
  opaque: OpaqueUse[];
  stats: { files: number; assigned: number; edges: number; modules: number; unresolved: number };
}

/** One part of a proposed architecture, with how well the code supports it, for a person to review. */
export interface InferProposal {
  kind: "module" | "layer" | "rule";
  /** The module name for a module or a layer, the rule id for a rule. */
  name: string;
  /** 0 to 1. */
  confidence: number;
  /** Why, in one sentence. */
  evidence: string;
}

export interface InferResult {
  architecture: Architecture;
  confidence: number;
  notes: string[];
  existingViolations: number;
  /** Every module, layer and rule of the architecture, in its order. */
  proposals: InferProposal[];
  /** Frameworks the root package.json depends on, such as "next". */
  frameworks: string[];
}
