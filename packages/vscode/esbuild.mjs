import * as fs from "node:fs";
import * as path from "node:path";
import * as esbuild from "esbuild";

fs.rmSync("dist", { recursive: true, force: true });

await esbuild.build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  outfile: "dist/extension.js",
  external: ["vscode", "onnxruntime-node"],
  format: "cjs",
  mainFields: ["module", "main"],
  platform: "node",
  target: "node22",
  sourcemap: false,
  minify: false,
  logOverride: { "empty-import-meta": "silent" },
  logLevel: "info",
});

const modelsSrc = path.resolve("../core/models");
const modelsDst = path.resolve("dist/models");
if (fs.existsSync(modelsSrc)) {
  fs.cpSync(modelsSrc, modelsDst, { recursive: true });
}
