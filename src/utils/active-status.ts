import type { ThreadStatus, TurnRecord } from '../shared/types';

export function extractFileBasename(target?: string): string | undefined {
  if (!target) return undefined;
  const clean = target.trim().replace(/\\/g, '/');
  if (!clean) return undefined;
  return clean.split('/').pop() || clean;
}

export function extractTargetFromPartialArgs(rawArgs: string): {
  filePath?: string;
  command?: string;
  query?: string;
} {
  const fileMatch = rawArgs.match(/"(?:filePath|file_path|path|target|destPath)"\s*:\s*"([^"\\]+)"/);
  const cmdMatch = rawArgs.match(/"command"\s*:\s*"([^"\\]+)"/);
  const queryMatch = rawArgs.match(/"(?:query|pattern)"\s*:\s*"([^"\\]+)"/);
  return {
    filePath: fileMatch?.[1],
    command: cmdMatch?.[1],
    query: queryMatch?.[1],
  };
}

export function formatToolActivityLabel(
  toolName: string,
  opts?: { filePath?: string; summary?: string },
): string {
  const fileBase = extractFileBasename(opts?.filePath);
  const summary = opts?.summary?.trim();

  if (toolName === 'read_range' || toolName === 'read_symbol') {
    return `Looking at ${fileBase ?? (summary || 'file')}...`;
  }
  if (toolName === 'read_skill') {
    return `Loading skill ${summary || ''}...`.replace(/\s+\.\.\.$/, '...');
  }
  if (toolName === 'save_skill') {
    return `Saving skill ${summary || ''}...`.replace(/\s+\.\.\.$/, '...');
  }
  if (toolName === 'generate_image') {
    return 'Generating image...';
  }
  if (toolName === 'repo_search') {
    return summary ? `Searching ${summary}...` : 'Searching repository...';
  }
  if (toolName === 'list_dir') {
    return `Listing ${fileBase ?? (summary || 'directory')}...`;
  }
  if (toolName === 'find_files') {
    return summary ? `Finding ${summary}...` : 'Finding files...';
  }
  if (toolName === 'fast_scout') {
    return 'Scanning repository...';
  }
  if (toolName === 'web_lookup') {
    return summary ? `Looking up ${summary}...` : 'Looking up web...';
  }
  if (toolName === 'create_file' || toolName === '__code_paste_write') {
    return `Creating ${fileBase ?? (summary || 'file')}...`;
  }
  if (
    toolName === 'patch_file' ||
    toolName === 'patch_hashline' ||
    toolName === '__code_paste_symbol' ||
    toolName === '__code_paste_range'
  ) {
    return `Editing ${fileBase ?? (summary || 'file')}...`;
  }
  if (toolName === 'delete_file') {
    return `Deleting ${fileBase ?? (summary || 'file')}...`;
  }
  if (toolName === 'move_file') {
    return `Moving ${fileBase ?? (summary || 'file')}...`;
  }
  if (toolName === 'copy_file') {
    return `Copying ${fileBase ?? (summary || 'file')}...`;
  }
  if (toolName === 'verify_gate') {
    return 'Verifying changes...';
  }
  if (toolName === 'run_command') {
    return summary ? `Running ${summary}...` : 'Running command...';
  }
  if (toolName === 'execute_code') {
    return 'Executing code...';
  }
  if (toolName === 'propose_plan' || toolName === 'update_plan_step') {
    return 'Updating plan...';
  }
  if (toolName === 'request_user_input') {
    return 'Preparing question...';
  }
  if (toolName === 'finish_turn') {
    return 'Finalizing response...';
  }
  if (toolName.startsWith('swarm_')) {
    return 'Coordinating swarm...';
  }
  if (toolName.includes('subagent')) {
    return 'Running subagent...';
  }
  if (toolName.startsWith('mcp__') || toolName.startsWith('mcp_')) {
    const cleanName = toolName.replace(/^mcp_+/, '').replace(/__+/g, ' ');
    return `Running ${cleanName}...`;
  }
  return `Running ${toolName}...`;
}

export function deriveActiveStatusLabel(
  turn?: TurnRecord | null,
  threadStatus?: ThreadStatus,
): string {
  const runningTool = [...(turn?.toolCalls ?? [])]
    .reverse()
    .find((t) => t.status === 'running');

  if (runningTool) {
    return formatToolActivityLabel(runningTool.toolName, {
      filePath: runningTool.filePath,
      summary: runningTool.summary,
    });
  }

  if (threadStatus === 'queued') return 'Queued...';
  if (threadStatus === 'scouting') return 'Scanning repository...';
  if (threadStatus === 'verifying') return 'Verifying changes...';
  if (threadStatus === 'awaiting_input') return 'Waiting for your response...';
  if (turn?.liveActivity) return turn.liveActivity;
  if (turn?.thinking && !turn?.content) return 'Thinking...';
  if (turn?.content) return 'Writing response...';
  return 'Working...';
}
