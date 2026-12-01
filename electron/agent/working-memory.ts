import type { WorkingMemoryLedger } from '../../src/shared/types';
import { stripCopiedHashlinePrefixes } from '../intel/hashline';

const MAX_FINDINGS = 10;
const MAX_FINDING_CHARS = 180;
const MAX_TOTAL_FINDINGS_CHARS = 1500;

const SYMBOL_DECL_RX =
  /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class|interface|type|enum|const|let|def|fn|struct|impl|pub\s+(?:fn|struct|enum))\s+([A-Za-z_][A-Za-z0-9_]*)/;

function cleanReadLine(raw: string): string {
  return stripCopiedHashlinePrefixes(raw).trim();
}

function extractTopDeclarations(rawText: string, limit = 5): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const line of rawText.split(/\r?\n/)) {
    const cleaned = cleanReadLine(line);
    if (!cleaned || cleaned.startsWith('//') || cleaned.startsWith('#')) continue;
    const match = cleaned.match(SYMBOL_DECL_RX);
    if (match?.[1] && !seen.has(match[1])) {
      seen.add(match[1]);
      names.push(match[1]);
      if (names.length >= limit) break;
    }
  }
  return names;
}

function extractCompactBodyPreview(rawText: string): string {
  const meaningful = rawText
    .split(/\r?\n/)
    .map(cleanReadLine)
    .filter((l) => l.length > 0 && !l.startsWith('import ') && !l.startsWith('//'))
    .slice(0, 2)
    .join(' ; ')
    .replace(/\s+/g, ' ');
  return meaningful.slice(0, 95);
}

/**
 * Extracts a durable, token-cheap factual digest from a tool result so small models
 * retain key locations, symbols, and errors even after bulky raw slices fold out.
 */
export function extractFindingsFromToolResult(params: {
  toolName: string;
  args: Record<string, unknown>;
  output: string;
  isError?: boolean;
}): string | null {
  const { toolName, args, output, isError } = params;
  const trimmed = (output ?? '').trim();
  if (!trimmed) return null;

  if (isError) {
    const firstErrLine =
      trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0) ?? trimmed;
    return `${toolName} error: ${firstErrLine}`.slice(0, MAX_FINDING_CHARS);
  }

  if (toolName === 'read_range' || toolName === 'read_symbol') {
    const filePath = String(args.filePath ?? args.path ?? '').trim();
    if (!filePath) return null;
    const decls = extractTopDeclarations(trimmed, 5);
    const span =
      toolName === 'read_symbol'
        ? `${filePath}::${String(args.symbolName ?? '')}`
        : `${filePath}:L${String(args.startLine ?? 1)}-${String(args.endLine ?? '')}`;
    const summary =
      decls.length > 0
        ? `defines ${decls.join(', ')}`
        : extractCompactBodyPreview(trimmed) || 'inspected';
    return `${span} -> ${summary}`.slice(0, MAX_FINDING_CHARS);
  }

  if (toolName === 'repo_search') {
    const query = String(args.query ?? '').trim();
    if (!query || trimmed.startsWith('No matches')) {
      return `search "${query}": 0 hits`.slice(0, MAX_FINDING_CHARS);
    }
    const hits = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.includes(':') && !l.startsWith('...'))
      .slice(0, 3)
      .map((l) => {
        const parts = l.split('|');
        return (parts[0] ?? l).trim();
      });
    return hits.length > 0
      ? `search "${query}": ${hits.join(', ')}`.slice(0, MAX_FINDING_CHARS)
      : null;
  }

  if (toolName === 'list_dir' || toolName === 'find_files') {
    const entries = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 5);
    if (entries.length === 0) return null;
    const prefix = toolName === 'list_dir' ? String(args.dirPath ?? '.') : String(args.pattern ?? '*');
    return `${toolName}(${prefix}): ${entries.join(', ')}`.slice(0, MAX_FINDING_CHARS);
  }

  if (toolName === 'run_command') {
    const cmd = String(args.command ?? '').trim().slice(0, 48);
    const lastLine =
      trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-1)[0] ?? 'ok';
    return `cmd "${cmd}": ${lastLine}`.slice(0, MAX_FINDING_CHARS);
  }

  return null;
}

/**
 * Appends or refreshes a finding in the WorkingMemoryLedger while bounding total size.
 */
export function recordLedgerFinding(
  ledger: WorkingMemoryLedger,
  finding: string | null,
): void {
  if (!finding || !finding.trim()) return;
  const normalized = finding.trim().slice(0, MAX_FINDING_CHARS);
  const key = normalized.split('->')[0]?.split(':')[0]?.trim() || normalized;
  const list = [...(ledger.findings ?? [])].filter((item) => {
    if (item === normalized) return false;
    // Replace older entry for the exact same span/query prefix
    const itemPrefix = item.split('->')[0]?.trim();
    const normPrefix = normalized.split('->')[0]?.trim();
    if (itemPrefix && normPrefix && itemPrefix === normPrefix) return false;
    if (key.startsWith('search ') && item.startsWith(key)) return false;
    return true;
  });

  list.push(normalized);
  while (list.length > MAX_FINDINGS) {
    list.shift();
  }
  while (
    list.length > 1 &&
    list.reduce((acc, s) => acc + s.length + 3, 0) > MAX_TOTAL_FINDINGS_CHARS
  ) {
    list.shift();
  }
  ledger.findings = list;
}

/**
 * Generates a compact inline summary when an older read slice folds out of prompt context
 * so small models retain what the file/search contained without re-reading it.
 */
export function summarizeFoldedSlice(
  toolName: string,
  args: Record<string, unknown>,
  rawResult: string,
): string {
  const target = String(args.filePath ?? args.path ?? args.query ?? 'target');
  const digest = extractFindingsFromToolResult({
    toolName,
    args,
    output: rawResult,
  });
  const detail = digest
    ? digest.replace(/^[^-:]+(?:::[^->]+|:L[0-9-]+)?\s*(?:->|:)\s*/, '')
    : 'reflected in Working State';
  return `[Folded ${toolName}(${target}) — ${detail}; call ${toolName} again only if exact line:hash anchors are needed]`;
}
