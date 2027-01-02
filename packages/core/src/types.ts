export type HarnessId =
  | "claude-code"
  | "codex"
  | "cursor"
  | "copilot"
  | "opencode"
  | "gemini-cli"
  | "generic";

export type Severity = "info" | "low" | "medium" | "high" | "critical";

export type Confidence = "certain" | "high" | "medium";

export type RuleCategory =
  | "precedence"
  | "truncation"
  | "unicode"
  | "execution"
  | "exfiltration"
  | "secrets"
  | "compatibility"
  | "inventory";

export interface SourceLocation {
  file: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface FileInput {
  relativePath: string;
  text: string;
  sizeBytes?: number;
}

export interface SuppressionInfo {
  location: SourceLocation;
  directive: string;
}

export interface Finding {
  ruleId: string;
  title: string;
  category: RuleCategory;
  severity: Severity;
  confidence: Confidence;
  affectedHarnesses: HarnessId[];
  location: SourceLocation;
  message: string;
  rationale: string;
  remediation: string;
  shadowedBy?: string;
  evidence?: string;
  suppressed?: boolean;
  suppression?: SuppressionInfo;
}

export interface HarnessFileNode {
  relativePath: string;
  kind:
    | "instruction"
    | "rule"
    | "settings"
    | "hook"
    | "mcp"
    | "skill"
    | "command"
    | "agent";
  status: "active" | "shadowed" | "flagged" | "deprecated";
  order: number;
  shadowedBy?: string;
  sizeBytes: number;
  lineCount: number;
}

export interface HarnessGraph {
  harnesses: Record<HarnessId, HarnessFileNode[]>;
}

export interface SkippedFile {
  relativePath: string;
  reason: string;
}

export type AttackAsset = "shell" | "secrets" | "network" | "instructions" | "workspace-write";

export interface AttackChainStep {
  file: string;
  line: number;
  ruleId: string;
  role: string;
}

export interface AttackChain {
  id: string;
  title: string;
  severity: Severity;
  affectedHarnesses: HarnessId[];
  reachableAssets: AttackAsset[];
  steps: AttackChainStep[];
  summary: string;
  breakerFix: string;
}

export interface ScanResult {
  schemaVersion: "1.0.0";
  scanMode?: "harness" | "project";
  scannedFileCount: number;
  skippedFiles: SkippedFile[];
  graph: HarnessGraph;
  findings: Finding[];
  attackChains?: AttackChain[];
  suppressedCount?: number;
}

export interface CollectOptions {
  maxFileBytes?: number;
  mode?: "harness" | "project";
  maxFiles?: number;
}

export interface CollectResult {
  files: FileInput[];
  skippedFiles: SkippedFile[];
}

export interface AnalyzeOptions {
  noInlineSuppressions?: boolean;
  ignoreRules?: string[];
  maxFileBytes?: number;
  skippedFiles?: SkippedFile[];
  disableMl?: boolean;
  modelsDir?: string;
  scanMode?: "harness" | "project";
}
