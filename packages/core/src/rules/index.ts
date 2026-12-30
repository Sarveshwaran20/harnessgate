import type { RuleContext } from "./context.js";
import type { Finding } from "../types.js";
import { runHg001 } from "./hg001-precedence.js";
import { runHg002 } from "./hg002-truncation.js";
import { runHg003 } from "./hg003-unicode.js";
import { runHg004 } from "./hg004-enable-all-mcp.js";
import { runHg005 } from "./hg005-hook-commands.js";
import { runHg006 } from "./hg006-hook-bleed.js";
import { runHg007 } from "./hg007-env-exfil.js";
import { runHg008 } from "./hg008-http-hooks.js";

export type RuleRunner = (ctx: RuleContext) => Finding[];

export const CORE_RULES: readonly RuleRunner[] = [
  runHg001,
  runHg002,
  runHg003,
  runHg004,
  runHg005,
  runHg006,
  runHg007,
  runHg008,
];

export {
  runHg001,
  runHg002,
  runHg003,
  runHg004,
  runHg005,
  runHg006,
  runHg007,
  runHg008,
};
