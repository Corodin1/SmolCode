import {
  repairAndParseToolArgs,
  repairJsonString,
  type ParsedToolCall,
} from '../ollama/client';

export function summarizeToolArgs(name: string, args: Record<string, unknown>): string {
  if (name === 'list_dir') return String(args.dirPath ?? '.');
  if (name === 'find_files') return String(args.pattern ?? '*');
  if (name === 'web_lookup') return String(args.url ?? args.query ?? 'lookup');
  if (name === 'read_skill') return `/${String(args.name ?? '')}`;
  if (name === 'save_skill') return `/${String(args.name ?? '')} (${String(args.scope ?? 'repo')})`;
  if (name === 'generate_image') return String(args.prompt ?? 'image').slice(0, 60);
  if (name === 'repo_search') return `"${String(args.query ?? '')}"`;
  if (name === 'read_symbol')
    return `${String(args.filePath ?? '')}::${String(args.symbolName ?? '')}`;
  if (name === 'read_range')
    return `${String(args.filePath ?? '')} L${String(args.startLine ?? 1)}-${String(args.endLine ?? 60)}`;
  if (name === 'patch_file' || name === 'patch_hashline') return String(args.filePath ?? '');
  if (name === '__code_paste_write') return String(args.filePath ?? '');
  if (name === '__code_paste_symbol')
    return `${String(args.filePath ?? '')}::${String(args.symbolName ?? '')}`;
  if (name === '__code_paste_range')
    return `${String(args.filePath ?? '')} L${String(args.startLine ?? 1)}-${String(args.endLine ?? 1)}`;
  if (name === 'create_file' || name === 'delete_file') return String(args.filePath ?? '');
  if (name === 'move_file' || name === 'copy_file')
    return `${String(args.fromPath ?? '')} -> ${String(args.toPath ?? '')}`;
  if (name === 'run_command') return String(args.command ?? '');
  if (name === 'spawn_subagent')
    return `${String(args.role ?? 'scout')}: ${String(args.task ?? '').slice(0, 56)}`;
  if (name === 'execute_code') {
    const raw = String(args.summary ?? '').trim();
    if (raw) return raw;
    const lines = String(args.code ?? '').trim().split(/\r?\n/).length;
    return `TypeScript SDK script (${lines} line${lines === 1 ? '' : 's'})`;
  }
  if (name === 'propose_plan') return String(args.title ?? 'Implementation plan');
  if (name === 'update_plan_step') return `${String(args.stepId ?? '')} -> ${String(args.status ?? '')}`;
  if (name === 'request_user_input') return String(args.question ?? 'Clarifying question');
  if (name === 'finish_turn') return 'verify & summarize';
  return JSON.stringify(args).slice(0, 80);
}

export function extractFallbackToolCalls(
  content: string,
  thinking?: string,
): ParsedToolCall[] {
  const calls: ParsedToolCall[] = [];

  const pushJsonTool = (rawJson: string) => {
    try {
      const repaired = repairJsonString(rawJson);
      const parsed = JSON.parse(repaired) as {
        name?: string;
        arguments?: Record<string, unknown> | string;
      };
      if (parsed.name && typeof parsed.name === 'string') {
        const argParsed = repairAndParseToolArgs(parsed.arguments ?? {});
        calls.push({
          name: parsed.name.trim(),
          arguments: argParsed.args,
          ...(argParsed.parseError ? { parseError: argParsed.parseError } : {}),
        });
      }
    } catch {
      // Ignore malformed inline payload
    }
  };

  const scanText = (source: string) => {
    for (const m of source.matchAll(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi)) {
      pushJsonTool(m[1]);
    }
    if (calls.length > 0) return;

    const unclosedMatch = source.match(/<tool_call>\s*(\{[\s\S]+)$/i);
    if (unclosedMatch) {
      pushJsonTool(unclosedMatch[1]);
    }
    if (calls.length > 0) return;

    for (const m of source.matchAll(/<function=([a-zA-Z0-9_-]+)>([\s\S]*?)<\/function>/gi)) {
      const args: Record<string, unknown> = {};
      for (const pm of m[2].matchAll(/<parameter=([a-zA-Z0-9_-]+)>([\s\S]*?)<\/parameter>/gi)) {
        const rawVal = pm[2].trim();
        if (rawVal.startsWith('{') || rawVal.startsWith('[')) {
          try {
            args[pm[1]] = JSON.parse(repairJsonString(rawVal));
            continue;
          } catch {
            // Fall back to string value
          }
        }
        args[pm[1]] = rawVal;
      }
      calls.push({ name: m[1].trim(), arguments: args });
    }
    if (calls.length > 0) return;

    const mistralMatch = source.match(/\[TOOL_CALLS\]\s*(\[[\s\S]*?\])/i);
    if (mistralMatch) {
      try {
        const arr = JSON.parse(repairJsonString(mistralMatch[1])) as Array<{
          name?: string;
          arguments?: Record<string, unknown> | string;
        }>;
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (item?.name) {
              const argParsed = repairAndParseToolArgs(item.arguments ?? {});
              calls.push({
                name: item.name,
                arguments: argParsed.args,
                ...(argParsed.parseError ? { parseError: argParsed.parseError } : {}),
              });
            }
          }
        }
      } catch {
        // Ignore malformed Mistral array
      }
    }
    if (calls.length > 0) return;

    for (const m of source.matchAll(/```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```/gi)) {
      pushJsonTool(m[1]);
    }
    if (calls.length > 0) return;

    const trimmed = source.trim();
    if (trimmed.startsWith('{') && trimmed.includes('"name"') && trimmed.includes('"arguments"')) {
      pushJsonTool(trimmed);
    }
  };

  scanText(content);
  if (calls.length === 0 && thinking?.trim()) {
    scanText(thinking);
  }
  return calls;
}

function parseFlexibleLineNumber(val: unknown): number | undefined {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? Math.floor(val) : undefined;
  }
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/^#?(?:line\s+|l(?=\d))/i, '').split(':')[0];
    const num = Number(cleaned);
    return Number.isFinite(num) ? Math.floor(num) : undefined;
  }
  return undefined;
}

export function normalizeToolArguments(
  toolName: string,
  rawArgs: Record<string, unknown>,
): Record<string, unknown> {
  const args: Record<string, unknown> = { ...rawArgs };

  if (args.filePath === undefined) {
    const alias = args.path ?? args.file_path ?? args.file ?? args.targetPath;
    if (alias !== undefined) args.filePath = alias;
  }
  if (toolName === 'move_file' || toolName === 'copy_file') {
    if (args.fromPath === undefined) {
      const alias = args.from ?? args.source ?? args.src ?? args.oldPath ?? args.sourcePath;
      if (alias !== undefined) args.fromPath = alias;
    }
    if (args.toPath === undefined) {
      const alias =
        args.to ?? args.dest ?? args.destination ?? args.newPath ?? args.targetPath ?? args.destPath;
      if (alias !== undefined) args.toPath = alias;
    }
  }
  if (toolName === 'read_symbol' && args.symbolName === undefined) {
    const alias = args.symbol ?? args.name;
    if (alias !== undefined) args.symbolName = alias;
  }
  if (toolName === 'read_range') {
    const rawStart = args.startLine ?? args.start ?? args.start_line ?? args.fromLine;
    const parsedStart = parseFlexibleLineNumber(rawStart);
    if (parsedStart !== undefined) args.startLine = parsedStart;
    else delete args.startLine;

    const rawEnd = args.endLine ?? args.end ?? args.end_line ?? args.toLine;
    const parsedEnd = parseFlexibleLineNumber(rawEnd);
    if (parsedEnd !== undefined) args.endLine = parsedEnd;
    else delete args.endLine;
  }
  if (toolName === 'run_command' && args.command === undefined && args.cmd !== undefined) {
    args.command = args.cmd;
  }
  if (toolName === 'create_file' && args.content === undefined) {
    const alias = args.code ?? args.text ?? args.body ?? args.source;
    if (alias !== undefined) args.content = alias;
  }
  if (toolName === 'patch_file' || toolName === 'patch_hashline') {
    if (args.oldText === undefined) {
      const alias = args.old_text ?? args.old ?? args.search ?? args.find ?? args.before;
      if (alias !== undefined) args.oldText = alias;
    }
    if (args.newText === undefined) {
      const alias = args.new_text ?? args.new ?? args.replace ?? args.replacement ?? args.after;
      if (alias !== undefined) args.newText = alias;
    }
    if (typeof args.edits === 'string') {
      try {
        const parsed = JSON.parse(repairJsonString(args.edits));
        if (Array.isArray(parsed)) args.edits = parsed;
        else if (parsed && typeof parsed === 'object') args.edits = [parsed];
      } catch {
        // Leave unparseable string to fail cleanly in runPatchFile
      }
    } else if (args.edits && typeof args.edits === 'object' && !Array.isArray(args.edits)) {
      args.edits = [args.edits];
    } else if (args.edits === undefined) {
      const hasTopAnchor =
        args.startAnchor ??
        args.start_anchor ??
        args.startLine ??
        args.start_line ??
        args.anchor ??
        args.line ??
        args.start ??
        args.range;
      if (hasTopAnchor !== undefined) {
        args.edits = [
          {
            op: args.op ?? args.operation ?? 'replace_range',
            startAnchor: hasTopAnchor,
            ...(args.endAnchor ?? args.end_anchor ?? args.endLine ?? args.end_line ?? args.end
              ? {
                  endAnchor:
                    args.endAnchor ?? args.end_anchor ?? args.endLine ?? args.end_line ?? args.end,
                }
              : {}),
            ...(args.content ?? args.newContent ?? args.text ?? args.code ?? args.newText
              ? {
                  content:
                    args.content ?? args.newContent ?? args.text ?? args.code ?? args.newText,
                }
              : {}),
          },
        ];
      }
    }
  }
  return args;
}

export function buildHeuristicThreadTitle(prompt: string): string {
  const cleaned = prompt
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'New thread';
  const words = cleaned.split(' ').slice(0, 6).join(' ');
  return words.length > 48 ? `${words.slice(0, 45)}...` : words;
}

export function isProceedApprovalPrompt(text: string): boolean {
  return /^\s*(?:proceed|go ahead|approve|approved|implement(?:\s+(?:it|this|the plan))?|build(?:\s+it)?|start(?:\s+(?:building|implementing))?|execute(?:\s+the plan)?|do it|yes,?\s*(?:proceed|go ahead|implement|build))\s*[.!?]?\s*$/i.test(
    text.trim(),
  );
}

export function looksLikeProseQuestions(text: string): boolean {
  const qMarks = (text.match(/\?\s*(?:\n|$)/g) ?? []).length;
  return qMarks >= 2 && !/\b(?:propose_plan|implementation plan|step 1|phase 1)\b/i.test(text);
}

/**
 * Detects short/medium assistant prose with 0 tool calls where a small model narrates
 * its next intended action ("Let me inspect X...", "I will check...") instead of actually
 * invoking the tool, which would otherwise cause a premature empty/no-op turn exit.
 */
export function looksLikeDeferredActionProse(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 650) return false;
  // Do not treat substantive multi-line code or completed summaries as deferred action
  if (trimmed.includes('```')) return false;
  const deferredPrefixRx =
    /^(?:sure|okay|alright|got it|now|first|next|let me|i(?:'ll| will| am going to| need to| should)|we(?:'ll| need to| should))\b[^.!?\n]{0,180}\b(?:check|inspect|read|search|look|find|examine|analyze|open|list|run|test|edit|update|patch|fix|write|verify|explore|review)\b/i;
  const trailingColonOrEllipsisRx = /(?::|\.\.\.)\s*$/;
  if (deferredPrefixRx.test(trimmed)) return true;
  if (trimmed.length < 220 && trailingColonOrEllipsisRx.test(trimmed)) {
    return /\b(?:check|inspect|read|search|look|find|examine|analyze|open|list|run|test|edit|update|patch|fix|write|verify|next|step)\b/i.test(
      trimmed,
    );
  }
  return false;
}

/**
 * Extracts a structured plan from markdown prose when a model wrote a concrete numbered
 * plan without calling `propose_plan`, ensuring the user still receives the Approve UI card.
 */
export function parseStructuredPlanFromProse(
  rawText: string,
): { title: string; summary: string; steps: string[] } | null {
  const text = rawText.trim();
  if (text.length < 40) return null;

  const lines = text.split(/\r?\n/);
  let title = 'Implementation Plan';
  for (const line of lines) {
    const hMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (hMatch) {
      const candidate = hMatch[1].replace(/[*`]/g, '').trim();
      if (candidate.length >= 4 && candidate.length <= 90) {
        title = candidate;
        break;
      }
    }
  }

  const steps: string[] = [];
  for (const line of lines) {
    const stepMatch =
      line.match(/^\s*(?:\d{1,2}[.)]|[-*]\s+(?:\[[ xX]?\]\s*)?(?:Step\s+\d+[:.-]?)?)\s+(.+)$/) ??
      line.match(/^#{2,4}\s+(?:Step|Phase)\s+\d+[:.-]?\s+(.+)$/i);
    if (!stepMatch) continue;
    const item = stepMatch[1].replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    if (item.length < 6 || item.endsWith('?')) continue;
    steps.push(item.slice(0, 180));
    if (steps.length >= 12) break;
  }

  if (steps.length < 2) return null;

  const summaryLines = lines
    .filter((l) => l.trim() && !l.trim().startsWith('#') && !/^\s*\d+[.)]/.test(l))
    .slice(0, 2);
  const summary = summaryLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 220);

  return { title, summary, steps };
}
