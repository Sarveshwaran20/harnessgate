import type { Severity } from "@harnessgate/core";

export interface AnsiTheme {
  enabled: boolean;
  reset: string;
  bold: string;
  dim: string;
  cyan: string;
  blue: string;
  green: string;
  yellow: string;
  red: string;
  magenta: string;
  gray: string;
  bgRed: string;
  bgYellow: string;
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
      blue: "",
      green: "",
      yellow: "",
      red: "",
      magenta: "",
      gray: "",
      bgRed: "",
      bgYellow: "",
      whiteBold: "",
    };
  }

  return {
    enabled: true,
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    dim: "\x1b[2m",
    cyan: "\x1b[36m",
    blue: "\x1b[34m",
    green: "\x1b[32m",
    yellow: "\x1b[33m",
    red: "\x1b[31m",
    magenta: "\x1b[35m",
    gray: "\x1b[90m",
    bgRed: "\x1b[41;97;1m",
    bgYellow: "\x1b[43;30;1m",
    whiteBold: "\x1b[97;1m",
  };
}

export function renderLogoBanner(version: string, theme: AnsiTheme): string {
  const art = [
    "     _  _                             ___       _",
    "    | || |__ _ _ _ _ _  ___ ______   / __| __ _| |_ ___",
    "    | __ / _` | '_| ' \\/ -_|_-<_-<  | (_ |/ _` |  _/ -_)",
    "    |_||_\\__,_|_| |_||_\\___/__/__/   \\___|\\__,_|\\__\\___|",
  ];
  const subtitle = `  [HG] HarnessGate CLI v${version}  |  Offline Static + ONNX Agent Security Scanner`;
  const rule = "  ============================================================================";

  if (!theme.enabled) {
    return [...art, "", subtitle, rule].join("\n");
  }

  return [
    ...art.map((line) => `${theme.cyan}${theme.bold}${line}${theme.reset}`),
    "",
    `${theme.whiteBold}${subtitle}${theme.reset}`,
    `${theme.gray}${rule}${theme.reset}`,
  ].join("\n");
}

export function formatSeverityBadge(severity: Severity, theme: AnsiTheme): string {
  const label = severity.toUpperCase().padEnd(8);
  if (!theme.enabled) {
    return `[${label.trim()}]`.padEnd(10);
  }
  switch (severity) {
    case "critical":
      return `${theme.bgRed} ${label.trim()} ${theme.reset}`;
    case "high":
      return `${theme.red}${theme.bold}${label}${theme.reset}`;
    case "medium":
      return `${theme.yellow}${theme.bold}${label}${theme.reset}`;
    case "low":
      return `${theme.cyan}${label}${theme.reset}`;
    case "info":
      return `${theme.gray}${label}${theme.reset}`;
  }
}

export function renderBoxSection(title: string, rows: readonly string[], theme: AnsiTheme): string {
  const width = 74;
  const bottom = `+${"-".repeat(width - 2)}+`;
  const borderColor = theme.enabled ? theme.gray : "";
  const titleColor = theme.enabled ? `${theme.cyan}${theme.bold}` : "";
  const reset = theme.reset;

  const lines = [
    `${borderColor}+-- ${reset}${titleColor}${title}${reset}${borderColor} ${"-".repeat(Math.max(2, width - title.length - 5))}+${reset}`,
  ];
  for (const row of rows) {
    lines.push(`${borderColor}|${reset} ${row}`);
  }
  lines.push(`${borderColor}${bottom}${reset}`);
  return lines.join("\n");
}
