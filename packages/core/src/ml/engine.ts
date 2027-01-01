import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type * as OrtNamespace from "onnxruntime-node";
import {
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
} from "./preprocess.js";
import { OfflineWordPieceTokenizer } from "./wordpiece.js";
import {
  BPE_BOS_ID,
  BPE_EOS_ID,
  CodeBpeTokenizer,
  type CodeBpeVocabJson,
} from "./bpe.js";

export const HG015_BGE_MAX_SEQ_LEN = 96;

export type CodeFixStrategy =
  | "manual_review"
  | "fix_innerhtml_to_textcontent"
  | "fix_eval_to_safe_parse"
  | "fix_shell_exec_to_array"
  | "fix_unsafe_deserialization"
  | "fix_restore_tls"
  | "fix_sql_to_parameterized"
  | "fix_secret_to_env_lookup"
  | "fix_db_uri_to_env"
  | "fix_cors_to_allowlist"
  | "fix_strip_unicode"
  | "fix_harden_mcp"
  | "fix_harden_sandbox"
  | "fix_protect_dotenv";

export interface CodeFixPrediction {
  strategy: CodeFixStrategy;
  strategyIndex: number;
  confidence: number;
  probs: number[];
}

export interface CodeGenerationResult {
  generatedCode: string;
  confidence: number;
  tokenCount: number;
}

export interface MlEngineSessions {
  ort: typeof OrtNamespace;
  hg015: OrtNamespace.InferenceSession;
  hg016: OrtNamespace.InferenceSession;
  hg017: OrtNamespace.InferenceSession;
  hg018: OrtNamespace.InferenceSession;
  hg020: OrtNamespace.InferenceSession;
  hg020GenEncoder: OrtNamespace.InferenceSession;
  hg020GenDecoder: OrtNamespace.InferenceSession;
  tokenizer: OfflineWordPieceTokenizer;
  bpeTokenizer: CodeBpeTokenizer;
  scaler: Hg017Scaler;
  hg018Scaler: Hg018Scaler;
  hg020Scaler: Hg020Scaler;
  hg020Classes: CodeFixStrategy[];
}

function getCurrentModuleDir(): string {
  if (typeof import.meta?.url === "string" && import.meta.url.startsWith("file:")) {
    return path.dirname(fileURLToPath(import.meta.url));
  }
  if (typeof __dirname === "string") {
    return __dirname;
  }
  return process.cwd();
}

export function resolveModelsDir(overrideDir?: string): string {
  if (overrideDir && fs.existsSync(overrideDir)) {
    return overrideDir;
  }
  const base = getCurrentModuleDir();
  const candidates = [
    path.resolve(base, "../../models"), // packages/core/src/ml or packages/core/dist/ml
    path.resolve(base, "../models"),
    path.resolve(base, "./models"), // bundled packages/vscode/dist/models
  ];
  for (const dir of candidates) {
    if (
      fs.existsSync(path.join(dir, "hg015-prompt-injection.onnx")) &&
      fs.existsSync(path.join(dir, "hg015-vocab.txt")) &&
      fs.existsSync(path.join(dir, "hg016-command-risk.onnx")) &&
      fs.existsSync(path.join(dir, "hg017-secret-obfuscation.onnx")) &&
      fs.existsSync(path.join(dir, "hg017-scaler.json")) &&
      fs.existsSync(path.join(dir, "hg018-permission-escalation.onnx")) &&
      fs.existsSync(path.join(dir, "hg018-scaler.json")) &&
      fs.existsSync(path.join(dir, "hg020-code-fixer.onnx")) &&
      fs.existsSync(path.join(dir, "hg020-scaler.json")) &&
      fs.existsSync(path.join(dir, "hg020-classes.json")) &&
      fs.existsSync(path.join(dir, "hg020-gen-encoder.onnx")) &&
      fs.existsSync(path.join(dir, "hg020-gen-decoder.onnx")) &&
      fs.existsSync(path.join(dir, "hg020-gen-vocab.json"))
    ) {
      return dir;
    }
  }
  throw new Error(
    `Cannot locate HarnessGate ONNX models directory. Checked: ${candidates.join(", ")}`,
  );
}

async function loadOnnxRuntime(): Promise<typeof OrtNamespace> {
  try {
    return await import("onnxruntime-node");
  } catch (primaryErr) {
    const base = getCurrentModuleDir();
    const anchor = typeof __filename === "string" ? __filename : import.meta.url;
    const req = createRequire(anchor);
    const searchPaths = [
      base,
      path.resolve(base, "../node_modules"),
      path.resolve(base, "../../node_modules"),
      path.resolve(base, "../../core/node_modules"),
      path.resolve(base, "../../../packages/core/node_modules"),
    ];
    try {
      const resolved = req.resolve("onnxruntime-node", { paths: searchPaths });
      return (await import(pathToFileURL(resolved).href)) as typeof OrtNamespace;
    } catch {
      throw primaryErr;
    }
  }
}

const sessionCache = new Map<string, Promise<MlEngineSessions>>();

export function getMlSessions(modelsDirOverride?: string): Promise<MlEngineSessions> {
  const modelsDir = resolveModelsDir(modelsDirOverride);
  const existing = sessionCache.get(modelsDir);
  if (existing) {
    return existing;
  }

  const loading = (async () => {
    const ort = await loadOnnxRuntime();
    const sessionOpts: OrtNamespace.InferenceSession.SessionOptions = {
      executionProviders: ["cpu"],
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
      logSeverityLevel: 3,
    };

    const [hg015, hg016, hg017, hg018, hg020, hg020GenEncoder, hg020GenDecoder] = await Promise.all([
      ort.InferenceSession.create(
        path.join(modelsDir, "hg015-prompt-injection.onnx"),
        sessionOpts,
      ),
      ort.InferenceSession.create(
        path.join(modelsDir, "hg016-command-risk.onnx"),
        sessionOpts,
      ),
      ort.InferenceSession.create(
        path.join(modelsDir, "hg017-secret-obfuscation.onnx"),
        sessionOpts,
      ),
      ort.InferenceSession.create(
        path.join(modelsDir, "hg018-permission-escalation.onnx"),
        sessionOpts,
      ),
      ort.InferenceSession.create(
        path.join(modelsDir, "hg020-code-fixer.onnx"),
        sessionOpts,
      ),
      ort.InferenceSession.create(
        path.join(modelsDir, "hg020-gen-encoder.onnx"),
        sessionOpts,
      ),
      ort.InferenceSession.create(
        path.join(modelsDir, "hg020-gen-decoder.onnx"),
        sessionOpts,
      ),
    ]);

    const tokenizer = new OfflineWordPieceTokenizer(
      fs.readFileSync(path.join(modelsDir, "hg015-vocab.txt"), "utf8"),
    );

    const bpeVocab = JSON.parse(
      fs.readFileSync(path.join(modelsDir, "hg020-gen-vocab.json"), "utf8"),
    ) as CodeBpeVocabJson;
    const bpeTokenizer = new CodeBpeTokenizer(bpeVocab);

    const scaler = JSON.parse(
      fs.readFileSync(path.join(modelsDir, "hg017-scaler.json"), "utf8"),
    ) as Hg017Scaler;

    const hg018Scaler = JSON.parse(
      fs.readFileSync(path.join(modelsDir, "hg018-scaler.json"), "utf8"),
    ) as Hg018Scaler;

    const hg020Scaler = JSON.parse(
      fs.readFileSync(path.join(modelsDir, "hg020-scaler.json"), "utf8"),
    ) as Hg020Scaler;

    const hg020Classes = JSON.parse(
      fs.readFileSync(path.join(modelsDir, "hg020-classes.json"), "utf8"),
    ) as CodeFixStrategy[];

    return {
      ort,
      hg015,
      hg016,
      hg017,
      hg018,
      hg020,
      hg020GenEncoder,
      hg020GenDecoder,
      tokenizer,
      bpeTokenizer,
      scaler,
      hg018Scaler,
      hg020Scaler,
      hg020Classes,
    };
  })();

  sessionCache.set(modelsDir, loading);
  return loading;
}

export async function predictPromptInjection(
  texts: readonly string[],
  modelsDirOverride?: string,
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const { ort, hg015, tokenizer } = await getMlSessions(modelsDirOverride);
  const { inputIds, attentionMask } = tokenizer.encodeBatch(texts, HG015_BGE_MAX_SEQ_LEN);
  const idsTensor = new ort.Tensor("int64", inputIds, [texts.length, HG015_BGE_MAX_SEQ_LEN]);
  const maskTensor = new ort.Tensor("int64", attentionMask, [texts.length, HG015_BGE_MAX_SEQ_LEN]);
  const outputs = await hg015.run({ input_ids: idsTensor, attention_mask: maskTensor });
  const logits = outputs.logits?.data as Float32Array;
  return softmaxRows(logits, 2);
}

export async function predictCommandRisk(
  commands: readonly string[],
  modelsDirOverride?: string,
): Promise<number[][]> {
  if (commands.length === 0) return [];
  const { ort, hg016 } = await getMlSessions(modelsDirOverride);
  const bytes = encodeUtf8BytesBatch(commands);
  const tensor = new ort.Tensor("int64", bytes, [commands.length, MAX_BYTE_SEQ_LEN]);
  const outputs = await hg016.run({ byte_ids: tensor });
  const logits = outputs.logits?.data as Float32Array;
  return softmaxRows(logits, 3);
}

export async function predictSecretObfuscation(
  samples: readonly string[],
  modelsDirOverride?: string,
): Promise<number[][]> {
  if (samples.length === 0) return [];
  const { ort, hg017, scaler } = await getMlSessions(modelsDirOverride);
  const bytes = encodeUtf8BytesBatch(samples);
  const feats = extractHg017NumericFeaturesBatch(samples, scaler);
  const byteTensor = new ort.Tensor("int64", bytes, [samples.length, MAX_BYTE_SEQ_LEN]);
  const featTensor = new ort.Tensor("float32", feats, [samples.length, HG017_NUM_NUMERIC_FEATS]);
  const outputs = await hg017.run({ byte_ids: byteTensor, num_feats: featTensor });
  const logits = outputs.logits?.data as Float32Array;
  return softmaxRows(logits, 4);
}

export async function predictPermissionEscalation(
  samples: readonly string[],
  modelsDirOverride?: string,
): Promise<number[][]> {
  if (samples.length === 0) return [];
  const { ort, hg018, hg018Scaler } = await getMlSessions(modelsDirOverride);
  const bytes = encodeUtf8BytesBatch(samples);
  const feats = extractHg018NumericFeaturesBatch(samples, hg018Scaler);
  const byteTensor = new ort.Tensor("int64", bytes, [samples.length, MAX_BYTE_SEQ_LEN]);
  const featTensor = new ort.Tensor("float32", feats, [samples.length, HG018_NUM_NUMERIC_FEATS]);
  const outputs = await hg018.run({ byte_ids: byteTensor, num_feats: featTensor });
  const logits = outputs.logits?.data as Float32Array;
  return softmaxRows(logits, 3);
}

export async function predictCodeFix(
  snippets: readonly string[],
  modelsDirOverride?: string,
): Promise<CodeFixPrediction[]> {
  if (snippets.length === 0) return [];
  const { ort, hg020, hg020Scaler, hg020Classes } = await getMlSessions(modelsDirOverride);
  const bytes = encodeUtf8BytesBatch(snippets, HG020_MAX_BYTE_LEN);
  const feats = extractHg020NumericFeaturesBatch(snippets, hg020Scaler);
  const byteTensor = new ort.Tensor("int64", bytes, [snippets.length, HG020_MAX_BYTE_LEN]);
  const featTensor = new ort.Tensor("float32", feats, [snippets.length, HG020_NUM_NUMERIC_FEATS]);
  const outputs = await hg020.run({ byte_ids: byteTensor, num_feats: featTensor });
  const logits = outputs.logits?.data as Float32Array;
  const rows = softmaxRows(logits, hg020Classes.length);
  return rows.map((probs) => {
    let bestIdx = 0;
    let bestProb = probs[0] ?? 0;
    for (let c = 1; c < probs.length; c++) {
      if ((probs[c] ?? 0) > bestProb) {
        bestProb = probs[c] ?? 0;
        bestIdx = c;
      }
    }
    return {
      strategy: hg020Classes[bestIdx] ?? "manual_review",
      strategyIndex: bestIdx,
      confidence: bestProb,
      probs,
    };
  });
}

export async function generateCodeFix(
  prompts: readonly string[],
  modelsDirOverride?: string,
): Promise<CodeGenerationResult[]> {
  if (prompts.length === 0) return [];
  const { ort, hg020GenEncoder, hg020GenDecoder, bpeTokenizer } =
    await getMlSessions(modelsDirOverride);

  const results: CodeGenerationResult[] = [];
  const maxSteps = 72;

  for (const prompt of prompts) {
    const srcIds = bpeTokenizer.encode(prompt, 96, false);
    if (srcIds.length === 0) {
      results.push({ generatedCode: "", confidence: 0, tokenCount: 0 });
      continue;
    }

    const srcArr = BigInt64Array.from(srcIds, (v) => BigInt(v));
    const srcTensor = new ort.Tensor("int64", srcArr, [1, srcIds.length]);
    const encOut = await hg020GenEncoder.run({ src_ids: srcTensor });
    const memory = encOut.memory!;

    const cur: number[] = [BPE_BOS_ID];
    const generated: number[] = [];
    let probSum = 0;

    for (let step = 0; step < maxSteps; step++) {
      const tgtArr = BigInt64Array.from(cur, (v) => BigInt(v));
      const tgtTensor = new ort.Tensor("int64", tgtArr, [1, cur.length]);
      const decOut = await hg020GenDecoder.run({
        tgt_ids: tgtTensor,
        src_ids: srcTensor,
        memory,
      });
      const logitsTensor = decOut.logits!;
      const logits = logitsTensor.data as Float32Array;
      const vocabSize = logitsTensor.dims[2] ?? bpeTokenizer.vocabSize;
      const offset = (cur.length - 1) * vocabSize;

      let bestId = 0;
      let bestLogProb = -Infinity;
      for (let v = 0; v < vocabSize; v++) {
        const lp = logits[offset + v]!;
        if (lp > bestLogProb) {
          bestLogProb = lp;
          bestId = v;
        }
      }

      const tokenProb = Math.min(1, Math.max(0, Math.exp(bestLogProb)));
      probSum += tokenProb;
      cur.push(bestId);
      if (bestId === BPE_EOS_ID) {
        break;
      }
      generated.push(bestId);
    }

    const steps = Math.max(1, cur.length - 1);
    results.push({
      generatedCode: bpeTokenizer.decode(generated),
      confidence: probSum / steps,
      tokenCount: generated.length,
    });
  }

  return results;
}
