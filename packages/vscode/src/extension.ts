import * as crypto from "node:crypto";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  DEFAULT_MAX_FILE_BYTES,
  analyzeFilesAsync,
  collectFiles,
  isTargetHarnessFile,
  sanitizeText,
  toPosixPath,
  type Finding,
  type ScanResult,
  type Severity,
} from "@harnessgate/core";
import { buildSuppressionCommentLine } from "./suppressionEdit.js";
import { buildAuthorityTree, type AuthorityTreeNode } from "./treeModel.js";
import { renderInspectionWebviewHtml } from "./webviewHtml.js";

const DIAGNOSTIC_SOURCE = "HarnessGate";

function mapSeverity(f: Finding): vscode.DiagnosticSeverity {
  if (f.suppressed) {
    return vscode.DiagnosticSeverity.Information;
  }
  switch (f.severity as Severity) {
    case "critical":
    case "high":
      return vscode.DiagnosticSeverity.Error;
    case "medium":
      return vscode.DiagnosticSeverity.Warning;
    case "low":
    case "info":
      return vscode.DiagnosticSeverity.Information;
  }
}

class EffectiveAuthorityTreeProvider
  implements vscode.TreeDataProvider<AuthorityTreeNode>
{
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
  private roots: AuthorityTreeNode[] = [];

  update(result: ScanResult, isTrusted: boolean): void {
    this.roots = buildAuthorityTree(result, isTrusted);
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: AuthorityTreeNode): vscode.TreeItem {
    switch (element.kind) {
      case "summary": {
        const item = new vscode.TreeItem(
          element.label,
          vscode.TreeItemCollapsibleState.None,
        );
        item.description = element.description;
        item.tooltip = element.tooltip;
        item.iconPath = new vscode.ThemeIcon("shield");
        return item;
      }
      case "harness": {
        const item = new vscode.TreeItem(
          element.label,
          vscode.TreeItemCollapsibleState.Expanded,
        );
        item.description = element.description;
        item.iconPath = new vscode.ThemeIcon("layers");
        return item;
      }
      case "file": {
        const hasChildren = element.children.length > 0;
        const item = new vscode.TreeItem(
          element.label,
          hasChildren
            ? vscode.TreeItemCollapsibleState.Expanded
            : vscode.TreeItemCollapsibleState.None,
        );
        item.description = element.description;
        item.tooltip = element.tooltip;
        item.iconPath = new vscode.ThemeIcon(
          element.node.status === "flagged"
            ? "warning"
            : element.node.status === "shadowed"
              ? "eye-closed"
              : element.node.status === "deprecated"
                ? "history"
                : "file-code",
        );
        return item;
      }
      case "finding": {
        const item = new vscode.TreeItem(
          element.label,
          vscode.TreeItemCollapsibleState.None,
        );
        item.description = element.description;
        item.tooltip = element.tooltip;
        item.iconPath = new vscode.ThemeIcon(
          element.finding.suppressed
            ? "pass"
            : element.finding.severity === "critical" || element.finding.severity === "high"
              ? "error"
              : element.finding.severity === "medium"
                ? "warning"
                : "info",
        );
        item.command = {
          command: "harnessgate.inspectFinding",
          title: "Inspect Finding",
          arguments: [element.finding],
        };
        return item;
      }
      case "skipped-group": {
        const item = new vscode.TreeItem(
          element.label,
          vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.description = element.description;
        item.iconPath = new vscode.ThemeIcon("debug-step-over");
        return item;
      }
      case "skipped-file": {
        const item = new vscode.TreeItem(
          element.label,
          vscode.TreeItemCollapsibleState.None,
        );
        item.description = element.description;
        item.iconPath = new vscode.ThemeIcon("circle-slash");
        return item;
      }
    }
  }

  getChildren(element?: AuthorityTreeNode): AuthorityTreeNode[] {
    if (!element) {
      return this.roots;
    }
    if ("children" in element) {
      return element.children;
    }
    return [];
  }
}

class SuppressionCodeActionProvider implements vscode.CodeActionProvider {
  static readonly providedCodeActionKinds = [vscode.CodeActionKind.QuickFix];

  provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range | vscode.Selection,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];
    const rel = toPosixPath(vscode.workspace.asRelativePath(document.uri, false));

    for (const diag of context.diagnostics) {
      if (diag.source !== DIAGNOSTIC_SOURCE || typeof diag.code !== "string") {
        continue;
      }
      const ruleId = diag.code;
      const lineIdx = Math.max(0, diag.range.start.line);
      const lineText = document.lineAt(lineIdx).text;
      const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
      const commentLine = buildSuppressionCommentLine(rel, lineText, ruleId, eol);

      const fix = new vscode.CodeAction(
        `Suppress ${ruleId} on this line (harnessgate-disable-next-line)`,
        vscode.CodeActionKind.QuickFix,
      );
      fix.diagnostics = [diag];
      fix.edit = new vscode.WorkspaceEdit();
      fix.edit.insert(document.uri, new vscode.Position(lineIdx, 0), commentLine);
      actions.push(fix);
    }

    return actions;
  }
}

function resolveFindingUri(
  relativePosixPath: string,
  rootPaths: Map<string, string>,
): vscode.Uri | undefined {
  const firstSlash = relativePosixPath.indexOf("/");
  if (rootPaths.size === 1) {
    const onlyRoot = Array.from(rootPaths.values())[0]!;
    return vscode.Uri.file(path.join(onlyRoot, ...relativePosixPath.split("/")));
  }
  if (firstSlash !== -1) {
    const prefix = relativePosixPath.slice(0, firstSlash);
    const rest = relativePosixPath.slice(firstSlash + 1);
    const base = rootPaths.get(prefix);
    if (base) {
      return vscode.Uri.file(path.join(base, ...rest.split("/")));
    }
  }
  return undefined;
}

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection("harnessgate");
  const treeProvider = new EffectiveAuthorityTreeProvider();
  const treeView = vscode.window.createTreeView("harnessgate.effectiveAuthority", {
    treeDataProvider: treeProvider,
  });

  let inspectionPanel: vscode.WebviewPanel | undefined;
  let scanEpoch = 0;

  const runScan = async (): Promise<void> => {
    const epoch = ++scanEpoch;
    const folders = vscode.workspace.workspaceFolders ?? [];
    diagnostics.clear();

    if (folders.length === 0) {
      treeProvider.update(
        {
          schemaVersion: "1.0.0",
          scannedFileCount: 0,
          skippedFiles: [],
          graph: {
            harnesses: {
              "claude-code": [],
              codex: [],
              cursor: [],
              copilot: [],
              opencode: [],
              "gemini-cli": [],
              generic: [],
            },
          },
          findings: [],
          suppressedCount: 0,
        },
        vscode.workspace.isTrusted,
      );
      return;
    }

    const isTrusted = vscode.workspace.isTrusted;
    const cfg = vscode.workspace.getConfiguration("harnessgate");
    const enableMl = cfg.get<boolean>("enableMl", true);

    // In Restricted Mode, ignore restricted configuration values and enforce safe defaults
    const extraIgnoreRules = isTrusted
      ? cfg.get<string[]>("extraIgnoreRules", [])
      : [];
    const maxFileBytes = isTrusted
      ? cfg.get<number>("maxFileSizeBytes", DEFAULT_MAX_FILE_BYTES)
      : DEFAULT_MAX_FILE_BYTES;

    const rootPaths = new Map<string, string>();
    const combinedFiles: Array<{ relativePath: string; text: string; sizeBytes?: number }> = [];
    const combinedSkipped: Array<{ relativePath: string; reason: string }> = [];
    const multiRoot = folders.length > 1;

    for (const folder of folders) {
      if (folder.uri.scheme !== "file") {
        continue;
      }
      const fsPath = folder.uri.fsPath;
      const prefix = folder.name;
      rootPaths.set(prefix, fsPath);

      try {
        const collected = collectFiles(fsPath, { maxFileBytes });
        for (const f of collected.files) {
          combinedFiles.push({
            ...f,
            relativePath: multiRoot ? `${prefix}/${f.relativePath}` : f.relativePath,
          });
        }
        for (const s of collected.skippedFiles) {
          combinedSkipped.push({
            relativePath: multiRoot ? `${prefix}/${s.relativePath}` : s.relativePath,
            reason: s.reason,
          });
        }
      } catch (err) {
        combinedSkipped.push({
          relativePath: prefix,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const result = await analyzeFilesAsync(combinedFiles, {
      ignoreRules: extraIgnoreRules,
      maxFileBytes,
      disableMl: !enableMl,
      skippedFiles: combinedSkipped,
    });

    if (epoch !== scanEpoch) {
      return;
    }

    treeProvider.update(result, isTrusted);

    const diagsByUri = new Map<string, { uri: vscode.Uri; items: vscode.Diagnostic[] }>();
    for (const finding of result.findings) {
      const uri = resolveFindingUri(finding.location.file, rootPaths);
      if (!uri) continue;

      const startLine = Math.max(0, finding.location.line - 1);
      const startCol = Math.max(0, finding.location.column - 1);
      const endLine = Math.max(startLine, finding.location.endLine - 1);
      const endCol = Math.max(0, finding.location.endColumn - 1);
      const range = new vscode.Range(startLine, startCol, endLine, endCol);

      const supNote =
        finding.suppressed && finding.suppression
          ? ` [SUPPRESSED at ${finding.suppression.location.file}:${finding.suppression.location.line}]`
          : "";
      const msg = sanitizeText(`[${finding.ruleId}]${supNote} ${finding.message}`);

      const diag = new vscode.Diagnostic(range, msg, mapSeverity(finding));
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = finding.ruleId;
      if (finding.suppressed) {
        diag.tags = [vscode.DiagnosticTag.Unnecessary];
      }

      const key = uri.toString();
      const bucket = diagsByUri.get(key) ?? { uri, items: [] };
      bucket.items.push(diag);
      diagsByUri.set(key, bucket);
    }

    for (const { uri, items } of diagsByUri.values()) {
      diagnostics.set(uri, items);
    }
  };

  const inspectCommand = vscode.commands.registerCommand(
    "harnessgate.inspectFinding",
    async (finding?: Finding) => {
      if (!finding) return;
      const nonce = crypto.randomBytes(16).toString("hex");
      if (!inspectionPanel) {
        inspectionPanel = vscode.window.createWebviewPanel(
          "harnessgate.inspection",
          `HarnessGate: ${finding.ruleId}`,
          vscode.ViewColumn.Beside,
          { enableScripts: false, localResourceRoots: [] },
        );
        inspectionPanel.onDidDispose(() => {
          inspectionPanel = undefined;
        });
      } else {
        inspectionPanel.title = `HarnessGate: ${finding.ruleId}`;
        inspectionPanel.reveal(vscode.ViewColumn.Beside);
      }

      inspectionPanel.webview.html = renderInspectionWebviewHtml(
        finding,
        nonce,
        vscode.workspace.isTrusted,
      );

      // Open file at finding location when available
      const folders = vscode.workspace.workspaceFolders ?? [];
      const rootMap = new Map<string, string>();
      for (const folder of folders) {
        if (folder.uri.scheme === "file") {
          rootMap.set(folder.name, folder.uri.fsPath);
        }
      }
      const targetUri = resolveFindingUri(finding.location.file, rootMap);
      if (targetUri) {
        try {
          const doc = await vscode.workspace.openTextDocument(targetUri);
          const editor = await vscode.window.showTextDocument(doc, {
            viewColumn: vscode.ViewColumn.One,
            preserveFocus: true,
          });
          const range = new vscode.Range(
            Math.max(0, finding.location.line - 1),
            Math.max(0, finding.location.column - 1),
            Math.max(0, finding.location.endLine - 1),
            Math.max(0, finding.location.endColumn - 1),
          );
          editor.selection = new vscode.Selection(range.start, range.end);
          editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
        } catch {
          // Ignore if file cannot be opened
        }
      }
    },
  );

  const scanCommand = vscode.commands.registerCommand("harnessgate.scanWorkspace", runScan);

  const codeActions = vscode.languages.registerCodeActionsProvider(
    [{ scheme: "file" }],
    new SuppressionCodeActionProvider(),
    { providedCodeActionKinds: SuppressionCodeActionProvider.providedCodeActionKinds },
  );

  const trustListener = vscode.workspace.onDidGrantWorkspaceTrust(() => {
    runScan();
  });

  const saveListener = vscode.workspace.onDidSaveTextDocument((doc) => {
    if (doc.uri.scheme !== "file") return;
    const rel = toPosixPath(vscode.workspace.asRelativePath(doc.uri, false));
    if (isTargetHarnessFile(rel)) {
      runScan();
    }
  });

  const configListener = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration("harnessgate")) {
      runScan();
    }
  });

  context.subscriptions.push(
    diagnostics,
    treeView,
    inspectCommand,
    scanCommand,
    codeActions,
    trustListener,
    saveListener,
    configListener,
  );

  // Scan immediately regardless of workspace trust state
  runScan();
}

export function deactivate(): void {
  // Subscriptions are disposed automatically by VS Code
}
