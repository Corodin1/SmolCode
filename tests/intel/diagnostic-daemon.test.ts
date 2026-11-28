import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DiagnosticDaemon } from '../../electron/intel/diagnostic-daemon';

const cleanDirs: string[] = [];

afterEach(() => {
  while (cleanDirs.length > 0) {
    const dir = cleanDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('Incremental TypeScript Diagnostic Daemon', () => {
  it('detects type errors incrementally and clears them after file updates', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-diag-'));
    cleanDirs.push(dir);
    mkdirSync(join(dir, 'src'), { recursive: true });

    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          strict: true,
          noEmit: true,
        },
        include: ['src/**/*'],
      }),
      'utf8',
    );
    writeFileSync(
      join(dir, 'src/sample.ts'),
      'export function doubleValue(x: number): number {\n  const wrong: number = "not-a-number";\n  return wrong;\n}\n',
      'utf8',
    );

    const daemon = new DiagnosticDaemon();
    const first = daemon.checkFiles(dir, ['src/sample.ts']);
    expect(first.available).toBe(true);
    expect(first.issues.length).toBeGreaterThan(0);
    expect(first.issues[0].filePath).toBe('src/sample.ts');
    expect(first.issues[0].source).toBe('tsc');
    expect(Number(first.issues[0].code)).toBe(2322);

    const fixedCode =
      'export function doubleValue(x: number): number {\n  const ok: number = x * 2;\n  return ok;\n}\n';
    writeFileSync(join(dir, 'src/sample.ts'), fixedCode, 'utf8');
    daemon.notifyFileChanged(dir, 'src/sample.ts', fixedCode);

    const second = daemon.checkFiles(dir, ['src/sample.ts']);
    expect(second.available).toBe(true);
    expect(second.issues).toHaveLength(0);

    daemon.disposeAll();
  });
});
