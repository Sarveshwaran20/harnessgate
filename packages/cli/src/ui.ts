import type { Severity } from "@harnessgate/core";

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

export function createTheme(noColor: boolean): AnsiTheme {
  const envNoColor =
    process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== "";
  const forceColor =
    process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0";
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

export function renderLogoBanner(version: string, theme: AnsiTheme): string {
  const innerWidth = 74;
  const boxLine = (content: string) => `  │ ${content.padEnd(innerWidth)} │`;
  const banner = [
    { text: `  ╭──[ HARNESSGATE // ZERO-TRUST AGENT SECURITY GATE ]${"─".repeat(innerWidth - 49)}╮`, kind: "frame" },
    { text: boxLine(" ██╗  ██╗ █████╗ ██████╗ ███╗   ██╗███████╗███████╗███████╗    /\\    "), kind: "g1" },
    { text: boxLine(" ██║  ██║██╔══██╗██╔══██╗████╗  ██║██╔════╝██╔════╝██╔════╝   /◈ \\   "), kind: "g1" },
    { text: boxLine(" ███████║███████║██████╔╝██╔██╗ ██║█████╗  ███████╗███████╗  │ HG │  "), kind: "g2" },
    { text: boxLine(" ██╔══██║██╔══██║██╔══██╗██║╚██╗██║██╔══╝  ╚════██║╚════██║   \\  /   "), kind: "g3" },
    { text: boxLine(" ██║  ██║██║  ██║██║  ██║██║ ╚████║███████╗███████║███████║    \\/    "), kind: "g3" },
    { text: boxLine(" ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝╚══════╝╚══════╝╚══════╝          "), kind: "g4" },
    { text: boxLine("  ██████╗  █████╗ ████████╗███████╗  :: 19 RULES + 4x ONNX NEURAL"), kind: "g4" },
    { text: boxLine(" ██╔════╝ ██╔══██╗╚══██╔══╝██╔════╝  :: Offline Agent & Vibe-Code Security"), kind: "g5" },
    { text: boxLine(` ██║  ███╗███████║   ██║   █████╗    :: CLI v${version} // PRE-COMMIT GUARD`), kind: "g5" },
    { text: boxLine(" ██║   ██║██╔══██║   ██║   ██╔══╝    :: ZERO TELEMETRY // 100% LOCAL"), kind: "g6" },
    { text: boxLine(" ╚██████╔╝██║  ██║   ██║   ███████╗  :: SCAN -> FIX -> PREVENT"), kind: "g6" },
    { text: `  ╰──${"─".repeat(innerWidth)}╯`, kind: "frame" },
  ] as const;

  if (!theme.enabled) {
    return banner.map((row) => row.text).join("\n");
  }

  const colorMap: Record<string, string> = {
    frame: `${theme.cyan}${theme.bold}`,
    g1: `${theme.cyan}${theme.bold}`,
    g2: `${theme.aqua}${theme.bold}`,
    g3: `${theme.blue}${theme.bold}`,
    g4: `${theme.purple}${theme.bold}`,
    g5: `${theme.magenta}${theme.bold}`,
    g6: `${theme.whiteBold}`,
  };

  return banner
    .map((row) => `${colorMap[row.kind]}${row.text}${theme.reset}`)
    .join("\n");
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

export function renderBar(value: number, max: number, width: number, color: string, theme: AnsiTheme): string {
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

export function renderBoxSection(title: string, rows: readonly string[], theme: AnsiTheme): string {
  const width = 76;
  const pad = Math.max(2, width - title.length - 5);
  if (!theme.enabled) {
    return [
      `+-- ${title} ${"-".repeat(pad)}+`,
      ...rows.map((r) => `| ${r}`),
      `+${"-".repeat(width - 2)}+`,
    ].join("\n");
  }

  return [
    `${theme.gray}╭── ${theme.cyan}${theme.bold}${title}${theme.reset} ${theme.gray}${"─".repeat(pad)}╮${theme.reset}`,
    ...rows.map((row) => `${theme.gray}│${theme.reset} ${row}`),
    `${theme.gray}╰${"─".repeat(width - 2)}╯${theme.reset}`,
  ].join("\n");
}

export async function runWithAsciiAnimation<T>(
  enabled: boolean,
  theme: AnsiTheme,
  work: (setPhase: (label: string) => void) => Promise<T>,
): Promise<T> {
  if (!enabled) {
    return work(() => {});
  }

  const spinnerFrames = ["[|]", "[/]", "[-]", "[\\]"];
  const pulseFrames = ["[>---]", "[=>--]", "[==>-]", "[===>]", "[==<-]", "[=<--]"];
  let tick = 0;
  let phase = "Scanning workspace files & safety boundaries...";
  const start = performance.now();

  const renderFrame = () => {
    const spin = spinnerFrames[tick % spinnerFrames.length]!;
    const pulse = pulseFrames[tick % pulseFrames.length]!;
    tick++;
    const line = theme.enabled
      ? `\r\x1b[2K${theme.cyan}${theme.bold}${spin}${theme.reset} ${theme.aqua}${pulse}${theme.reset} ${theme.whiteBold}${phase}${theme.reset}`
      : `\r${spin} ${pulse} ${phase}`;
    process.stderr.write(line);
  };

  renderFrame();
  const timer = setInterval(renderFrame, 65);

  try {
    const result = await work((next) => {
      phase = next;
    });
    const elapsed = performance.now() - start;
    if (elapsed < 260) {
      await new Promise((resolve) => setTimeout(resolve, 260 - elapsed));
    }
    return result;
  } finally {
    clearInterval(timer);
    process.stderr.write("\r\x1b[2K");
  }
}
