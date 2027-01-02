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

const DRAGON_WINGS_UP = [
  "      /\\   /\\      /\\   ",
  "  ___/  \\_/  \\__  / o\\  ",
  "<=___   /\\__/\\  \\/  \\_> ",
  "     \\_/      \\____/    ",
  "       //   \\\\          ",
  "      (/     \\)         ",
] as const;

const DRAGON_WINGS_DOWN = [
  "                   /\\   ",
  "  ___     ____    / o\\  ",
  "<=___\\___/    \\__/  \\_> ",
  "     /  /\\__/\\___/      ",
  "    / _/    \\\\          ",
  "   (_/       \\)         ",
] as const;

const FIRE_CHARS_HOT = ["*", "=", "✦", "~"] as const;
const FIRE_CHARS_MID = ["~", "≈", "^", "*"] as const;
const FIRE_CHARS_TIP = ["░", "^", "~", "·"] as const;

const DRAGON_STAGES = [
  "sealed payload shield detected",
  "dragon swoop — igniting cover",
  "burning armor off wordmark",
  "cooling embers — exposing engine",
] as const;

function renderDragonBurnFrame(
  frameIdx: number,
  totalFrames: number,
  totalCols: number,
  theme: AnsiTheme,
): string[] {
  const progress = totalFrames <= 1 ? 1 : frameIdx / (totalFrames - 1);
  // Dragon enters from left (-14) and flies completely clear off the right (+74)
  const dragonLeft = Math.round(-14 + progress * 88);
  const mouthX = dragonLeft + 22;
  const burnFrontX = dragonLeft + 18;
  const wingsUp = Math.floor(frameIdx / 2) % 2 === 0;
  const sprite = wingsUp ? DRAGON_WINGS_UP : DRAGON_WINGS_DOWN;
  const lines: string[] = [];

  for (let rIdx = 0; rIdx < LOGO_ROWS.length; rIdx++) {
    const row = LOGO_ROWS[rIdx]!;
    const full = `${row.left}${row.x}`;
    const splitIdx = row.left.length;
    const spriteRow = sprite[rIdx]!;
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
      // 1) Flying dragon sprite on top layer when visible inside [2, totalCols)
      const sCol = col - dragonLeft;
      if (sCol >= 0 && sCol < spriteRow.length) {
        const sCh = spriteRow.charAt(sCol);
        if (sCh !== " ") {
          if (sCh === "o") {
            pushStyled(`${theme.yellow}${theme.bold}`, sCh);
          } else if (sCh === ">" || sCh === "<") {
            pushStyled(`${theme.orange}${theme.bold}`, sCh);
          } else if (rIdx <= 1 && sCol >= 18) {
            pushStyled(`${theme.orange}${theme.bold}`, sCh);
          } else {
            pushStyled(`${theme.red}${theme.bold}`, sCh);
          }
          continue;
        }
      }

      // 2) Roaring ASCII flame cone blasting rightward from dragon mouth onto cover
      const dx = col - mouthX;
      if (dx >= 1 && dx <= 17 && mouthX >= 0 && mouthX < totalCols + 4) {
        const spread = 0.55 + dx * 0.21;
        const dy = Math.abs(rIdx - 2.35);
        const edgeJitter = ((col * 3 + rIdx * 7 + frameIdx * 5) % 10) / 14;
        if (dy <= spread - (dx > 12 ? edgeJitter : 0)) {
          const seed = col * 5 + rIdx * 11 + frameIdx * 3;
          if (dx <= 4) {
            pushStyled(theme.whiteBold, FIRE_CHARS_HOT[seed % FIRE_CHARS_HOT.length]!);
          } else if (dx <= 8) {
            pushStyled(`${theme.yellow}${theme.bold}`, FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!);
          } else if (dx <= 13) {
            pushStyled(theme.orange, FIRE_CHARS_MID[seed % FIRE_CHARS_MID.length]!);
          } else {
            pushStyled(theme.red, FIRE_CHARS_TIP[seed % FIRE_CHARS_TIP.length]!);
          }
          continue;
        }
      }

      // 3) Armored dark cover slowly burning away into glowing embers -> final SENTINELX logo
      const logoCh = full.charAt(col);
      const jagged = (rIdx * 5 + col * 3 + Math.floor(frameIdx / 2)) % 3;
      const burnDepth = burnFrontX - col - jagged;

      if (burnDepth < -4) {
        // Unburned dark cover hiding the logo
        const plateChar =
          rIdx === 0 || rIdx === 5
            ? (col % 6 === 2 ? "▓" : "▒")
            : (rIdx + col) % 4 === 0
              ? "▒"
              : "▓";
        pushStyled(theme.gray, plateChar);
      } else if (burnDepth < -2) {
        // Cover heating up on the scorch boundary
        pushStyled(theme.red, (col + rIdx + frameIdx) % 2 === 0 ? "▓" : "▒");
      } else if (burnDepth < 0) {
        // Shield disintegrating in fire sparks
        const ashCh = (col + frameIdx) % 3 === 0 ? "*" : "░";
        pushStyled(burnDepth < -1 ? theme.orange : `${theme.yellow}${theme.bold}`, ashCh);
      } else if (burnDepth < 3) {
        // Newly exposed SENTINELX glyphs still glowing amber-white with falling sparks
        if (logoCh !== " ") {
          pushStyled(burnDepth < 1.5 ? theme.whiteBold : `${theme.yellow}${theme.bold}`, logoCh);
        } else {
          const spark = (col * 7 + rIdx * 13 + frameIdx * 5) % 9 === 0 ? "·" : " ";
          pushStyled(spark === " " ? "" : theme.orange, spark);
        }
      } else {
        // Cooled & permanently revealed SENTINELX logo
        if (logoCh === " ") {
          const fadeSpark =
            burnDepth < 6 && (col * 11 + rIdx * 5 + frameIdx) % 17 === 0 ? "·" : " ";
          pushStyled(fadeSpark === " " ? "" : theme.red, fadeSpark);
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

  // Scorch progress bar / ember rule along row 7
  const scorchEnd = Math.max(0, Math.min(68, burnFrontX - 2));
  const flameTip = Math.max(scorchEnd, Math.min(68, mouthX + 12));
  let ruleOut = "  ";
  for (let i = 0; i < 68; i++) {
    if (i < scorchEnd - 3) {
      ruleOut += `${theme.gray}─`;
    } else if (i <= flameTip && flameTip > 0 && scorchEnd < 68) {
      ruleOut += i <= scorchEnd ? `${theme.yellow}═` : `${theme.orange}~`;
    } else {
      ruleOut += `${theme.gray}·`;
    }
  }
  lines.push(`${ruleOut}${theme.reset}`);

  const stageText =
    DRAGON_STAGES[
      Math.min(DRAGON_STAGES.length - 1, Math.floor(progress * DRAGON_STAGES.length))
    ]!;
  const spin = SCAN_SPINNER[frameIdx % SCAN_SPINNER.length]!;
  const badgeColor = progress < 0.78 ? theme.orange : theme.aqua;
  lines.push(`  ${badgeColor}${spin}${theme.reset} ${theme.gray}${stageText}${theme.reset}`);
  return lines;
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
  if (!enabled || !theme.enabled || cols < 74) {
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
    const totalFrames = 30;
    for (let f = 0; f < totalFrames; f++) {
      writeFrame(renderDragonBurnFrame(f, totalFrames, totalCols, theme), f === 0);
      await sleep(f < 2 ? 120 : 80);
    }

    // Brief neon lock flash on the X before settling
    const flashLines = [
      ...LOGO_ROWS.map(
        (r) =>
          `${theme[r.color]}${theme.bold}${r.left}${theme.reset}${theme.whiteBold}${r.x}${theme.reset}`,
      ),
      finalLines[6]!,
      `  ${theme.aqua}◈${theme.reset} ${theme.whiteBold}ready${theme.reset}`,
    ];
    writeFrame(flashLines, false);
    await sleep(140);
    writeFrame(finalLines, false);
    await sleep(60);
    // Keep cursor clean; ensure callers printing after banner don't collide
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
