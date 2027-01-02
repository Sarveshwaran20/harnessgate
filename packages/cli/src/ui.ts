import type { Severity } from "@sentinelx/core";

export interface AnsiTheme {
  enabled: boolean;
  reset: string;
  bold: string;
  dim: string;
  cyan: string;
  aqua: string;
  blue: string;
  purple: string;
  green: string;
  yellow: string;
  orange: string;
  red: string;
  magenta: string;
  gray: string;
  bgRed: string;
  bgOrange: string;
  bgYellow: string;
  bgGreen: string;
  bgBlue: string;
  whiteBold: string;
}

const ANSI_ESCAPE_RE = /\x1b\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, "");
}

export function visibleLength(text: string): number {
  return stripAnsi(text).length;
}

export function getTerminalBoxWidth(): number {
  const cols =
    typeof process.stdout?.columns === "number" && process.stdout.columns > 0
      ? process.stdout.columns
      : 84;
  return Math.max(58, Math.min(76, cols - 2));
}

export function createTheme(noColor: boolean): AnsiTheme {
  const envNoColor =
    process.env["NO_COLOR"] !== undefined && process.env["NO_COLOR"] !== "";
  const forceColor =
    process.env["FORCE_COLOR"] !== undefined && process.env["FORCE_COLOR"] !== "0";
  const isTty =
    typeof process.stdout?.isTTY === "boolean" ? process.stdout.isTTY : false;

  const enabled = !noColor && !envNoColor && (forceColor || isTty);
  if (!enabled) {
    return {
      enabled: false,
      reset: "",
      bold: "",
      dim: "",
      cyan: "",
      aqua: "",
      blue: "",
      purple: "",
      green: "",
      yellow: "",
      orange: "",
      red: "",
      magenta: "",
      gray: "",
      bgRed: "",
      bgOrange: "",
      bgYellow: "",
      bgGreen: "",
      bgBlue: "",
      whiteBold: "",
    };
  }

  return {
    enabled: true,
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    dim: "\x1b[2m",
    cyan: "\x1b[38;5;51m",
    aqua: "\x1b[38;5;45m",
    blue: "\x1b[38;5;39m",
    purple: "\x1b[38;5;141m",
    green: "\x1b[38;5;82m",
    yellow: "\x1b[38;5;220m",
    orange: "\x1b[38;5;208m",
    red: "\x1b[38;5;196m",
    magenta: "\x1b[38;5;213m",
    gray: "\x1b[38;5;244m",
    bgRed: "\x1b[48;5;196;38;5;231;1m",
    bgOrange: "\x1b[48;5;208;38;5;16;1m",
    bgYellow: "\x1b[48;5;220;38;5;16;1m",
    bgGreen: "\x1b[48;5;40;38;5;16;1m",
    bgBlue: "\x1b[48;5;39;38;5;231;1m",
    whiteBold: "\x1b[97;1m",
  };
}

export interface MenuEntry {
  key: string;
  label: string;
  hint?: string | undefined;
}

export function renderCleanMenu(
  heading: string,
  entries: readonly MenuEntry[],
  theme: AnsiTheme,
): string {
  const lines: string[] = [];
  lines.push(theme.enabled ? `  ${theme.whiteBold}${heading}${theme.reset}` : `  ${heading}`);
  lines.push("");
  for (const entry of entries) {
    const paddedLabel = entry.label.padEnd(20);
    const keyPart = theme.enabled
      ? `${theme.cyan}${theme.bold}${entry.key.padStart(2)}${theme.reset}`
      : entry.key.padStart(2);
    const labelPart = theme.enabled
      ? `${theme.whiteBold}${paddedLabel}${theme.reset}`
      : paddedLabel;
    const hintPart = entry.hint
      ? theme.enabled
        ? `  ${theme.gray}${entry.hint}${theme.reset}`
        : `  ${entry.hint}`
      : "";
    lines.push(`  ${keyPart}  ${labelPart}${hintPart}`);
  }
  return lines.join("\n");
}

const DRAGON_CREST_INDENT = 15; // Centers 42-col elder dragon crest cleanly over 68-col wordmark
const DRAGON_CREST_ROWS: readonly string[] = [
  "                        +.",
  "                     .=*:  .=-",
  "                  :+=*-:-=+-   :::.",
  "            .  :+*%+=#*+*==++++=-::",
  "          :##*##%@%%%%%@#*+##*#%+=*+=-:.",
  "        :=##+#%%%%%%@%#%#***+*=*%#+%*=-:",
  "   +++*%##**%%%%*@#++#%##*++##***##*%#+**-",
  "  +=+-:-++***##+-     -#*#%%+%****+#%*+-",
  "  .:.:::.--=--.    .=#*####+%**+**+++*+#%",
  " :.               -%*+=%#*###*##%#+#@=",
  "                -%##%#****#*#*%##%%%%*%+.",
  "               :*%###%#%*@#**###@*@@- .:-",
  "               #%%@%%###%**#####+.::",
  "               -*#***%@@@#:++-",
  "                :**+*+--.",
];

function styleHalftoneCrestChar(
  ch: string,
  rIdx: number,
  cIdx: number,
  theme: AnsiTheme,
  fireHeat = 0,
): string {
  // Glowing demon eye in the orbital ridge above the snout
  if (rIdx === 6 && cIdx === 17) {
    return fireHeat > 0.2 ? `${theme.yellow}${theme.bold}` : `${theme.magenta}${theme.bold}`;
  }
  if (fireHeat > 0.55) {
    if (ch === "@" || ch === "%") return theme.whiteBold;
    if (ch === "#") return `${theme.yellow}${theme.bold}`;
    if (ch === "*" || ch === "+") return theme.orange;
    return theme.red;
  }
  if (fireHeat > 0.15) {
    if (ch === "@" || ch === "%") return `${theme.orange}${theme.bold}`;
    if (ch === "#") return theme.red;
    if (ch === "*" || ch === "+") return theme.purple;
    return theme.gray;
  }
  if (ch === "@") return theme.whiteBold;
  if (ch === "%") return `${theme.cyan}${theme.bold}`;
  if (ch === "#") return theme.aqua;
  if (ch === "*" || ch === "+") return theme.purple;
  return theme.gray;
}

function renderDragonCrestLines(theme: AnsiTheme, fireHeat = 0): string[] {
  const pad = " ".repeat(DRAGON_CREST_INDENT);
  if (!theme.enabled) {
    return DRAGON_CREST_ROWS.map((r) => `${pad}${r}`);
  }
  return DRAGON_CREST_ROWS.map((row, rIdx) => {
    let out = pad;
    let currentColor = "";
    for (let c = 0; c < row.length; c++) {
      const ch = row.charAt(c);
      if (ch === " ") {
        if (currentColor) {
          out += theme.reset;
          currentColor = "";
        }
        out += " ";
        continue;
      }
      const nextColor = styleHalftoneCrestChar(ch, rIdx, c, theme, fireHeat);
      if (nextColor !== currentColor) {
        if (currentColor) out += theme.reset;
        out += nextColor;
        currentColor = nextColor;
      }
      out += ch;
    }
    if (currentColor) out += theme.reset;
    return out;
  });
}

const LOGO_ROWS: readonly {
  left: string;
  x: string;
  color: keyof Pick<AnsiTheme, "cyan" | "aqua" | "blue" | "purple">;
  xColor: keyof Pick<AnsiTheme, "magenta" | "purple" | "cyan" | "aqua">;
}[] = [
  { left: "  ███████╗███████╗███╗ ██╗████████╗██╗███╗ ██╗███████╗██╗     ", x: "██╗  ██╗", color: "cyan", xColor: "magenta" },
  { left: "  ██╔════╝██╔════╝████╗██║╚══██╔══╝██║████╗██║██╔════╝██║     ", x: "╚██╗██╔╝", color: "cyan", xColor: "magenta" },
  { left: "  ███████╗█████╗  ██╔████║   ██║   ██║██╔████║█████╗  ██║     ", x: " ╚███╔╝ ", color: "aqua", xColor: "purple" },
  { left: "  ╚════██║██╔══╝  ██║╚███║   ██║   ██║██║╚███║██╔══╝  ██║     ", x: " ██╔██╗ ", color: "aqua", xColor: "purple" },
  { left: "  ███████║███████╗██║ ╚██║   ██║   ██║██║ ╚██║███████╗███████╗", x: "██╔╝ ██╗", color: "blue", xColor: "cyan" },
  { left: "  ╚══════╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚═╝╚═╝  ╚═╝╚══════╝╚══════╝", x: "╚═╝  ╚═╝", color: "purple", xColor: "aqua" },
];

export function renderLogoBanner(version: string, theme: AnsiTheme): string {
  const ruleLine = "  ────────────────────────────────────────────────────────────────────";
  const tagLine = `  Offline security & AI fixer   v${version}   (19 rules · local ONNX)`;
  const crestLines = renderDragonCrestLines(theme, 0);

  if (!theme.enabled) {
    return [
      ...crestLines,
      ...LOGO_ROWS.map((r) => `${r.left}${r.x}`),
      ruleLine,
      tagLine,
    ].join("\n");
  }

  return [
    ...crestLines,
    ...LOGO_ROWS.map(
      (r) =>
        `${theme[r.color]}${theme.bold}${r.left}${theme.reset}${theme[r.xColor]}${theme.bold}${r.x}${theme.reset}`,
    ),
    `${theme.gray}${ruleLine}${theme.reset}`,
    `  ${theme.whiteBold}Offline security & AI fixer${theme.reset}   ${theme.aqua}v${version}${theme.reset}   ${theme.gray}(19 rules · local ONNX)${theme.reset}`,
  ].join("\n");
}

export function formatSeverityBadge(severity: Severity, theme: AnsiTheme): string {
  const label = severity.toUpperCase();
  if (!theme.enabled) {
    return `[${label}]`.padEnd(10);
  }
  switch (severity) {
    case "critical":
      return `${theme.bgRed} ${label} ${theme.reset} `;
    case "high":
      return `${theme.bgOrange}  ${label}  ${theme.reset} `;
    case "medium":
      return `${theme.bgYellow} ${label} ${theme.reset} `;
    case "low":
      return `${theme.cyan}${theme.bold}[${label}]${theme.reset}   `;
    case "info":
      return `${theme.bgBlue}  ${label}  ${theme.reset} `;
  }
}

export function renderBar(
  value: number,
  max: number,
  width: number,
  color: string,
  theme: AnsiTheme,
): string {
  const filled = max > 0 ? Math.max(value > 0 ? 1 : 0, Math.round((value / max) * width)) : 0;
  const empty = Math.max(0, width - filled);
  if (!theme.enabled) {
    return `[${"#".repeat(filled)}${".".repeat(empty)}]`;
  }
  return `${color}${"█".repeat(filled)}${theme.gray}${"░".repeat(empty)}${theme.reset}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function wrapPlainLine(line: string, innerWidth: number): string[] {
  if (line.length <= innerWidth) {
    return [line];
  }
  const contMatch = /^([+-]?\s*(?:[A-Za-z0-9_.-]+:\s+))(.*)$/.exec(line);
  const indent = contMatch ? " ".repeat(Math.min(14, contMatch[1]!.length)) : "  ";
  const words = line.split(" ");
  const out: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= innerWidth) {
      current = candidate;
    } else {
      if (current) out.push(current);
      if (word.length > innerWidth) {
        let rest = word;
        while (rest.length > innerWidth) {
          const sliceLen = out.length === 0 ? innerWidth : Math.max(12, innerWidth - indent.length);
          out.push((out.length === 0 ? "" : indent) + rest.slice(0, sliceLen));
          rest = rest.slice(sliceLen);
        }
        current = rest ? `${indent}${rest}` : "";
      } else {
        current = out.length > 0 ? `${indent}${word}` : word;
      }
    }
  }
  if (current) out.push(current);
  return out;
}

function wrapRowWithAnsi(row: string, innerWidth: number): string[] {
  const visLen = visibleLength(row);
  if (visLen <= innerWidth) {
    return [row];
  }
  const singleAnsi = /^(\x1b\[[0-9;]*m)([^\x1b]+)(\x1b\[0m)$/.exec(row);
  if (singleAnsi) {
    return wrapPlainLine(singleAnsi[2]!, innerWidth).map(
      (chunk) => `${singleAnsi[1]}${chunk}${singleAnsi[3]}`,
    );
  }
  if (row.includes("\x1b[")) {
    return wrapPlainLine(stripAnsi(row), innerWidth);
  }
  return wrapPlainLine(row, innerWidth);
}

export function renderBoxSection(title: string, rows: readonly string[], theme: AnsiTheme): string {
  const boxWidth = getTerminalBoxWidth();
  const innerWidth = boxWidth - 4;
  const topPad = Math.max(2, boxWidth - title.length - 6);

  const bodyLines: string[] = [];
  for (const row of rows) {
    for (const wrapped of wrapRowWithAnsi(row, innerWidth)) {
      const padRight = " ".repeat(Math.max(0, innerWidth - visibleLength(wrapped)));
      if (!theme.enabled) {
        bodyLines.push(`| ${wrapped}${padRight} |`);
      } else {
        bodyLines.push(`${theme.gray}│${theme.reset} ${wrapped}${padRight} ${theme.gray}│${theme.reset}`);
      }
    }
  }

  if (!theme.enabled) {
    return [
      `+-- ${title} ${"-".repeat(topPad)}+`,
      ...bodyLines,
      `+${"-".repeat(boxWidth - 2)}+`,
    ].join("\n");
  }

  return [
    `${theme.gray}╭── ${theme.cyan}${theme.bold}${title}${theme.reset} ${theme.gray}${"─".repeat(topPad)}╮${theme.reset}`,
    ...bodyLines,
    `${theme.gray}╰${"─".repeat(boxWidth - 2)}╯${theme.reset}`,
  ].join("\n");
}

export type AnimationPreset = "scan" | "neural" | "verify";

const SCAN_SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;
const NEURAL_CORES = ["◈", "◇", "◆", "❖"] as const;
const RADAR_WIDTH = 12;

function buildRadarWave(tick: number, width: number, fillChar = "█", trailChar = "▓", dimChar = "░"): string {
  const period = Math.max(2, (width - 1) * 2);
  const pos = tick % period;
  const idx = pos < width ? pos : period - pos;
  let bar = "";
  for (let i = 0; i < width; i++) {
    if (i === idx) bar += fillChar;
    else if (Math.abs(i - idx) === 1) bar += trailChar;
    else bar += dimChar;
  }
  return bar;
}

const CREST_HEIGHT = DRAGON_CREST_ROWS.length; // 15 rows

const FIRE_CHARS_HOT = ["*", "=", "✦", "~"] as const;
const FIRE_CHARS_MID = ["~", "≈", "^", "*"] as const;
const FIRE_CHARS_TIP = ["░", "^", "~", "·"] as const;

const DRAGON_STAGES = [
  "elder dragon looming above cover",
  "unleashing downward inferno",
  "cover burning away slowly...",
  "cooling emblem — awakening sentinelx",
] as const;

function renderHalftoneDragonRevealFrame(
  frameIdx: number,
  totalFrames: number,
  totalCols: number,
  theme: AnsiTheme,
): string[] {
  // Phase trajectory: dragon glides from top-right (offset +14, y -2) cleanly onto its centered emblem throne (offset 0, y 0)
  const approachT = Math.min(1, frameIdx / 10);
  const dragonXShift = Math.round((1 - approachT) * 14);
  const dragonYShift = Math.round((1 - approachT) * -2);
  const dragonLeft = DRAGON_CREST_INDENT + dragonXShift;

  // Jaws open around row 7-9, x = dragonLeft + 6 (down-left snout) and sweep fire downward across entire lower wordmark
  const mouthX = dragonLeft + 5;
  const mouthY = 8.0 + dragonYShift;
  const breathingFire = frameIdx >= 4 && frameIdx <= 28;
  const fireHeat =
    frameIdx < 4
      ? 0.25
      : frameIdx <= 26
        ? 0.85
        : Math.max(0, 0.85 * (1 - (frameIdx - 26) / Math.max(1, totalFrames - 26)));

  // Slow flame sweep sweeping horizontally from left-center outward across cols 2..69 + burning shield top-to-bottom
  const burnT = frameIdx < 6 ? 0 : Math.min(1, (frameIdx - 6) / Math.max(1, totalFrames - 9));
  const flameSweepX =
    frameIdx <= 18
      ? Math.round(14 + ((frameIdx - 4) / 14) * 32)
      : Math.round(46 - ((frameIdx - 18) / 12) * 26);

  const lines: string[] = [];

  const isFlameCell = (rIdx: number, col: number): { hit: boolean; dist: number } => {
    if (!breathingFire || rIdx < mouthY - 0.5) return { hit: false, dist: 99 };
    const dr = Math.max(0, rIdx - mouthY);
    const targetSlope = (flameSweepX - mouthX) / 10.0;
    const beamCenterX = mouthX + dr * targetSlope;
    const halfWidth = 1.6 + dr * 1.15;
    const wobble = (((col * 5 + rIdx * 7 + frameIdx * 3) % 7) - 3) * 0.35;
    if (Math.abs(col - (beamCenterX + wobble)) <= halfWidth) {
      return { hit: true, dist: dr + Math.abs(col - beamCenterX) * 0.35 };
    }
    return { hit: false, dist: 99 };
  };

  // Upper 15 rows: Halftone Elder Dragon Crest looming through fire & embers
  for (let rIdx = 0; rIdx < CREST_HEIGHT; rIdx++) {
    const srcRowIdx = rIdx - dragonYShift;
    const crestRow =
      srcRowIdx >= 0 && srcRowIdx < CREST_HEIGHT ? DRAGON_CREST_ROWS[srcRowIdx]! : undefined;
    let out = "  ";
    let currentColor = "";

    const pushStyled = (color: string, ch: string) => {
      if (color !== currentColor) {
        if (currentColor) out += theme.reset;
        if (color) out += color;
        currentColor = color;
      }
      out += ch;
    };

    for (let col = 2; col < totalCols; col++) {
      if (crestRow) {
        const sCol = col - dragonLeft;
        if (sCol >= 0 && sCol < crestRow.length) {
          const ch = crestRow.charAt(sCol);
          if (ch !== " ") {
            // Subtle reveal fade during very first 3 frames
            if (frameIdx < 3 && (col * 3 + rIdx + frameIdx) % 3 === 0) {
              pushStyled(theme.gray, "·");
            } else {
              pushStyled(styleHalftoneCrestChar(ch, srcRowIdx, sCol, theme, fireHeat), ch);
            }
            continue;
          }
        }
      }

      const flame = isFlameCell(rIdx, col);
      if (flame.hit) {
        const seed = col * 7 + rIdx * 11 + frameIdx * 5;
        if (flame.dist <= 2.2) {
          pushStyled(theme.whiteBold, FIRE_CHARS_HOT[seed % FIRE_CHARS_HOT.length]!);
        } else if (flame.dist <= 5.0) {
          pushStyled(`${theme.yellow}${theme.bold}`, FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!);
        } else if (flame.dist <= 8.5) {
          pushStyled(theme.orange, FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!);
        } else {
          pushStyled(theme.red, FIRE_CHARS_TIP[seed % FIRE_CHARS_TIP.length]!);
        }
        continue;
      }

      if (breathingFire && rIdx >= 9 && (col * 13 + rIdx * 7 + frameIdx * 5) % 41 === 0) {
        pushStyled(theme.orange, "·");
      } else {
        pushStyled("", " ");
      }
    }

    if (currentColor) out += theme.reset;
    lines.push(out);
  }

  // Lower 6 rows (15..20): Armored shield slowly burning away radially/top-down -> exposing SENTINELX
  const maxBurnRadius = Math.round(burnT * 58);
  const fireFocusX = 24;

  for (let logoIdx = 0; logoIdx < LOGO_ROWS.length; logoIdx++) {
    const rIdx = CREST_HEIGHT + logoIdx;
    const row = LOGO_ROWS[logoIdx]!;
    const full = `${row.left}${row.x}`;
    const splitIdx = row.left.length;
    let out = "  ";
    let currentColor = "";

    const pushStyled = (color: string, ch: string) => {
      if (color !== currentColor) {
        if (currentColor) out += theme.reset;
        if (color) out += color;
        currentColor = color;
      }
      out += ch;
    };

    for (let col = 2; col < totalCols; col++) {
      const distFromImpact = Math.abs(col - fireFocusX) + logoIdx * 2.5;
      const jagged = (logoIdx * 5 + col * 3 + Math.floor(frameIdx / 2)) % 4;
      const burnDepth = maxBurnRadius - distFromImpact - jagged;
      const flame = isFlameCell(rIdx, col);

      if (flame.hit && burnDepth < 2) {
        const seed = col * 5 + rIdx * 13 + frameIdx * 3;
        if (flame.dist <= 7.0) {
          pushStyled(`${theme.yellow}${theme.bold}`, FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!);
        } else {
          pushStyled(theme.orange, FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!);
        }
        continue;
      }

      const logoCh = full.charAt(col);
      if (burnDepth < -6) {
        const plateCh =
          logoIdx === 0 || logoIdx === 5
            ? (col % 6 === 2 ? "▓" : "▒")
            : (logoIdx + col) % 4 === 0
              ? "▒"
              : "▓";
        pushStyled(theme.gray, plateCh);
      } else if (burnDepth < -3) {
        pushStyled(theme.red, (col + logoIdx + frameIdx) % 2 === 0 ? "▓" : "▒");
      } else if (burnDepth < 0) {
        const emberCh = (col + frameIdx) % 3 === 0 ? "*" : "░";
        pushStyled(burnDepth < -1 ? theme.orange : `${theme.yellow}${theme.bold}`, emberCh);
      } else if (burnDepth < 4) {
        if (logoCh !== " ") {
          pushStyled(burnDepth < 2 ? theme.whiteBold : `${theme.yellow}${theme.bold}`, logoCh);
        } else {
          const spark = (col * 7 + logoIdx * 11 + frameIdx * 5) % 8 === 0 ? "·" : " ";
          pushStyled(spark === " " ? "" : theme.orange, spark);
        }
      } else {
        if (logoCh === " ") {
          const tailSpark =
            burnDepth < 7 && (col * 13 + logoIdx * 7 + frameIdx) % 15 === 0 ? "·" : " ";
          pushStyled(tailSpark === " " ? "" : theme.red, tailSpark);
        } else {
          const targetColor =
            col < splitIdx ? `${theme[row.color]}${theme.bold}` : `${theme[row.xColor]}${theme.bold}`;
          pushStyled(targetColor, logoCh);
        }
      }
    }

    if (currentColor) out += theme.reset;
    lines.push(out);
  }

  // Row 21: ember burn progress along divider
  const scorchProgress = Math.round(burnT * 68);
  let ruleOut = "  ";
  for (let i = 0; i < 68; i++) {
    if (i < scorchProgress - 3) {
      ruleOut += `${theme.gray}─`;
    } else if (i <= scorchProgress + 1 && scorchProgress < 68 && burnT > 0) {
      ruleOut += i <= scorchProgress ? `${theme.yellow}═` : `${theme.orange}~`;
    } else {
      ruleOut += `${theme.gray}·`;
    }
  }
  lines.push(`${ruleOut}${theme.reset}`);

  // Row 22: status telemetry
  const progress = frameIdx / Math.max(1, totalFrames - 1);
  const stageText =
    DRAGON_STAGES[
      Math.min(DRAGON_STAGES.length - 1, Math.floor(progress * DRAGON_STAGES.length))
    ]!;
  const spin = SCAN_SPINNER[frameIdx % SCAN_SPINNER.length]!;
  const badgeColor = fireHeat > 0.35 ? theme.orange : theme.aqua;
  lines.push(`  ${badgeColor}${spin}${theme.reset} ${theme.gray}${stageText}${theme.reset}`);
  return lines;
}

function renderLogoWaveFrame(
  step: number,
  totalSteps: number,
  totalCols: number,
  finalLines: readonly string[],
  theme: AnsiTheme,
): string[] {
  const progress = totalSteps <= 1 ? 1 : step / (totalSteps - 1);
  const pulseCenter = Math.round(progress * (totalCols + 10)) - 5;
  const crestCool = renderDragonCrestLines(theme, Math.max(0, 0.25 * (1 - progress)));
  const out: string[] = [...crestCool];

  for (let rIdx = 0; rIdx < LOGO_ROWS.length; rIdx++) {
    const row = LOGO_ROWS[rIdx]!;
    const full = `${row.left}${row.x}`;
    const splitIdx = row.left.length;
    let line = "";
    let currentColor = "";

    const pushStyled = (color: string, ch: string) => {
      if (color !== currentColor) {
        if (currentColor) line += theme.reset;
        if (color) line += color;
        currentColor = color;
      }
      line += ch;
    };

    for (let col = 0; col < full.length; col++) {
      const ch = full.charAt(col);
      if (col < 2 || ch === " ") {
        pushStyled("", ch);
        continue;
      }
      const dist = Math.abs(col - pulseCenter);
      if (dist <= 2) {
        pushStyled(theme.whiteBold, ch);
      } else if (dist <= 5) {
        pushStyled(`${theme.cyan}${theme.bold}`, ch);
      } else {
        const targetColor =
          col < splitIdx ? `${theme[row.color]}${theme.bold}` : `${theme[row.xColor]}${theme.bold}`;
        pushStyled(targetColor, ch);
      }
    }
    if (currentColor) line += theme.reset;
    out.push(line);
  }

  out.push(finalLines[CREST_HEIGHT + 6]!);
  const spin = SCAN_SPINNER[step % SCAN_SPINNER.length]!;
  out.push(
    step >= totalSteps - 1
      ? `  ${theme.aqua}◈${theme.reset} ${theme.whiteBold}ready${theme.reset}`
      : `  ${theme.aqua}${spin}${theme.reset} ${theme.gray}awakening sentinelx engine${theme.reset}`,
  );
  return out;
}

export async function animateLogoReveal(
  version: string,
  theme: AnsiTheme,
  stdout: (line: string) => void,
  enabled: boolean,
): Promise<void> {
  const finalBanner = renderLogoBanner(version, theme);
  const finalLines = finalBanner.split("\n");
  const cols =
    typeof process.stdout?.columns === "number" && process.stdout.columns > 0
      ? process.stdout.columns
      : 84;
  const rows =
    typeof process.stdout?.rows === "number" && process.stdout.rows > 0
      ? process.stdout.rows
      : 28;
  if (!enabled || !theme.enabled || cols < 74 || rows < finalLines.length + 1) {
    stdout(finalBanner);
    return;
  }

  const totalCols = LOGO_ROWS[0]!.left.length + LOGO_ROWS[0]!.x.length;
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const writeFrame = (lines: readonly string[], isFirst: boolean) => {
    const prefix = isFirst ? "" : `\x1b[${lines.length}A\r`;
    const body = lines.map((l) => `\x1b[2K${l}`).join("\n");
    process.stdout.write(`${prefix}${body}\n`);
  };

  process.stdout.write("\x1b[?25l");
  try {
    // Stage 1: Realistic halftone elder dragon looms overhead, breathes fire, slowly melts armor off SENTINELX
    const dragonTotalFrames = 36;
    for (let f = 0; f < dragonTotalFrames; f++) {
      writeFrame(
        renderHalftoneDragonRevealFrame(f, dragonTotalFrames, totalCols, theme),
        f === 0,
      );
      await sleep(f < 3 ? 105 : f >= 29 ? 85 : 75);
    }

    // Stage 2: Dragon emblem cools into cyber-neon crown while SENTINELX ignites with horizontal pulse
    const waveSteps = 10;
    for (let s = 0; s < waveSteps; s++) {
      writeFrame(renderLogoWaveFrame(s, waveSteps, totalCols, finalLines, theme), false);
      await sleep(48);
    }

    writeFrame(finalLines, false);
    await sleep(60);
    void stdout;
  } finally {
    process.stdout.write("\x1b[?25h");
  }
}

export async function runWithAsciiAnimation<T>(
  enabled: boolean,
  theme: AnsiTheme,
  work: (setPhase: (label: string) => void) => Promise<T>,
  preset: AnimationPreset = "scan",
): Promise<T> {
  if (!enabled) {
    return work(() => { });
  }

  let tick = 0;
  let phase =
    preset === "neural"
      ? "Seq2Seq Transformer generating code patches..."
      : preset === "verify"
        ? "Re-scanning modified files..."
        : "Finding files to check...";
  const start = performance.now();

  const renderFrame = () => {
    const spin = SCAN_SPINNER[tick % SCAN_SPINNER.length]!;
    const core = NEURAL_CORES[Math.floor(tick / 2) % NEURAL_CORES.length]!;
    const elapsedSec = ((performance.now() - start) / 1000).toFixed(1);
    const wave =
      preset === "neural"
        ? buildRadarWave(tick, RADAR_WIDTH, "▸", "▹", "·")
        : buildRadarWave(tick, RADAR_WIDTH);
    tick++;

    let badge = `[${core} SCAN]`;
    let accent = theme.cyan;
    let waveColor = theme.aqua;
    if (preset === "neural") {
      badge = `[${core} AI-GEN]`;
      accent = theme.purple;
      waveColor = theme.magenta;
    } else if (preset === "verify") {
      badge = `[${core} VERIFY]`;
      accent = theme.green;
      waveColor = theme.cyan;
    }

    const line = theme.enabled
      ? `\r\x1b[2K${accent}${theme.bold}${spin} ${badge}${theme.reset} ${waveColor}[${wave}]${theme.reset} ${theme.whiteBold}${phase}${theme.reset} ${theme.gray}(${elapsedSec}s)${theme.reset}`
      : `\r${spin} ${badge} [${wave}] ${phase} (${elapsedSec}s)`;
    process.stderr.write(line);
  };

  if (theme.enabled) {
    process.stderr.write("\x1b[?25l");
  }
  renderFrame();
  const timer = setInterval(renderFrame, 60);

  try {
    const result = await work((next) => {
      phase = next;
    });
    const elapsed = performance.now() - start;
    if (elapsed < 320) {
      await new Promise((resolve) => setTimeout(resolve, 320 - elapsed));
    }
    return result;
  } finally {
    clearInterval(timer);
    process.stderr.write(theme.enabled ? "\r\x1b[2K\x1b[?25h" : "\r\x1b[2K");
  }
}
