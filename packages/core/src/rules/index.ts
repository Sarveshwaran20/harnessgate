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
import { runHg009 } from "./hg009-mcp-exec.js";
import { runHg010 } from "./hg010-secrets.js";
import { runHg011 } from "./hg011-interpolation.js";
import { runHg012 } from "./hg012-mcp-url-type.js";
import { runHg013 } from "./hg013-vscode-mcp.js";
import { runHg014 } from "./hg014-inventory.js";
import { runHg015Ml } from "./hg015-ml-prompt-injection.js";
import { runHg016Ml } from "./hg016-ml-command-risk.js";
import { runHg017Ml } from "./hg017-ml-secret-obfuscation.js";
import { runHg018Ml } from "./hg018-ml-permission-escalation.js";
import { runHg019 } from "./hg019-vibe-code.js";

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
  runHg009,
  runHg010,
  runHg011,
  runHg012,
  runHg013,
  runHg014,
  runHg019,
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
  runHg009,
  runHg010,
  runHg011,
  runHg012,
  runHg013,
  runHg014,
  runHg015Ml,
  runHg016Ml,
  runHg017Ml,
  runHg018Ml,
  runHg019,
};
