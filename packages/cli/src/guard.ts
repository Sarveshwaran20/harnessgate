import * as fs from "node:fs";
import * as path from "node:path";
import { isWithinRoot } from "@harnessgate/core";

const GUARD_START = "# >>> harnessgate-guard >>>";
const GUARD_END = "# <<< harnessgate-guard <<<";

export interface GuardStatusResult {
  gitDirFound: boolean;
  hookPath: string;
  installed: boolean;
}

function resolveGitHookPath(targetPath: string): { rootReal: string; gitDir: string; hookPath: string } {
  const rootReal = fs.realpathSync(targetPath);
  const gitDir = path.join(rootReal, ".git");
  if (!fs.existsSync(gitDir) || !fs.statSync(gitDir).isDirectory()) {
    return { rootReal, gitDir: "", hookPath: "" };
  }
  const gitReal = fs.realpathSync(gitDir);
  if (!isWithinRoot(rootReal, gitReal)) {
    throw new Error("Refusing to follow .git symlink outside repository root.");
  }
  const hooksDir = path.join(gitReal, "hooks");
  return { rootReal, gitDir: gitReal, hookPath: path.join(hooksDir, "pre-commit") };
}

export function getGuardStatus(targetPath: string): GuardStatusResult {
  const { gitDir, hookPath } = resolveGitHookPath(targetPath);
  if (!gitDir) {
    return { gitDirFound: false, hookPath: "", installed: false };
  }
  if (!fs.existsSync(hookPath)) {
    return { gitDirFound: true, hookPath, installed: false };
  }
  const content = fs.readFileSync(hookPath, "utf8");
  return {
    gitDirFound: true,
    hookPath,
    installed: content.includes(GUARD_START) && content.includes(GUARD_END),
  };
}

export function installPreCommitGuard(
  targetPath: string,
  cliEntryPath: string,
): { hookPath: string; alreadyInstalled: boolean } {
  const { gitDir, hookPath } = resolveGitHookPath(targetPath);
  if (!gitDir) {
    throw new Error(`No .git directory found at "${targetPath}". Run git init or target a git repo.`);
  }

  fs.mkdirSync(path.dirname(hookPath), { recursive: true });
  const existing = fs.existsSync(hookPath) ? fs.readFileSync(hookPath, "utf8") : "";
  if (existing.includes(GUARD_START) && existing.includes(GUARD_END)) {
    return { hookPath, alreadyInstalled: true };
  }

  const escapedCli = cliEntryPath.replace(/"/g, '\\"');
  const block = [
    GUARD_START,
    "if command -v harnessgate >/dev/null 2>&1; then",
    "  harnessgate scan . --deep --fail-on high --no-banner || exit 1",
    `elif [ -f "${escapedCli}" ]; then`,
    `  node "${escapedCli}" scan . --deep --fail-on high --no-banner || exit 1`,
    "fi",
    GUARD_END,
  ].join("\n");

  const nextContent = existing.trim().length > 0
    ? `${existing.replace(/\s*$/, "")}\n\n${block}\n`
    : `#!/usr/bin/env sh\nset -e\n\n${block}\n`;

  fs.writeFileSync(hookPath, nextContent, { encoding: "utf8", mode: 0o755 });
  try {
    fs.chmodSync(hookPath, 0o755);
  } catch {
    // Windows NTFS ignores POSIX mode bits cleanly
  }
  return { hookPath, alreadyInstalled: false };
}

export function removePreCommitGuard(targetPath: string): { hookPath: string; removed: boolean } {
  const status = getGuardStatus(targetPath);
  if (!status.gitDirFound || !status.installed) {
    return { hookPath: status.hookPath, removed: false };
  }

  const content = fs.readFileSync(status.hookPath, "utf8");
  const startIdx = content.indexOf(GUARD_START);
  const endIdx = content.indexOf(GUARD_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return { hookPath: status.hookPath, removed: false };
  }

  const before = content.slice(0, startIdx).trimEnd();
  const after = content.slice(endIdx + GUARD_END.length).trimStart();
  const remaining = [before, after].filter(Boolean).join("\n\n");

  if (!remaining || remaining === "#!/usr/bin/env sh" || remaining === "#!/usr/bin/env sh\nset -e") {
    fs.rmSync(status.hookPath);
  } else {
    fs.writeFileSync(status.hookPath, `${remaining}\n`, { encoding: "utf8", mode: 0o755 });
  }
  return { hookPath: status.hookPath, removed: true };
}
