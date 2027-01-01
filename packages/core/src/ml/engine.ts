import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type * as OrtNamespace from "onnxruntime-node";
import {
  HG015_MAX_BYTE_LEN,
  HG017_NUM_NUMERIC_FEATS,
  MAX_BYTE_SEQ_LEN,
  encodeUtf8BytesBatch,
  extractHg017NumericFeaturesBatch,
  softmaxRows,
  type Hg017Scaler,
} from "./preprocess.js";

export interface MlEngineSessions {
  ort: typeof OrtNamespace;
  hg015: OrtNamespace.InferenceSession;
  hg016: OrtNamespace.InferenceSession;
  hg017: OrtNamespace.InferenceSession;
  scaler: Hg017Scaler;
}

function getCurrentModuleDir(): string {
  if (typeof __dirname === "string") {
    return __dirname;
  }
  return path.dirname(fileURLToPath(import.meta.url));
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
      fs.existsSync(path.join(dir, "hg016-command-risk.onnx")) &&
      fs.existsSync(path.join(dir, "hg017-secret-obfuscation.onnx")) &&
      fs.existsSync(path.join(dir, "hg017-scaler.json"))
    ) {
      return dir;
    }
  }
  throw new Error(
    `Cannot locate HarnessGate ONNX models directory. Checked: ${candidates.join(", ")}`,
  );
}

const sessionCache = new Map<string, Promise<MlEngineSessions>>();

export function getMlSessions(modelsDirOverride?: string): Promise<MlEngineSessions> {
  const modelsDir = resolveModelsDir(modelsDirOverride);
  const existing = sessionCache.get(modelsDir);
  if (existing) {
    return existing;
  }

  const loading = (async () => {
    const ort = await import("onnxruntime-node");
    const sessionOpts: OrtNamespace.InferenceSession.SessionOptions = {
      executionProviders: ["cpu"],
      intraOpNumThreads: 1,
      interOpNumThreads: 1,
      logSeverityLevel: 3,
    };

    const [hg015, hg016, hg017] = await Promise.all([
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
    ]);

    const scaler = JSON.parse(
      fs.readFileSync(path.join(modelsDir, "hg017-scaler.json"), "utf8"),
    ) as Hg017Scaler;

    return { ort, hg015, hg016, hg017, scaler };
  })();

  sessionCache.set(modelsDir, loading);
  return loading;
}

export async function predictPromptInjection(
  texts: readonly string[],
  modelsDirOverride?: string,
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const { ort, hg015 } = await getMlSessions(modelsDirOverride);
  const bytes = encodeUtf8BytesBatch(texts, HG015_MAX_BYTE_LEN, true);
  const tensor = new ort.Tensor("int64", bytes, [texts.length, HG015_MAX_BYTE_LEN]);
  const outputs = await hg015.run({ byte_ids: tensor });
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
