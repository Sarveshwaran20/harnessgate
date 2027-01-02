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

const SCRAMBLE_GLYPHS = ["░", "▒", "▓", "╳", "◈", "·"] as const;

function renderSweepRow(
  rowIdx: number,
  row: (typeof LOGO_ROWS)[number],
  beamX: number,
  tick: number,
  theme: AnsiTheme,
): string {
  const full = `${row.left}${row.x}`;
  const splitIdx = row.left.length;
  let out = "";
  let currentColor = "";

  const pushStyled = (color: string, ch: string) => {
    if (color !== currentColor) {
      if (currentColor) out += theme.reset;
      if (color) out += color;
      currentColor = color;
    }
    out += ch;
  };

  for (let col = 0; col < full.length; col++) {
    const ch = full[col]!;
    if (col < 2 || ch === " ") {
      pushStyled("", ch);
      continue;
    }
    if (col < beamX - 2) {
      const targetColor = col < splitIdx ? `${theme[row.color]}${theme.bold}` : `${theme[row.xColor]}${theme.bold}`;
      pushStyled(targetColor, ch);
    } else if (col <= beamX) {
      const beamGlyph = col === beamX ? "▓" : ch;
      pushStyled(theme.whiteBold, beamGlyph);
    } else if (col <= beamX + 10) {
      const glyph = SCRAMBLE_GLYPHS[(col + rowIdx * 3 + tick * 5) % SCRAMBLE_GLYPHS.length]!;
      pushStyled(theme.gray, glyph);
    } else {
      pushStyled("", " ");
    }
  }
  if (currentColor) out += theme.reset;
  return out;
}

const IGNITION_GLYPHS = "░▒·∶⊹◇◈╳╱╲";
const IGNITION_STAGES = [
  "acquiring workspace optical lock",
  "calibrating deterministic pulse",
  "seeding neural tensor lattice",
] as const;

function renderIgnitionFrame(
  frameIdx: number,
  totalFrames: number,
  totalCols: number,
  theme: AnsiTheme,
): string[] {
  const cx = Math.floor(totalCols / 2);
  const cy = 2.5;
  const progress = totalFrames <= 1 ? 1 : frameIdx / (totalFrames - 1);
  const waveRadius = progress * 10.5;
  const splitSpan = Math.round(Math.max(0, (progress - 0.55) / 0.45) * (cx - 4));
  const lines: string[] = [];

  for (let rIdx = 0; rIdx < LOGO_ROWS.length; rIdx++) {
    const logoRow = LOGO_ROWS[rIdx]!;
    const maskText = `${logoRow.left}${logoRow.x}`;
    let out = "  ";

    for (let c = 2; c < totalCols; c++) {
      const dx = (c - cx) / 5.4;
      const dy = rIdx - cy;
      const dist = Math.abs(dx) + Math.abs(dy);
      const maskChar = maskText.charAt(c);

      if (frameIdx <= 2) {
        // Phase A: Optical crosshair lock converging toward center
        const bracketDist = Math.max(4, Math.round((1 - frameIdx / 2) * 18) + 6);
        const onCenterCross = (rIdx === 2 || rIdx === 3) && Math.abs(c - cx) <= 1;
        if (onCenterCross && c === cx) {
          out += `${theme.whiteBold}${frameIdx === 2 ? "◆" : "◈"}${theme.reset}`;
        } else if ((rIdx === 1 || rIdx === 4) && c === cx) {
          out += `${theme.aqua}│${theme.reset}`;
        } else if ((rIdx === 2 || rIdx === 3) && Math.abs(c - cx) === bracketDist) {
          out += `${theme.cyan}${c < cx ? "[" : "]"}${theme.reset}`;
        } else if ((rIdx === 2 || rIdx === 3) && Math.abs(c - cx) < bracketDist && Math.abs(c - cx) > 2 && c % 4 === 0) {
          out += `${theme.gray}·${theme.reset}`;
        } else {
          out += " ";
        }
      } else if (Math.abs(dist - waveRadius) < 0.72) {
        // Phase B: Expanding diamond shockwave front
        const ringGlyph =
          frameIdx % 2 === 0
            ? dist < 2.2 ? "◆" : "◈"
            : "◇";
        const color = dist < 3.5 ? theme.whiteBold : theme.aqua;
        out += `${color}${ringGlyph}${theme.reset}`;
      } else if (splitSpan > 0 && (rIdx === 2 || rIdx === 3) && Math.abs(c - cx) === splitSpan) {
        // Phase C: Horizontal aperture emitters sweeping outward
        out += `${theme.whiteBold}${c < cx ? "◀" : "▶"}${theme.reset}`;
      } else if (dist < waveRadius && maskChar !== " " && (c + rIdx + frameIdx) % 3 !== 0) {
        // Subtle cipher lattice seeded over target wordmark silhouettes
        const gIdx = (c * 7 + rIdx * 13 + frameIdx * 5) % IGNITION_GLYPHS.length;
        const color = progress > 0.72 ? theme.cyan : theme.gray;
        out += `${color}${IGNITION_GLYPHS.charAt(gIdx)}${theme.reset}`;
      } else if (dist < waveRadius && (c + rIdx * 3 + frameIdx) % 19 === 0) {
        out += `${theme.gray}·${theme.reset}`;
      } else {
        out += " ";
      }
    }
    lines.push(out);
  }

  // Symmetrical converging -> expanding divider line (stays width <= 70)
  const halfRule = Math.min(33, Math.max(3, Math.round(progress * 33)));
  const padLeft = " ".repeat(Math.max(2, 36 - halfRule));
  const leftBar = "─".repeat(Math.max(0, halfRule - 1));
  const rightBar = "─".repeat(Math.max(0, halfRule - 1));
  const centerNode = frameIdx >= 3 ? `${theme.aqua}◈${theme.reset}` : `${theme.cyan}◇${theme.reset}`;
  lines.push(`${padLeft}${theme.gray}${leftBar}${centerNode}${theme.gray}${rightBar}${theme.reset}`);

  const stageText =
    IGNITION_STAGES[
      Math.min(IGNITION_STAGES.length - 1, Math.floor((frameIdx / totalFrames) * IGNITION_STAGES.length))
    ]!;
  const spin = SCAN_SPINNER[frameIdx % SCAN_SPINNER.length]!;
  lines.push(`  ${theme.aqua}${spin}${theme.reset} ${theme.gray}${stageText}${theme.reset}`);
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
  const bootStages = [
    "initializing static rule engine",
    "mounting local ONNX sessions",
    "priming RoPE seq2seq decoder",
    "verifying workspace sandbox",
  ] as const;

  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const writeFrame = (lines: readonly string[], isFirst: boolean) => {
    const prefix = isFirst ? "" : `\x1b[${lines.length}A\r`;
    const body = lines.map((l) => `\x1b[2K${l}`).join("\n");
    process.stdout.write(`${prefix}${body}\n`);
  };

  process.stdout.write("\x1b[?25l");
  try {
    // Stage 0: Pre-logo cyber optical lock-on & diamond shockwave pulse
    const ignitionFrames = 12;
    for (let f = 0; f < ignitionFrames; f++) {
      writeFrame(renderIgnitionFrame(f, ignitionFrames, totalCols, theme), f === 0);
      // Slight beat on crosshair lock (f === 2) so the lock-on reads cleanly
      await sleep(f === 2 ? 135 : 75);
    }
    await sleep(110);

    // Stage 1: Laser-decode sweep morphing seeded field into final SENTINELX wordmark
    const steps = 18;
    for (let step = 0; step <= steps; step++) {
      const beamX = Math.round((step / steps) * (totalCols + 2));
      const ruleLen = Math.min(68, Math.max(4, Math.round((step / steps) * 68)));
      const stageText = bootStages[Math.min(bootStages.length - 1, Math.floor((step / (steps + 1)) * bootStages.length))]!;
      const spin = SCAN_SPINNER[step % SCAN_SPINNER.length]!;

      const frameLines = [
        ...LOGO_ROWS.map((r, rIdx) => renderSweepRow(rIdx, r, beamX, step, theme)),
        `${theme.gray}  ${"─".repeat(ruleLen)}${step < steps ? `${theme.cyan}▸` : ""}${theme.reset}`,
        `  ${theme.cyan}${spin}${theme.reset} ${theme.gray}${stageText}${theme.reset}`,
      ];
      writeFrame(frameLines, false);
      await sleep(55);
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
