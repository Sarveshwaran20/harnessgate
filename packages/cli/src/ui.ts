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

// High-res subpixel Braille flying dragon silhouette (44x12 UP/DOWN flap & 22x7 crest beside X)
const SKY_DRAGON_UP: readonly string[] = [
  " ⠠⠒⠲⠶⣿⣿⣿⣿⣿⣿⣶⣶⣤⣴⣦⣄                   ⣀⣤⣶⣶⣶⠶⠒⠂",
  "      ⠙⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣦⣄⡀ ⡀         ⣼⣿⣿⣿⣿⣿⣿⡟⠁",
  "      ⢠⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣷⣇     ⢀⣠⣴⣿⣿⣿⣿⣿⣿⠟⠛⠉",
  "     ⠚⠉⠉⠙⠛⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿     ⣰⣿⣿⣿⣿⣿⣿⠿⠿⠂",
  "          ⢸⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣇  ⣤⣾⣿⣿⣿⣿⠟⠋⢀",
  "          ⠚⠉⠉⠉⠙⣿⣿⣿⣿⣿⣿⣿⣿⣿⣧⡀⣸⣿⣿⣿⡿⠃⢀⣠⣈⣷⣤⣷⣤",
  "               ⠸⠛⠋⠙⠛⠿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣷⣾⣿⣿⣿⣿⣿⣿⣿⣿⣦⡀",
  "  ⣀⣀⣀⣀            ⣀⣦⣶⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⠟⠛⠛⠻⣿⣿⣿⠛⠿⠷",
  "⠴⠛⠛⠉⠉⠙⠛⢿⣦⣄⣀  ⢀⣀⣤⣶⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⠏⠁     ⠙⣿⡆",
  "        ⠉⠛⠿⣿⣿⣿⣿⡿⠿⣛⣻⣿⣿⣿⣿⣿⠛⠻⣿⣿⡛⠿⣿⣄       ⠈",
  "               ⢀⣼⡟⢛⣿⡿⠛⠛⠃   ⠙⣿⣆⠸⢻⣆",
  "              ⠐⣿⡿ ⠲⠟⠁      ⠈⠙⠋ ⠈⠁",
];

const SKY_DRAGON_DOWN: readonly string[] = [
  "        ⢀⣀⣀⣀⣀⣀⣠⣤⣄",
  "  ⢀⣀⣤⣴⣶⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣦⣄⡀ ⡀",
  " ⠈⠉ ⠈⠉⠻⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣷⣇        ⢀⣰⣶⣶⣶⣶⣾⣿⣷⣶⠶⠦⠄",
  "      ⢀⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿     ⠠⣶⣶⣿⣿⣿⣿⣿⣿⣿⣿⡟⠁",
  "     ⠴⠛⠉⠉⠙⢿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣇  ⣤⣶⣾⣿⣿⣿⣿⣿⣿⣿⣿⠋⠉⠉",
  "          ⣸⠿⠟⠛⠻⣿⣿⣿⣿⣿⣿⣿⣿⣿⣧⡀⣸⣿⣿⣿⡿⠋⢛⣻⣉⣿⣭⣷⣤",
  "          ⠁    ⠹⠛⠋⠙⠛⠿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣷⣾⣿⣿⣿⣿⣿⣿⣿⣿⣦⡀",
  "  ⣀⣀⣀⣀            ⣀⣦⣶⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⠟⠛⠛⠻⣿⣿⣿⠛⠿⠷",
  "⠴⠛⠛⠉⠉⠙⠛⢿⣦⣄⣀  ⢀⣀⣤⣶⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⠏⠁     ⠙⣿⡆",
  "        ⠉⠛⠿⣿⣿⣿⣿⡿⠿⣛⣻⣿⣿⣿⣿⣿⠛⠻⣿⣿⡛⠿⣿⣄       ⠈",
  "               ⢀⣼⡟⢛⣿⡿⠛⠛⠃   ⠙⣿⣆⠸⢻⣆",
  "              ⠐⣿⡿ ⠲⠟⠁      ⠈⠙⠋ ⠈⠁",
];

const DRAGON_BADGE_ROWS: readonly string[] = [
  " ⠘⠛⢿⣿⣿⣶⣷⣦⡀      ⣠⣤⣴⣶⠖⠁",
  "   ⣼⣿⣿⣿⣿⣿⣿⣷⡆  ⢠⣶⣿⣿⡿⠋",
  "     ⣿⣿⣿⣿⣿⣿⣧ ⣴⣿⣿⠟⠋⠁",
  "     ⠁ ⠹⠿⠿⣿⣿⣷⣾⣿⣧⣴⣾⣾⣦⡀",
  "⢀⡤⢤⣄⡀   ⣠⣴⣾⣿⣿⣿⣿⣿⠟⠉⠻⣿⡛⠃",
  "   ⠈⠛⠷⠶⠿⢿⣿⣿⣿⠻⢿⡿⣧   ⠈⠁",
  "       ⢰⡏⠽⠋⠁  ⠿⠘⠃",
];

const CREST_ORCHID = "\x1b[38;5;177;1m";
const CREST_INDIGO = "\x1b[38;5;99;1m";
const CREST_ICE_TIP = "\x1b[38;5;81;1m";
const CREST_SLATE_TEAL = "\x1b[38;5;67m";

function styleBrailleDragonChar(
  rIdx: number,
  cIdx: number,
  widthCols: number,
  totalRows: number,
  theme: AnsiTheme,
  hot = false,
): string {
  const isHeadRegion =
    cIdx >= Math.floor(widthCols * 0.68) &&
    rIdx >= Math.floor(totalRows * 0.35) &&
    rIdx <= Math.floor(totalRows * 0.8);

  if (hot) {
    if (isHeadRegion) return `${theme.yellow}${theme.bold}`;
    if (rIdx <= Math.floor(totalRows * 0.28)) return `${theme.red}${theme.bold}`;
    return theme.orange;
  }

  // Unified cyber-aurora palette matching SENTINELX's X column row-for-row:
  // magenta (top) -> orchid/purple (mid) -> electric blue/cyan (jaw/lower) -> aqua -> slate-teal base
  if (widthCols <= 24) {
    if (rIdx <= 1) {
      if (cIdx <= 8) return `${theme.magenta}${theme.bold}`;
      if (cIdx <= 14) return CREST_ORCHID;
      if (cIdx <= 18) return `${theme.purple}${theme.bold}`;
      return CREST_ICE_TIP;
    }
    if (rIdx === 2) {
      if (cIdx <= 12) return `${theme.purple}${theme.bold}`;
      if (cIdx <= 16) return CREST_INDIGO;
      return `${theme.blue}${theme.bold}`;
    }
    if (rIdx === 3) {
      if (cIdx <= 11) return `${theme.purple}${theme.bold}`;
      if (cIdx === 18) return theme.whiteBold;
      if (cIdx >= 19) return `${theme.cyan}${theme.bold}`;
      return `${theme.aqua}${theme.bold}`;
    }
    if (rIdx === 4) {
      if (cIdx <= 14) return `${theme.cyan}${theme.bold}`;
      if (cIdx >= 20) return theme.whiteBold;
      return `${theme.aqua}${theme.bold}`;
    }
    if (rIdx === 5) {
      if (cIdx <= 12) return `${theme.aqua}${theme.bold}`;
      return `${theme.blue}${theme.bold}`;
    }
    return CREST_SLATE_TEAL;
  }

  if (rIdx <= 1) return `${theme.cyan}${theme.bold}`;
  if (isHeadRegion) return `${theme.whiteBold}`;
  if (rIdx <= 4) return `${theme.aqua}${theme.bold}`;
  if (rIdx <= 7) return `${theme.blue}${theme.bold}`;
  return `${theme.purple}${theme.bold}`;
}

function styleDragonString(text: string, rIdx: number, widthCols: number, totalRows: number, theme: AnsiTheme, hot = false): string {
  if (!theme.enabled) return text;
  let out = "";
  let currentColor = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (ch === " ") {
      if (currentColor) {
        out += theme.reset;
        currentColor = "";
      }
      out += " ";
      continue;
    }
    const nextColor = styleBrailleDragonChar(rIdx, i, widthCols, totalRows, theme, hot);
    if (nextColor !== currentColor) {
      if (currentColor) out += theme.reset;
      out += nextColor;
      currentColor = nextColor;
    }
    out += ch;
  }
  if (currentColor) out += theme.reset;
  return out;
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
  const cols =
    typeof process.stdout?.columns === "number" && process.stdout.columns > 0
      ? process.stdout.columns
      : 100;
  const showSideDragon = cols >= 93;
  const ruleLine = "  ────────────────────────────────────────────────────────────────────";
  const tagLine = `  Offline security & AI fixer   v${version}   (19 rules · local ONNX)`;

  const badgeSuffix = (idx: number): string => {
    if (!showSideDragon) return "";
    const rowText = DRAGON_BADGE_ROWS[idx];
    if (!rowText) return "";
    return ` ${styleDragonString(rowText, idx, 22, DRAGON_BADGE_ROWS.length, theme, false)}`;
  };

  if (!theme.enabled) {
    return [
      ...LOGO_ROWS.map((r, i) => `${r.left}${r.x}${badgeSuffix(i)}`),
      `${ruleLine}${badgeSuffix(6)}`,
      tagLine,
    ].join("\n");
  }

  return [
    ...LOGO_ROWS.map(
      (r, i) =>
        `${theme[r.color]}${theme.bold}${r.left}${theme.reset}${theme[r.xColor]}${theme.bold}${r.x}${theme.reset}${badgeSuffix(i)}`,
    ),
    `${theme.gray}${ruleLine}${theme.reset}${badgeSuffix(6)}`,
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

const SKY_ROWS = SKY_DRAGON_UP.length; // 12 sky rows above covered logo

const FIRE_CHARS_HOT = ["*", "=", "✦", "~"] as const;
const FIRE_CHARS_MID = ["~", "≈", "^", "*"] as const;
const FIRE_CHARS_TIP = ["░", "^", "~", "·"] as const;

const DRAGON_STAGES = [
  "winged dragon swooping overhead",
  "breathing inferno down onto cover",
  "armor cover melting away slowly...",
  "dragon flying off — docking crest",
] as const;

function renderFlyingDragonBurnFrame(
  frameIdx: number,
  totalFrames: number,
  totalCols: number,
  theme: AnsiTheme,
): string[] {
  // 44x12 Braille dragon flaps left-to-right across sky breathing downward fire, then flies clear off right!
  const flightFrames = 30;
  const flightT = Math.min(1, frameIdx / Math.max(1, flightFrames - 1));
  const dragonLeft =
    frameIdx < flightFrames ? Math.round(-28 + flightT * 108) : totalCols + 16;
  const dragonYShift =
    frameIdx >= 25 ? -Math.min(2, frameIdx - 24) : 0;
  const wingsUp = Math.floor(frameIdx / 2) % 2 === 0;
  const sprite = wingsUp ? SKY_DRAGON_UP : SKY_DRAGON_DOWN;

  const mouthX = dragonLeft + 41;
  const mouthY = 7.7 + dragonYShift;
  const breathingFire = frameIdx >= 3 && frameIdx <= 25 && mouthX >= 0;

  // Cover slowly burns left-to-right beneath the cascading inferno
  const burnT = frameIdx < 5 ? 0 : Math.min(1, (frameIdx - 5) / Math.max(1, totalFrames - 7));
  const baseBurnFront = Math.round(-6 + burnT * (totalCols + 20));
  const lines: string[] = [];

  const isFlameCell = (rIdx: number, col: number): { hit: boolean; dist: number } => {
    if (!breathingFire || rIdx < mouthY - 0.5) return { hit: false, dist: 99 };
    const dr = Math.max(0, rIdx - mouthY);
    const beamCenterX = mouthX + dr * 0.72;
    const halfWidth = 1.6 + dr * 0.68;
    const wobble = (((col * 5 + rIdx * 7 + frameIdx * 3) % 7) - 3) * 0.28;
    if (Math.abs(col - (beamCenterX + wobble)) <= halfWidth) {
      return { hit: true, dist: dr + Math.abs(col - beamCenterX) * 0.42 };
    }
    return { hit: false, dist: 99 };
  };

  // Top 12 rows: Braille winged dragon flapping across sky
  for (let rIdx = 0; rIdx < SKY_ROWS; rIdx++) {
    const srcRow = rIdx - dragonYShift;
    const dragonRow =
      srcRow >= 0 && srcRow < sprite.length ? sprite[srcRow]! : undefined;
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
      if (dragonRow) {
        const sCol = col - dragonLeft;
        if (sCol >= 0 && sCol < dragonRow.length) {
          const sCh = dragonRow.charAt(sCol);
          if (sCh !== " ") {
            pushStyled(
              styleBrailleDragonChar(srcRow, sCol, 44, sprite.length, theme, breathingFire),
              sCh,
            );
            continue;
          }
        }
      }

      const flame = isFlameCell(rIdx, col);
      if (flame.hit) {
        const seed = col * 7 + rIdx * 11 + frameIdx * 5;
        if (flame.dist <= 2.4) {
          pushStyled(theme.whiteBold, FIRE_CHARS_HOT[seed % FIRE_CHARS_HOT.length]!);
        } else if (flame.dist <= 5.5) {
          pushStyled(`${theme.yellow}${theme.bold}`, FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!);
        } else if (flame.dist <= 9.0) {
          pushStyled(theme.orange, FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!);
        } else {
          pushStyled(theme.red, FIRE_CHARS_TIP[seed % FIRE_CHARS_TIP.length]!);
        }
        continue;
      }

      if (
        rIdx >= 9 &&
        breathingFire &&
        col < mouthX &&
        col > mouthX - 24 &&
        (col * 13 + rIdx * 7 + frameIdx * 5) % 21 === 0
      ) {
        pushStyled(theme.orange, "·");
      } else {
        pushStyled("", " ");
      }
    }

    if (currentColor) out += theme.reset;
    lines.push(out);
  }

  // Lower 6 rows (12..17): Shield slowly burning away to reveal SENTINELX
  for (let logoIdx = 0; logoIdx < LOGO_ROWS.length; logoIdx++) {
    const rIdx = SKY_ROWS + logoIdx;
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
      const jagged = (logoIdx * 5 + col * 3 + Math.floor(frameIdx / 2)) % 4;
      const burnDepth = baseBurnFront - logoIdx * 2 - jagged - col;
      const flame = isFlameCell(rIdx, col);

      if (flame.hit && burnDepth < 2) {
        const seed = col * 5 + rIdx * 13 + frameIdx * 3;
        pushStyled(
          flame.dist <= 8.0 ? `${theme.yellow}${theme.bold}` : theme.orange,
          FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!,
        );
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

  // Row 18: scorch progress bar
  const scorchEnd = Math.max(0, Math.min(68, baseBurnFront - 2));
  let ruleOut = "  ";
  for (let i = 0; i < 68; i++) {
    if (i < scorchEnd - 3) {
      ruleOut += `${theme.gray}─`;
    } else if (i <= scorchEnd + 2 && scorchEnd < 68) {
      ruleOut += i <= scorchEnd ? `${theme.yellow}═` : `${theme.orange}~`;
    } else {
      ruleOut += `${theme.gray}·`;
    }
  }
  lines.push(`${ruleOut}${theme.reset}`);

  // Row 19: status
  const progress = frameIdx / Math.max(1, totalFrames - 1);
  const stageText =
    DRAGON_STAGES[
      Math.min(DRAGON_STAGES.length - 1, Math.floor(progress * DRAGON_STAGES.length))
    ]!;
  const spin = SCAN_SPINNER[frameIdx % SCAN_SPINNER.length]!;
  const badgeColor = frameIdx < flightFrames ? theme.orange : theme.aqua;
  lines.push(`  ${badgeColor}${spin}${theme.reset} ${theme.gray}${stageText}${theme.reset}`);
  return lines;
}

function renderDockNearXFrame(
  step: number,
  totalSteps: number,
  totalCols: number,
  finalLines: readonly string[],
  showSideDragon: boolean,
  theme: AnsiTheme,
): string[] {
  const canvasHeight = SKY_ROWS + finalLines.length; // 12 + 8 = 20
  const progress = totalSteps <= 1 ? 1 : step / (totalSteps - 1);
  const topOffset = Math.round((1 - progress) * SKY_ROWS);
  const pulseCenter = Math.round(progress * (totalCols + 10)) - 5;
  const out: string[] = [];

  for (let r = 0; r < topOffset; r++) {
    out.push("");
  }

  const sideRevealCols =
    showSideDragon && progress >= 0.4
      ? Math.round(((progress - 0.4) / 0.6) * 22)
      : 0;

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

    const sideRow = DRAGON_BADGE_ROWS[rIdx];
    if (sideRow && sideRevealCols > 0) {
      const partial = sideRow.slice(0, sideRevealCols);
      line += ` ${styleDragonString(partial, rIdx, 22, DRAGON_BADGE_ROWS.length, theme, progress < 0.72)}`;
    }
    out.push(line);
  }

  const ruleBase = `${theme.gray}  ────────────────────────────────────────────────────────────────────${theme.reset}`;
  const sideRuleRow = DRAGON_BADGE_ROWS[6];
  const sideRuleSuffix =
    sideRuleRow && sideRevealCols > 0
      ? ` ${styleDragonString(sideRuleRow.slice(0, sideRevealCols), 6, 22, DRAGON_BADGE_ROWS.length, theme, progress < 0.72)}`
      : "";
  out.push(`${ruleBase}${sideRuleSuffix}`);
  const spin = SCAN_SPINNER[step % SCAN_SPINNER.length]!;
  out.push(
    step >= totalSteps - 1
      ? `  ${theme.aqua}◈${theme.reset} ${theme.whiteBold}ready${theme.reset}`
      : `  ${theme.aqua}${spin}${theme.reset} ${theme.gray}docking dragon crest near X${theme.reset}`,
  );

  while (out.length < canvasHeight) {
    out.push("");
  }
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
      : 100;
  const rows =
    typeof process.stdout?.rows === "number" && process.stdout.rows > 0
      ? process.stdout.rows
      : 28;
  if (!enabled || !theme.enabled || cols < 74 || rows < 21) {
    stdout(finalBanner);
    return;
  }

  const showSideDragon = cols >= 93;
  const totalCols = LOGO_ROWS[0]!.left.length + LOGO_ROWS[0]!.x.length;
  const canvasHeight = SKY_ROWS + finalLines.length; // 20 rows fixed
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const writeFrame = (lines: readonly string[], isFirst: boolean) => {
    const prefix = isFirst ? "" : `\x1b[${lines.length}A\r`;
    const body = lines.map((l) => `\x1b[2K${l}`).join("\n");
    process.stdout.write(`${prefix}${body}\n`);
  };

  process.stdout.write("\x1b[?25l");
  try {
    // Stage 1: Braille winged dragon flaps across sky breathing downward fire onto cover, burns slowly, flies off right
    const dragonTotalFrames = 37;
    for (let f = 0; f < dragonTotalFrames; f++) {
      writeFrame(
        renderFlyingDragonBurnFrame(f, dragonTotalFrames, totalCols, theme),
        f === 0,
      );
      await sleep(f < 3 ? 105 : f >= 31 ? 85 : 75);
    }

    // Stage 2: Sky dragon is gone; exposed SENTINELX rises & line-art dragon crest docks near X
    const dockSteps = 11;
    for (let s = 0; s < dockSteps; s++) {
      writeFrame(
        renderDockNearXFrame(s, dockSteps, totalCols, finalLines, showSideDragon, theme),
        false,
      );
      await sleep(48);
    }

    const settledFrame = [...finalLines, ...Array.from({ length: canvasHeight - finalLines.length }, () => "")];
    writeFrame(settledFrame, false);
    process.stdout.write(`\x1b[${SKY_ROWS}A\r\x1b[J`);
    await sleep(50);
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
