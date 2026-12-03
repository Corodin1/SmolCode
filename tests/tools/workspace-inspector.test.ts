import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getGitRepoSummary,
  inferMonacoLanguage,
  listDirectoryEntries,
  readWorkspaceFileSafe,
  writeWorkspaceFileSafe,
} from '../../electron/tools/workspace-inspector';

const tempDirs: string[] = [];

function makeTempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'smolcode-inspector-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('workspace-inspector', () => {
  it('lists directories before files, filters ignored folders by default, and supports reading/writing inside root', async () => {
    const root = makeTempWorkspace();
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'node_modules'), { recursive: true });
    writeFileSync(join(root, 'README.md'), '# Hello\n', 'utf8');
    writeFileSync(join(root, 'src', 'index.ts'), 'export const x = 1;\n', 'utf8');
    writeFileSync(join(root, 'node_modules', 'pkg.js'), 'module.exports = {};\n', 'utf8');

    const rootEntries = await listDirectoryEntries(root, '', false);
    expect(rootEntries.map((e) => e.name)).toEqual(['src', 'README.md']);

    const withIgnored = await listDirectoryEntries(root, '', true);
    expect(withIgnored.map((e) => e.name)).toContain('node_modules');

    const fileData = readWorkspaceFileSafe(root, 'src/index.ts');
    expect(fileData.language).toBe('typescript');
    expect(fileData.content).toContain('export const x = 1;');
    expect(fileData.binary).toBe(false);

    const writeRes = writeWorkspaceFileSafe(root, 'src/index.ts', 'export const x = 2;\n');
    expect(writeRes).toEqual({ ok: true, relPath: 'src/index.ts' });
    expect(readWorkspaceFileSafe(root, 'src/index.ts').content).toBe('export const x = 2;\n');
  });

  it('rejects path traversal outside workspace root', async () => {
    const root = makeTempWorkspace();
    await expect(listDirectoryEntries(root, '../')).rejects.toThrow(/Directory not found inside workspace/);
    expect(() => readWorkspaceFileSafe(root, '../../etc/passwd')).toThrow(/File not found inside workspace/);
    expect(() => writeWorkspaceFileSafe(root, '../escape.txt', 'nope')).toThrow(/Refusing to write outside workspace/);
  });

  it('handles non-git directories gracefully and infers Monaco languages', async () => {
    const root = makeTempWorkspace();
    const gitSummary = await getGitRepoSummary(root);
    expect(gitSummary).toEqual({
      isGitRepo: false,
      branch: null,
      ahead: 0,
      behind: 0,
      changes: [],
    });
    expect(inferMonacoLanguage('src/App.tsx')).toBe('typescript');
    expect(inferMonacoLanguage('scripts/run.py')).toBe('python');
    expect(inferMonacoLanguage('Dockerfile')).toBe('dockerfile');
  });
});
