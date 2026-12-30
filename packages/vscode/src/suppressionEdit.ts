export function buildSuppressionCommentLine(
  posixRelativePath: string,
  lineText: string,
  ruleId: string,
  eol: "\r\n" | "\n" = "\n",
): string {
  const indentMatch = /^([ \t]*)/.exec(lineText);
  const indent = indentMatch ? indentMatch[1]! : "";
  const lower = posixRelativePath.toLowerCase();

  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) {
    return `${indent}// harnessgate-disable-next-line ${ruleId}${eol}`;
  }
  if (lower.endsWith(".toml")) {
    return `${indent}# harnessgate-disable-next-line ${ruleId}${eol}`;
  }
  return `${indent}<!-- harnessgate-disable-next-line ${ruleId} -->${eol}`;
}
