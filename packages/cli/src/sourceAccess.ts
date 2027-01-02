import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface LocalFolderCandidate {
  label: string;
  fullPath: string;
  displayPath: string;
  hint: string;
}

export interface GithubRepoCandidate {
  nameWithOwner: string;
  isPrivate: boolean;
  description: string;
}

export interface GithubRepoListResult {
  ghAvailable: boolean;
  authenticated: boolean;
  repos: GithubRepoCandidate[];
  error?: string;
}

export interface GithubRepoSpec {
  owner: string;
  repo: string;
  fullName: string;
  httpsUrl: string;
}

export interface GithubCloneResult {
  repoSpec: string;
  localPath: string;
  method: "gh" | "git";
  cleanup: () => void;
}

export type OsFolderPickerKind = "zenity" | "kdialog" | "osascript" | "powershell";

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SKIP_DIR_NAMES = new Set([".git", "node_modules", "dist", "coverage", ".sentinelx"]);

export function isDirectGithubTarget(target: string): boolean {
  const trimmed = target.trim();
  return /^https:\/\/github\.com\//i.test(trimmed) || /^github:/i.test(trimmed);
}

export function parseGithubRepoSpec(raw: string): GithubRepoSpec | null {
  let text = raw.trim();
  if (!text) return null;

  if (/^github:/i.test(text)) {
    text = text.slice("github:".length).trim();
  } else if (/^https?:\/\//i.test(text)) {
    if (!/^https:\/\/github\.com\//i.test(text)) {
      return null;
    }
    text = text.replace(/^https:\/\/github\.com\//i, "");
  }

  text = text.replace(/\/+$/, "");
  const parts = text.split("/");
  if (parts.length !== 2) return null;

  const owner = parts[0]!.trim();
  const repoRaw = parts[1]!.trim();
  const repo = repoRaw.endsWith(".git") ? repoRaw.slice(0, -4) : repoRaw;

  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) return null;
  if (repo === "." || repo === ".." || repo.startsWith("-")) return null;

  return {
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    httpsUrl: `https://github.com/${owner}/${repo}.git`,
  };
}

function formatFriendlyPath(targetPath: string, cwd: string): string {
  const resolved = path.resolve(targetPath);
  const resolvedCwd = path.resolve(cwd);
  if (resolved === resolvedCwd) return ".";

  const rel = path.relative(resolvedCwd, resolved);
  if (rel && !rel.startsWith(".." + path.sep + "..") && rel.length <= 34) {
    return rel;
  }

  const home = os.homedir();
  if (home && resolved.startsWith(home + path.sep)) {
    return `~/${resolved.slice(home.length + 1)}`;
  }
  return resolved;
}

export function discoverLocalFolders(cwd = process.cwd(), limit = 9): LocalFolderCandidate[] {
  const resolvedCwd = path.resolve(cwd);
  const results: LocalFolderCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (candidatePath: string, hint: string, forcedLabel?: string) => {
    if (results.length >= limit) return;
    try {
      const resolved = path.resolve(candidatePath);
      const real = fs.realpathSync(resolved);
      if (seen.has(real)) return;
      const st = fs.statSync(real);
      if (!st.isDirectory()) return;
      seen.add(real);
      results.push({
        label: forcedLabel ?? (path.basename(resolved) || resolved),
        fullPath: resolved,
        displayPath: formatFriendlyPath(resolved, resolvedCwd),
        hint,
      });
    } catch {
      // Ignore unreadable directories cleanly
    }
  };

  pushCandidate(resolvedCwd, "current workspace");

  const parentDir = path.dirname(resolvedCwd);
  try {
    const entries = fs
      .readdirSync(parentDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIP_DIR_NAMES.has(e.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    let siblingsAdded = 0;
    for (const entry of entries) {
      if (siblingsAdded >= 4 || results.length >= limit) break;
      const full = path.join(parentDir, entry.name);
      if (path.resolve(full) === resolvedCwd) continue;
      pushCandidate(full, "nearby folder");
      siblingsAdded++;
    }
  } catch {
    // Ignore inaccessible parent directory
  }

  const home = os.homedir();
  if (home) {
    const commonRoots = [
      { dir: path.join(home, "Documents", "Sandbox"), hint: "sandbox folder" },
      { dir: path.join(home, "Projects"), hint: "projects folder" },
      { dir: path.join(home, "Documents"), hint: "documents" },
      { dir: path.join(home, "Desktop"), hint: "desktop" },
    ];
    for (const item of commonRoots) {
      pushCandidate(item.dir, item.hint);
    }
  }

  return results;
}

function commandExists(cmd: string): boolean {
  try {
    const checker = process.platform === "win32" ? "where" : "which";
    execFileSync(checker, [cmd], {
      stdio: ["ignore", "ignore", "ignore"],
      timeout: 2000,
    });
    return true;
  } catch {
    return false;
  }
}

export function detectOsFolderPicker(): OsFolderPickerKind | null {
  if (process.env["SENTINELX_DISABLE_GUI_PICKER"] === "1") {
    return null;
  }
  if (process.platform === "linux") {
    if (!process.env["DISPLAY"] && !process.env["WAYLAND_DISPLAY"]) {
      return null;
    }
    if (commandExists("zenity")) return "zenity";
    if (commandExists("kdialog")) return "kdialog";
    return null;
  }
  if (process.platform === "darwin") {
    return "osascript";
  }
  if (process.platform === "win32") {
    return "powershell";
  }
  return null;
}

export function openOsFolderPicker(initialDir = process.cwd()): string | null {
  const picker = detectOsFolderPicker();
  if (!picker) return null;

  const startDir = path.resolve(initialDir);
  try {
    let raw = "";
    if (picker === "zenity") {
      raw = execFileSync(
        "zenity",
        [
          "--file-selection",
          "--directory",
          "--title=SentinelX: Select Folder to Scan",
          `--filename=${startDir}${path.sep}`,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 120_000 },
      );
    } else if (picker === "kdialog") {
      raw = execFileSync(
        "kdialog",
        ["--getexistingdirectory", startDir, "--title", "SentinelX: Select Folder to Scan"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 120_000 },
      );
    } else if (picker === "osascript") {
      raw = execFileSync(
        "osascript",
        ["-e", 'POSIX path of (choose folder with prompt "SentinelX: Select Folder to Scan")'],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 120_000 },
      );
    } else {
      const psScript =
        "Add-Type -AssemblyName System.Windows.Forms; " +
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog; " +
        "$d.Description = 'SentinelX: Select Folder to Scan'; " +
        "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }";
      raw = execFileSync("powershell", ["-NoProfile", "-STA", "-Command", psScript], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 120_000,
      });
    }

    const selected = raw.trim();
    if (!selected) return null;
    const resolved = path.resolve(selected);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      return null;
    }
    return resolved;
  } catch {
    return null;
  }
}

export function listGithubRepos(limit = 12): GithubRepoListResult {
  if (!commandExists("gh")) {
    return {
      ghAvailable: false,
      authenticated: false,
      repos: [],
      error: "GitHub CLI (gh) not found in PATH.",
    };
  }

  try {
    const raw = execFileSync(
      "gh",
      [
        "repo",
        "list",
        "--limit",
        String(limit),
        "--json",
        "nameWithOwner,isPrivate,description",
      ],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 8_000,
      },
    );
    const parsed = JSON.parse(raw) as Array<{
      nameWithOwner?: string;
      isPrivate?: boolean;
      description?: string | null;
    }>;
    const repos: GithubRepoCandidate[] = parsed
      .filter((r) => typeof r.nameWithOwner === "string" && r.nameWithOwner.includes("/"))
      .map((r) => ({
        nameWithOwner: r.nameWithOwner!,
        isPrivate: Boolean(r.isPrivate),
        description: (r.description ?? "").trim(),
      }));
    return {
      ghAvailable: true,
      authenticated: true,
      repos,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ghAvailable: true,
      authenticated: false,
      repos: [],
      error: msg.split("\n")[0]?.trim() || "Not authenticated with gh CLI.",
    };
  }
}

export function cloneGithubRepo(
  repoSpecInput: string,
  options?: {
    sourceUrlOverride?: string;
    preferGh?: boolean;
  },
): GithubCloneResult {
  const parsed = parseGithubRepoSpec(repoSpecInput);
  if (!parsed) {
    throw new Error(
      `Invalid GitHub repository "${repoSpecInput}". Use owner/repo or https://github.com/owner/repo.`,
    );
  }

  const localPath = fs.mkdtempSync(path.join(os.tmpdir(), "sentinelx-gh-"));
  const cleanup = () => {
    fs.rmSync(localPath, { recursive: true, force: true });
  };

  const gitEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
  };

  try {
    if (!options?.sourceUrlOverride && options?.preferGh !== false && commandExists("gh")) {
      try {
        execFileSync(
          "gh",
          [
            "repo",
            "clone",
            parsed.fullName,
            localPath,
            "--",
            "--depth=1",
            "--single-branch",
            "--config",
            "core.hooksPath=/dev/null",
          ],
          {
            stdio: ["ignore", "pipe", "pipe"],
            timeout: 45_000,
            env: gitEnv,
          },
        );
        return {
          repoSpec: parsed.fullName,
          localPath,
          method: "gh",
          cleanup,
        };
      } catch {
        // Empty localPath if partial before fallback to plain git clone
        fs.rmSync(localPath, { recursive: true, force: true });
        fs.mkdirSync(localPath, { recursive: true });
      }
    }

    const cloneSource = options?.sourceUrlOverride ?? parsed.httpsUrl;
    execFileSync(
      "git",
      [
        "clone",
        "--depth",
        "1",
        "--single-branch",
        "--config",
        "core.hooksPath=/dev/null",
        "--",
        cloneSource,
        localPath,
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 45_000,
        env: gitEnv,
      },
    );

    return {
      repoSpec: parsed.fullName,
      localPath,
      method: "git",
      cleanup,
    };
  } catch (err) {
    cleanup();
    const detail = err instanceof Error ? err.message : String(err);
    const firstLine = detail.split("\n").find((l) => l.trim().length > 0) ?? detail;
    throw new Error(`Failed to clone github:${parsed.fullName} (${firstLine.trim()})`);
  }
}
