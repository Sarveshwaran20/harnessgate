export * from "./types.js";
export {
  CollectorError,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_PROJECT_FILES,
  collectFiles,
  isTargetHarnessFile,
  isVibeProjectFile,
  isWithinRoot,
  toPosixPath,
} from "./collector.js";
export { analyzeFiles, analyzeFilesAsync } from "./analyzer.js";
export {
  HG015_BGE_MAX_SEQ_LEN,
  generateCodeFix,
  getMlSessions,
  predictCodeFix,
  predictCommandRisk,
  predictPermissionEscalation,
  predictPromptInjection,
  predictSecretObfuscation,
  resolveModelsDir,
  type CodeFixPrediction,
  type CodeFixStrategy,
  type CodeGenerationResult,
  type MlEngineSessions,
} from "./ml/engine.js";
export {
  BPE_BASE_VOCAB_SIZE,
  BPE_BOS_ID,
  BPE_BYTE_OFFSET,
  BPE_EOS_ID,
  BPE_PAD_ID,
  CodeBpeTokenizer,
  type CodeBpeVocabJson,
} from "./ml/bpe.js";
export { OfflineWordPieceTokenizer, type WordPieceBatch } from "./ml/wordpiece.js";
export {
  HG015_MAX_BYTE_LEN,
  HG017_NUM_NUMERIC_FEATS,
  HG018_NUM_NUMERIC_FEATS,
  HG020_MAX_BYTE_LEN,
  HG020_NUM_NUMERIC_FEATS,
  MAX_BYTE_SEQ_LEN,
  encodeUtf8BytesBatch,
  extractHg017NumericFeaturesBatch,
  extractHg018NumericFeaturesBatch,
  extractHg020NumericFeaturesBatch,
  softmaxRows,
  type Hg017Scaler,
  type Hg018Scaler,
  type Hg020Scaler,
} from "./ml/preprocess.js";
export { buildHarnessGraph } from "./graph.js";
export { buildAttackChains } from "./attackChains.js";
export {
  applyInlineSuppressions,
  extractSuppressionDirectives,
  type ParsedSuppressionDirective,
} from "./suppressions.js";
export {
  RULE_METADATA,
  severityToSarifLevel,
  toSarif,
  type SarifLevel,
  type SarifLog,
  type SarifRuleMetadata,
} from "./sarif.js";
export {
  LineIndex,
  countNonEmptyLines,
  escapeControlAndBidiChars,
  formatCodePointEscape,
  isDangerousUnicodeCodePoint,
  redactSecretsInText,
  sanitizeEvidence,
  sanitizeText,
} from "./text.js";
export {
  findTomlLocation,
  formatJsonPath,
  parseFrontmatterSafe,
  parseJsoncSafe,
  parseTomlSafe,
} from "./parsers.js";
export * from "./rules/index.js";
