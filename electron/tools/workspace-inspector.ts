import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import type {
  GitChangeEntry,
  GitFileDiffPayload,
  GitRepoSummary,
  WorkspaceFileContent,
  WorkspaceTreeEntry,
} from '../../src/shared/types';
import { resolveInsideWorkdir } from './fs-tools';

const execFileAsync = promisify(execFile);

const DEFAULT_IGNORED_NAMES = new Set([
  '.git',
  'node_modules',
  '.smolcode',
  'dist',
  'out',
  'build',
  'target',
  '.next',
  '.turbo',
  '__pycache__',
  '.venv',
  'coverage',
]);

const MAX_FILE_READ_BYTES = 1_500_000;

const EXT_TO_LANG: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.jsonc': 'json',
  '.css': 'css',
  '.scss': 'scss',
  '.less': 'less',
  '.html': 'html',
  '.htm': 'html',
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.py': 'python',
  '.rs': 'rust',
  '.go': 'go',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.cc': 'cpp',
  '.cs': 'csharp',
  '.rb': 'ruby',
  '.php': 'php',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.ps1': 'powershell',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.toml': 'ini',
  '.ini': 'ini',
  '.sql': 'sql',
  '.xml': 'xml',
  '.svg': 'xml',
};

export function inferMonacoLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('dockerfile')) return 'dockerfile';
  const ext = extname(lower);
  return EXT_TO_LANG[ext] ?? 'plaintext';
}

async function runGit(
  workdir: string,
  args: string[],
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync('git', args, {
      cwd: workdir,
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return {
      ok: true,
      stdout: String(res.stdout ?? ''),
      stderr: String(res.stderr ?? ''),
    };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: String(e.stdout ?? ''),
      stderr: String(e.stderr ?? e.message ?? ''),
    };
  }
}

function mapPorcelainCode(code: string): GitChangeEntry['status'] {
  if (code === '?') return 'untracked';
  if (code === 'A') return 'added';
  if (code === 'D') return 'deleted';
  if (code === 'R' || code === 'C') return 'renamed';
  return 'modified';
}

function mapStatusBadge(status: GitChangeEntry['status']): WorkspaceTreeEntry['gitStatus'] {
  switch (status) {
    case 'added':
      return 'A';
    case 'deleted':
      return 'D';
    case 'renamed':
      return 'R';
    case 'untracked':
      return '?';
    default:
      return 'M';
  }
}

export async function getGitRepoSummary(workdir: string): Promise<GitRepoSummary> {
  if (!existsSync(workdir)) {
    return { isGitRepo: false, branch: null, ahead: 0, behind: 0, changes: [] };
  }

  const probe = await runGit(workdir, ['rev-parse', '--is-inside-work-tree']);
  if (!probe.ok || probe.stdout.trim() !== 'true') {
    return { isGitRepo: false, branch: null, ahead: 0, behind: 0, changes: [] };
  }

  const statusRes = await runGit(workdir, [
    'status',
    '--porcelain=v1',
    '--branch',
    '-uall',
  ]);
  const lines = statusRes.stdout.split(/\r?\n/).filter(Boolean);
  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  const changes: GitChangeEntry[] = [];

  for (const line of lines) {
    if (line.startsWith('## ')) {
      const header = line.slice(3).trim();
      const dotIdx = header.indexOf('...');
      branch = dotIdx >= 0 ? header.slice(0, dotIdx) : header.replace(/^No commits yet on /, '');
      const aheadMatch = header.match(/ahead (\d+)/);
      const behindMatch = header.match(/behind (\d+)/);
      ahead = aheadMatch ? Number(aheadMatch[1]) : 0;
      behind = behindMatch ? Number(behindMatch[1]) : 0;
      continue;
    }

    if (line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    let relPath = line.slice(3).trim();
    const arrowIdx = relPath.indexOf(' -> ');
    if (arrowIdx >= 0) {
      relPath = relPath.slice(arrowIdx + 4);
    }
    relPath = relPath.replace(/^"(.*)"$/, '$1').replace(/\\/g, '/');

    if (x === '?' && y === '?') {
      changes.push({ relPath, status: 'untracked', staged: false });
      continue;
    }
    if (x !== ' ') {
      changes.push({ relPath, status: mapPorcelainCode(x), staged: true });
    }
    if (y !== ' ') {
      changes.push({ relPath, status: mapPorcelainCode(y), staged: false });
    }
  }

  return { isGitRepo: true, branch, ahead, behind, changes };
}

export async function listDirectoryEntries(
  workdir: string,
  relDir = '',
  includeIgnored = false,
): Promise<WorkspaceTreeEntry[]> {
  const { absPath, relPath, inside } = resolveInsideWorkdir(workdir, relDir || '.');
  if (!inside || !existsSync(absPath)) {
    throw new Error(`Directory not found inside workspace: ${relDir || '.'}`);
  }
  const st = statSync(absPath);
  if (!st.isDirectory()) {
    throw new Error(`Not a directory: ${relDir}`);
  }

  const gitSummary = await getGitRepoSummary(workdir);
  const gitMap = new Map<string, WorkspaceTreeEntry['gitStatus']>();
  for (const ch of gitSummary.changes) {
    if (!gitMap.has(ch.relPath)) {
      gitMap.set(ch.relPath, mapStatusBadge(ch.status));
    }
  }

  const dirents = readdirSync(absPath, { withFileTypes: true });
  const out: WorkspaceTreeEntry[] = [];

  for (const d of dirents) {
    if (!includeIgnored && DEFAULT_IGNORED_NAMES.has(d.name)) {
      continue;
    }
    const entryRel = relPath ? `${relPath}/${d.name}`.replace(/\/+/g, '/') : d.name;
    const kind: 'file' | 'dir' = d.isDirectory() ? 'dir' : 'file';
    let sizeBytes: number | undefined;
    if (kind === 'file') {
      try {
        sizeBytes = statSync(join(absPath, d.name)).size;
      } catch {
        sizeBytes = undefined;
      }
    }
    let gitStatus = gitMap.get(entryRel);
    if (!gitStatus && kind === 'dir') {
      const prefix = `${entryRel}/`;
      for (const pathKey of gitMap.keys()) {
        if (pathKey.startsWith(prefix)) {
          gitStatus = 'M';
          break;
        }
      }
    }
    out.push({
      name: d.name,
      relPath: entryRel,
      kind,
      sizeBytes,
      gitStatus,
    });
  }

  out.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return out;
}

export function readWorkspaceFileSafe(
  workdir: string,
  filePath: string,
): WorkspaceFileContent {
  const { absPath, relPath, inside } = resolveInsideWorkdir(workdir, filePath);
  if (!inside || !existsSync(absPath)) {
    throw new Error(`File not found inside workspace: ${filePath}`);
  }
  const st = statSync(absPath);
  if (st.isDirectory()) {
    throw new Error(`Path is a directory: ${filePath}`);
  }

  const rawBuf = readFileSync(absPath);
  const sampleLen = Math.min(rawBuf.length, 4096);
  let isBinary = false;
  for (let i = 0; i < sampleLen; i++) {
    if (rawBuf[i] === 0) {
      isBinary = true;
      break;
    }
  }

  if (isBinary) {
    return {
      absPath,
      relPath,
      content: '',
      language: 'plaintext',
      sizeBytes: st.size,
      truncated: false,
      binary: true,
    };
  }

  const truncated = rawBuf.length > MAX_FILE_READ_BYTES;
  const content = (truncated ? rawBuf.subarray(0, MAX_FILE_READ_BYTES) : rawBuf).toString('utf8');
  return {
    absPath,
    relPath,
    content,
    language: inferMonacoLanguage(relPath),
    sizeBytes: st.size,
    truncated,
    binary: false,
  };
}

export function writeWorkspaceFileSafe(
  workdir: string,
  filePath: string,
  content: string,
): { ok: boolean; relPath: string } {
  const { absPath, relPath, inside } = resolveInsideWorkdir(workdir, filePath);
  if (!inside) {
    throw new Error(`Refusing to write outside workspace: ${filePath}`);
  }
  if (!existsSync(absPath)) {
    throw new Error(`File does not exist inside workspace: ${filePath}`);
  }
  writeFileSync(absPath, content, 'utf8');
  return { ok: true, relPath };
}

export async function getGitFileDiffContents(
  workdir: string,
  filePath: string,
  staged = false,
): Promise<GitFileDiffPayload> {
  const { absPath, relPath, inside } = resolveInsideWorkdir(workdir, filePath);
  if (!inside) {
    throw new Error(`Path outside workspace: ${filePath}`);
  }

  const language = inferMonacoLanguage(relPath);
  const headSpec = staged ? `HEAD:${relPath}` : `:${relPath}`;
  const headRes = await runGit(workdir, ['show', headSpec]);
  let originalContent = headRes.ok ? headRes.stdout : '';
  if (!headRes.ok && !staged) {
    const fallbackHead = await runGit(workdir, ['show', `HEAD:${relPath}`]);
    if (fallbackHead.ok) originalContent = fallbackHead.stdout;
  }

  let modifiedContent = '';
  if (staged) {
    const indexRes = await runGit(workdir, ['show', `:${relPath}`]);
    modifiedContent = indexRes.ok ? indexRes.stdout : '';
  } else if (existsSync(absPath)) {
    try {
      modifiedContent = readFileSync(absPath, 'utf8');
    } catch {
      modifiedContent = '';
    }
  }

  const diffArgs = staged
    ? ['diff', '--cached', '--', relPath]
    : ['diff', '--', relPath];
  const diffRes = await runGit(workdir, diffArgs);

  return {
    relPath,
    originalContent,
    modifiedContent,
    patchText: diffRes.stdout,
    language,
  };
}

export async function stageOrUnstageGitFile(
  workdir: string,
  filePath: string,
  stage: boolean,
): Promise<GitRepoSummary> {
  const { relPath, inside } = resolveInsideWorkdir(workdir, filePath);
  if (!inside) {
    throw new Error(`Path outside workspace: ${filePath}`);
  }
  if (stage) {
    await runGit(workdir, ['add', '--', relPath]);
  } else {
    await runGit(workdir, ['reset', 'HEAD', '--', relPath]);
  }
  return getGitRepoSummary(workdir);
}

export async function revertGitFileChanges(
  workdir: string,
  filePath: string,
): Promise<GitRepoSummary> {
  const { relPath, inside } = resolveInsideWorkdir(workdir, filePath);
  if (!inside) {
    throw new Error(`Path outside workspace: ${filePath}`);
  }
  await runGit(workdir, ['checkout', '--', relPath]);
  return getGitRepoSummary(workdir);
}
