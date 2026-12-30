import * as fs from "node:fs";
import * as esbuild from "esbuild";

fs.rmSync("dist", { recursive: true, force: true });

await esbuild.build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  outfile: "dist/extension.js",
  external: ["vscode"],
  format: "cjs",
  platform: "node",
  target: "node22",
  sourcemap: false,
  minify: false,
  logLevel: "info",
});
