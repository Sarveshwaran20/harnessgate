import {
  sanitizeText,
  type Finding,
  type HarnessFileNode,
  type HarnessId,
  type ScanResult,
} from "@harnessgate/core";

export type AuthorityTreeNode =
  | {
      kind: "summary";
      label: string;
      description: string;
      tooltip: string;
    }
  | {
      kind: "harness";
      harnessId: HarnessId;
      label: string;
      description: string;
      children: AuthorityTreeNode[];
    }
  | {
      kind: "file";
      harnessId: HarnessId;
      node: HarnessFileNode;
      label: string;
      description: string;
      tooltip: string;
      children: AuthorityTreeNode[];
    }
  | {
      kind: "finding";
      finding: Finding;
      label: string;
      description: string;
      tooltip: string;
    }
  | {
      kind: "skipped-group";
      label: string;
      description: string;
      children: AuthorityTreeNode[];
    }
  | {
      kind: "skipped-file";
      relativePath: string;
      reason: string;
      label: string;
      description: string;
    };

const HARNESS_DISPLAY: Record<HarnessId, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  copilot: "Copilot",
  opencode: "OpenCode",
  "gemini-cli": "Gemini CLI",
  generic: "Generic",
};

const HARNESS_ORDER: readonly HarnessId[] = [
  "claude-code",
  "codex",
  "cursor",
  "copilot",
  "opencode",
  "gemini-cli",
  "generic",
];

function formatFindingNode(f: Finding): AuthorityTreeNode {
  const supPrefix = f.suppressed ? "[SUPPRESSED] " : "";
  const sev = f.severity.toUpperCase();
  const label = `${supPrefix}${f.ruleId} (${sev}) L${f.location.line}`;
  const description = f.suppressed && f.suppression
    ? `suppressed at L${f.suppression.location.line}`
    : sanitizeText(f.title);
  const tooltip = sanitizeText(
    `${f.ruleId} [${sev}] ${f.location.file}:${f.location.line}:${f.location.column}\n${f.message}${f.suppressed && f.suppression ? `\nSuppressed at ${f.suppression.location.file}:${f.suppression.location.line}` : ""}`,
  );
  return {
    kind: "finding",
    finding: f,
    label,
    description,
    tooltip,
  };
}

/**
 * Builds the Effective Authority tree model.
 * Shadowed files are nested beneath the winning file in each harness, and
 * suppressed findings always remain visible under their file node.
 */
export function buildAuthorityTree(
  result: ScanResult,
  isTrusted: boolean,
): AuthorityTreeNode[] {
  const roots: AuthorityTreeNode[] = [];

  const totalFindings = result.findings.length;
  const suppressedCount =
    result.suppressedCount ?? result.findings.filter((f) => f.suppressed).length;
  const activeCount = totalFindings - suppressedCount;
  const trustMode = isTrusted ? "Trusted" : "Restricted Mode (read-only scan)";

  roots.push({
    kind: "summary",
    label: `Scanned ${result.scannedFileCount} file(s) — ${activeCount} active, ${suppressedCount} suppressed`,
    description: trustMode,
    tooltip: `HarnessGate scanned ${result.scannedFileCount} file(s) in ${trustMode}. Suppressed findings remain visible in untrusted repositories.`,
  });

  const findingsByFile = new Map<string, Finding[]>();
  for (const f of result.findings) {
    const list = findingsByFile.get(f.location.file) ?? [];
    list.push(f);
    findingsByFile.set(f.location.file, list);
  }

  for (const harnessId of HARNESS_ORDER) {
    const nodes = result.graph.harnesses[harnessId];
    if (!nodes || nodes.length === 0) {
      continue;
    }

    const fileChildrenByPath = new Map<string, AuthorityTreeNode[]>();
    const fileNodesByPath = new Map<string, Extract<AuthorityTreeNode, { kind: "file" }>>();

    const makeFileNode = (n: HarnessFileNode): Extract<AuthorityTreeNode, { kind: "file" }> => {
      const fileFindings = (findingsByFile.get(n.relativePath) ?? []).map(formatFindingNode);
      const children: AuthorityTreeNode[] = [...fileFindings];
      fileChildrenByPath.set(n.relativePath, children);

      const statusBadge = n.status === "active" ? n.kind : `${n.kind} · ${n.status}`;
      const desc = n.shadowedBy ? `shadowed by ${n.shadowedBy}` : statusBadge;
      return {
        kind: "file",
        harnessId,
        node: n,
        label: n.relativePath,
        description: desc,
        tooltip: `${n.relativePath} (${n.kind}, ${n.status}, ${n.sizeBytes} bytes, ${n.lineCount} lines)`,
        children,
      };
    };

    // First create non-shadowed nodes, then attach shadowed nodes under their winner
    const topFileNodes: AuthorityTreeNode[] = [];
    const shadowedNodes: HarnessFileNode[] = [];

    for (const n of nodes) {
      if (n.status === "shadowed" && n.shadowedBy) {
        shadowedNodes.push(n);
      } else {
        const treeNode = makeFileNode(n);
        fileNodesByPath.set(n.relativePath, treeNode);
        topFileNodes.push(treeNode);
      }
    }

    for (const s of shadowedNodes) {
      const sNode = makeFileNode(s);
      const winner = s.shadowedBy ? fileNodesByPath.get(s.shadowedBy) : undefined;
      if (winner) {
        winner.children.unshift(sNode);
      } else {
        topFileNodes.push(sNode);
      }
    }

    const shadowedCount = shadowedNodes.length;
    roots.push({
      kind: "harness",
      harnessId,
      label: HARNESS_DISPLAY[harnessId],
      description:
        shadowedCount > 0
          ? `${nodes.length} file(s), ${shadowedCount} shadowed`
          : `${nodes.length} file(s)`,
      children: topFileNodes,
    });
  }

  if (result.skippedFiles.length > 0) {
    roots.push({
      kind: "skipped-group",
      label: `Skipped Files (${result.skippedFiles.length})`,
      description: "size cap, binary, symlink escape, or parse error",
      children: result.skippedFiles.map((s) => ({
        kind: "skipped-file" as const,
        relativePath: sanitizeText(s.relativePath),
        reason: sanitizeText(s.reason),
        label: sanitizeText(s.relativePath),
        description: sanitizeText(s.reason),
      })),
    });
  }

  return roots;
}
