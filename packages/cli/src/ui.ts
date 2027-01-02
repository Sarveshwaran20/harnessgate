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

  if (!theme.enabled) {
    return [
      ...LOGO_ROWS.map((r) => `${r.left}${r.x}`),
      ruleLine,
      tagLine,
    ].join("\n");
  }

  return [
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

const SKY_ROWS = 12; // Rows 0..10 sky arena for beast, row 11 impact zone, rows 12..17 shielded logo

const DEMON_DRAGON_UP = [
  "         /\\__                 /\\__                      ",
  "        /▓▓\\ \\__             /▓▓\\ \\__        ____       ",
  "       /▓▒▒▒\\   \\__         /▓▒▒▒\\   \\__  __/  _/       ",
  "      /▓▒▒░▒▒\\_  \\ \\       /▓▒▒░▒▒\\_  \\ \\/  / /         ",
  "     /▓▒▒░░░▒▒▒\\__\\ \\     /▓▒▒░░░▒▒▒\\__\\▓█/ /____       ",
  "    /▓▒░░  ░░▒▒▓▓█\\  \\___/▓▒░░  ░░▒▒▓▓███/▄@█   _\\      ",
  "   /▓▒░   /\\_/\\░▒▓██\\__/▓███████████████████▄██▀ >      ",
  "<=<===___//   \\\\/  \\█████████████▀▀▀\\  ▀vvvvvv/         ",
  "        \\____/      \\__▀▀▀▀█████▓    \\   ^^^^^>         ",
  "                      / //   \\\\  \\____/                 ",
  "                     (_//     \\\\_)                      ",
] as const;

const DEMON_DRAGON_DOWN = [
  "                                             ____       ",
  "                                          __/  _/       ",
  "                     __                  /  / /         ",
  "       ____       __/▓▓\\______     _____▓█/ /____       ",
  "      /▓▓▓▓\\_____/▓▒▒▓▓▓█████▓\\___/▓█████/▄@█   _\\      ",
  "<=<===___▓▓██████▓▓████████████████████████▄██▀ >       ",
  "       /▓▒░░░▒▒▓▓▀▀▀\\  /▓▒░░░▒▒▓▓▀▀▀\\  ▀vvvvvv/         ",
  "      /▓▒░░  ░░▒/    \\/▓▒░░  ░░▒/    \\   ^^^^^>         ",
  "     /▓▒░  /\\  /   // \\▓▒░  /\\ /  \\___/                 ",
  "    (_/   (/ \\/   //   (_/ (/  \\)                       ",
  "                 (/                                     ",
] as const;

// Multi-tone dark fantasy beast palette (obsidian wings, volcanic scales, gold demon eye, ivory fangs)
const BEAST_SCALE_CORE = "\x1b[38;5;124;1m";
const BEAST_MEMBRANE_DARK = "\x1b[38;5;88m";
const BEAST_MEMBRANE_SHADOW = "\x1b[38;5;239m";
const BEAST_HORN_RIDGE = "\x1b[38;5;160;1m";
const BEAST_DEMON_EYE = "\x1b[38;5;226;1m";

const FIRE_CHARS_HOT = ["*", "=", "✦", "~"] as const;
const FIRE_CHARS_MID = ["~", "≈", "^", "*"] as const;
const FIRE_CHARS_TIP = ["░", "^", "~", "·"] as const;

const DRAGON_STAGES = [
  "dark elder beast approaching overhead",
  "infernal breath scorching armor seal",
  "shield melting slowly under flame",
  "ashes clearing — revealing sentinelx",
] as const;

function styleDragonGlyph(
  sCh: string,
  sRowIdx: number,
  sCol: number,
  theme: AnsiTheme,
): { color: string; glyph: string } {
  if (sCh === "@") {
    return { color: BEAST_DEMON_EYE, glyph: "◈" };
  }
  if (sCh === "v" || sCh === "^") {
    return { color: theme.whiteBold, glyph: sCh };
  }
  if (sCh === ">" && sRowIdx >= 6 && sCol >= 44) {
    return { color: theme.whiteBold, glyph: sCh };
  }
  if (sCh === "█" || sCh === "▀" || sCh === "▄") {
    return { color: BEAST_SCALE_CORE, glyph: sCh };
  }
  if (sCh === "▓") {
    return { color: `${theme.red}${theme.bold}`, glyph: sCh };
  }
  if (sCh === "▒") {
    return { color: BEAST_MEMBRANE_DARK, glyph: sCh };
  }
  if (sCh === "░") {
    return { color: BEAST_MEMBRANE_SHADOW, glyph: sCh };
  }
  // Horn/ridge/tail/talon contours
  if (sCol >= 40 && sRowIdx <= 4) {
    return { color: theme.gray, glyph: sCh };
  }
  if (sCol <= 5 && (sCh === "<" || sCh === "=")) {
    return { color: theme.orange, glyph: sCh };
  }
  return { color: BEAST_HORN_RIDGE, glyph: sCh };
}

function renderOverheadDragonBurnFrame(
  frameIdx: number,
  totalFrames: number,
  totalCols: number,
  theme: AnsiTheme,
): string[] {
  const flightFrames = 30;
  const flightProgress = Math.min(1, frameIdx / Math.max(1, flightFrames - 1));
  // 56-col beast enters from left (-44), swoops cleanly overhead, exits top-right (+74)
  const dragonLeft =
    frameIdx < flightFrames ? Math.round(-44 + flightProgress * 118) : totalCols + 10;
  const dragonYShift =
    frameIdx < 4 ? 0 : frameIdx >= 25 ? -1 : 0;
  const wingsUp = Math.floor(frameIdx / 2) % 2 === 0;
  const sprite = wingsUp ? DEMON_DRAGON_UP : DEMON_DRAGON_DOWN;

  // Fanged mouth origin tracks exact skull/jaw bob between UP (row ~7.5) and DOWN (row ~6.5)
  const mouthX = dragonLeft + 48;
  const mouthY = (wingsUp ? 7.4 : 6.4) + dragonYShift;
  const breathingFire = frameIdx >= 4 && frameIdx <= 28 && mouthX >= 0;

  // Slow diagonal burn progression across the lower shield
  const burnProgress =
    frameIdx < 7 ? 0 : Math.min(1, (frameIdx - 7) / Math.max(1, totalFrames - 9));
  const baseBurnFront = Math.round(-6 + burnProgress * (totalCols + 20));
  const lines: string[] = [];

  const isFlameCell = (rIdx: number, col: number): { hit: boolean; dist: number } => {
    if (!breathingFire || rIdx < mouthY - 0.9) return { hit: false, dist: 99 };
    const dr = Math.max(0, rIdx - mouthY);
    const beamCenterX = mouthX + dr * 0.92;
    const halfWidth = 1.9 + dr * 0.65;
    const wobble = (((col * 5 + rIdx * 7 + frameIdx * 3) % 7) - 3) * 0.28;
    if (Math.abs(col - (beamCenterX + wobble)) <= halfWidth) {
      return { hit: true, dist: dr + Math.abs(col - beamCenterX) * 0.42 };
    }
    return { hit: false, dist: 99 };
  };

  // Top rows 0..11: dark sky + elder beast + cascading diagonal inferno
  for (let rIdx = 0; rIdx < SKY_ROWS; rIdx++) {
    const sRowIdx = rIdx - dragonYShift;
    const spriteRow = sRowIdx >= 0 && sRowIdx < sprite.length ? sprite[sRowIdx]! : undefined;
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
      if (spriteRow) {
        const sCol = col - dragonLeft;
        if (sCol >= 0 && sCol < spriteRow.length) {
          const sCh = spriteRow.charAt(sCol);
          if (sCh !== " ") {
            const styled = styleDragonGlyph(sCh, sRowIdx, sCol, theme);
            pushStyled(styled.color, styled.glyph);
            continue;
          }
        }
      }

      const flame = isFlameCell(rIdx, col);
      if (flame.hit) {
        const seed = col * 7 + rIdx * 11 + frameIdx * 5;
        if (flame.dist <= 2.6) {
          pushStyled(theme.whiteBold, FIRE_CHARS_HOT[seed % FIRE_CHARS_HOT.length]!);
        } else if (flame.dist <= 5.5) {
          pushStyled(`${theme.yellow}${theme.bold}`, FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!);
        } else if (flame.dist <= 8.8) {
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
        col > mouthX - 28 &&
        (col * 13 + rIdx * 7 + frameIdx * 5) % 19 === 0
      ) {
        pushStyled(theme.orange, "·");
      } else {
        pushStyled("", " ");
      }
    }

    if (currentColor) out += theme.reset;
    lines.push(out);
  }

  // Lower rows 12..17: heavy cover slowly burning away -> exposing glowing SENTINELX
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
      const rowBurnFront = baseBurnFront - logoIdx * 2 - jagged;
      const burnDepth = rowBurnFront - col;
      const flame = isFlameCell(rIdx, col);

      if (flame.hit && burnDepth < 3) {
        const seed = col * 5 + rIdx * 13 + frameIdx * 3;
        if (flame.dist <= 8.0) {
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

  // Row 18: scorch bar
  const scorchEnd = Math.max(0, Math.min(68, baseBurnFront - 2));
  let ruleOut = "  ";
  for (let i = 0; i < 68; i++) {
    if (i < scorchEnd - 4) {
      ruleOut += `${theme.gray}─`;
    } else if (i <= scorchEnd + 2 && scorchEnd < 68) {
      ruleOut += i <= scorchEnd ? `${theme.yellow}═` : `${theme.orange}~`;
    } else {
      ruleOut += `${theme.gray}·`;
    }
  }
  lines.push(`${ruleOut}${theme.reset}`);

  // Row 19: status
  const overallProgress = frameIdx / Math.max(1, totalFrames - 1);
  const stageText =
    DRAGON_STAGES[
      Math.min(DRAGON_STAGES.length - 1, Math.floor(overallProgress * DRAGON_STAGES.length))
    ]!;
  const spin = SCAN_SPINNER[frameIdx % SCAN_SPINNER.length]!;
  const badgeColor = frameIdx < flightFrames ? theme.red : theme.yellow;
  lines.push(`  ${badgeColor}${spin}${theme.reset} ${theme.gray}${stageText}${theme.reset}`);
  return lines;
}

function renderLogoEmergeFrame(
  step: number,
  totalSteps: number,
  totalCols: number,
  finalLines: readonly string[],
  theme: AnsiTheme,
): string[] {
  const canvasHeight = SKY_ROWS + finalLines.length; // 12 + 8 = 20
  const progress = totalSteps <= 1 ? 1 : step / (totalSteps - 1);
  const topOffset = Math.round((1 - progress) * SKY_ROWS);
  const pulseCenter = Math.round(progress * (totalCols + 8)) - 4;
  const out: string[] = [];

  for (let r = 0; r < topOffset; r++) {
    out.push("");
  }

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
      const distFromPulse = Math.abs(col - pulseCenter);
      if (distFromPulse <= 2) {
        pushStyled(theme.whiteBold, ch);
      } else if (distFromPulse <= 5) {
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

  out.push(finalLines[6]!);
  const spin = SCAN_SPINNER[step % SCAN_SPINNER.length]!;
  out.push(
    step >= totalSteps - 1
      ? `  ${theme.aqua}◈${theme.reset} ${theme.whiteBold}ready${theme.reset}`
      : `  ${theme.aqua}${spin}${theme.reset} ${theme.gray}activating sentinelx engine${theme.reset}`,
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
      : 84;
  const rows =
    typeof process.stdout?.rows === "number" && process.stdout.rows > 0
      ? process.stdout.rows
      : 28;
  if (!enabled || !theme.enabled || cols < 74 || rows < 21) {
    stdout(finalBanner);
    return;
  }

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
    const dragonTotalFrames = 38;
    for (let f = 0; f < dragonTotalFrames; f++) {
      writeFrame(
        renderOverheadDragonBurnFrame(f, dragonTotalFrames, totalCols, theme),
        f === 0,
      );
      await sleep(f < 3 ? 110 : f >= 30 ? 90 : 75);
    }

    const emergeSteps = 11;
    for (let s = 0; s < emergeSteps; s++) {
      writeFrame(renderLogoEmergeFrame(s, emergeSteps, totalCols, finalLines, theme), false);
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
