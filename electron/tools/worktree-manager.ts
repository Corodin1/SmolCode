import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface WorktreeHandle {
  id: string;
  repoRoot: string;
  worktreePath: string;
  branchName: string;
  isGitWorktree: boolean;
}

export async function isGitRepository(dir: string): Promise<boolean> {
  if (!existsSync(join(dir, '.git'))) {
    try {
      const { stdout } = await execFileAsync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: dir,
        timeout: 2500,
      });
      return stdout.trim() === 'true';
    } catch {
      return false;
    }
  }
  return true;
}

export async function createIsolatedWorktree(
  repoRoot: string,
  threadId: string,
  workerId: string,
): Promise<WorktreeHandle> {
  const isGit = await isGitRepository(repoRoot);
  if (!isGit) {
    return {
      id: workerId,
      repoRoot,
      worktreePath: repoRoot,
      branchName: 'direct',
      isGitWorktree: false,
    };
  }

  const baseDir = join(homedir(), '.smolcode', 'worktrees', threadId.slice(0, 12));
  mkdirSync(baseDir, { recursive: true });
  const worktreePath = join(baseDir, workerId.slice(0, 12));
  const branchName = `smolcode/${threadId.slice(0, 8)}-${workerId.slice(0, 8)}`;

  try {
    await execFileAsync(
      'git',
      ['worktree', 'add', '-b', branchName, worktreePath, 'HEAD'],
      { cwd: repoRoot, timeout: 10_000 },
    );
    return {
      id: workerId,
      repoRoot,
      worktreePath,
      branchName,
      isGitWorktree: true,
    };
  } catch {
    return {
      id: workerId,
      repoRoot,
      worktreePath: repoRoot,
      branchName: 'direct',
      isGitWorktree: false,
    };
  }
}

export async function getWorktreeDiffSummary(handle: WorktreeHandle): Promise<{
  changedFiles: string[];
  patchText: string;
}> {
  if (!handle.isGitWorktree) {
    return { changedFiles: [], patchText: '' };
  }
  try {
    const { stdout: statusOut } = await execFileAsync('git', ['status', '--porcelain'], {
      cwd: handle.worktreePath,
      timeout: 5000,
    });
    const changedFiles = statusOut
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/^[A-Z?]+\s+/, ''))
      .filter(Boolean);
    const { stdout: diffOut } = await execFileAsync('git', ['diff', 'HEAD'], {
      cwd: handle.worktreePath,
      timeout: 5000,
    });
    return { changedFiles, patchText: diffOut.slice(0, 32_000) };
  } catch {
    return { changedFiles: [], patchText: '' };
  }
}

export async function mergeWorktreeIntoRepo(handle: WorktreeHandle): Promise<{
  ok: boolean;
  mergedFiles: string[];
  error?: string;
}> {
  if (!handle.isGitWorktree) {
    return { ok: false, mergedFiles: [], error: 'Worker was not running in an isolated git worktree.' };
  }
  try {
    // Stage everything inside the isolated worktree so untracked/new files are included in diff
    await execFileAsync('git', ['add', '-A'], {
      cwd: handle.worktreePath,
      timeout: 8000,
    });
    const { stdout: nameOut } = await execFileAsync('git', ['diff', '--cached', '--name-only', 'HEAD'], {
      cwd: handle.worktreePath,
      timeout: 5000,
    });
    const mergedFiles = nameOut
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (mergedFiles.length === 0) {
      await cleanupWorktree(handle);
      return { ok: true, mergedFiles: [] };
    }

    const { stdout: patchOut } = await execFileAsync('git', ['diff', '--cached', '--binary', 'HEAD'], {
      cwd: handle.worktreePath,
      timeout: 8000,
      maxBuffer: 10 * 1024 * 1024,
    });

    if (patchOut.trim()) {
      const { spawn } = await import('node:child_process');
      await new Promise<void>((resolve, reject) => {
        const proc = spawn('git', ['apply', '--3way', '--whitespace=nowarn', '-'], {
          cwd: handle.repoRoot,
        });
        let stderr = '';
        proc.stderr.on('data', (chunk) => {
          stderr += String(chunk);
        });
        proc.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(stderr.trim() || `git apply exited with code ${code}`));
        });
        proc.on('error', reject);
        proc.stdin.write(patchOut);
        proc.stdin.end();
      });
    } else {
      for (const rel of mergedFiles) {
        const src = join(handle.worktreePath, rel);
        const dst = join(handle.repoRoot, rel);
        if (existsSync(src)) {
          mkdirSync(dirname(dst), { recursive: true });
          copyFileSync(src, dst);
        }
      }
    }

    await cleanupWorktree(handle);
    return { ok: true, mergedFiles };
  } catch (err) {
    return {
      ok: false,
      mergedFiles: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function cleanupWorktree(handle: WorktreeHandle): Promise<void> {
  if (!handle.isGitWorktree) return;
  try {
    await execFileAsync('git', ['worktree', 'remove', '--force', handle.worktreePath], {
      cwd: handle.repoRoot,
      timeout: 8000,
    });
  } catch {
    rmSync(handle.worktreePath, { recursive: true, force: true });
  }
  try {
    await execFileAsync('git', ['branch', '-D', handle.branchName], {
      cwd: handle.repoRoot,
      timeout: 5000,
    });
  } catch {
    // Ignore already-deleted branch
  }
}
