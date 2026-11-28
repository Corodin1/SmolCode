import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getSymbolNeighborhood } from '../../electron/intel/ast-repo-map';
import { RepoIndexer } from '../../electron/intel/repo-indexer';
import {
  TrigramIndex,
  extractTrigrams,
  loadTsAliasConfig,
  resolveModuleImport,
} from '../../electron/intel/trigram-index';
import { TreeSitterService } from '../../electron/intel/tree-sitter-service';
import { SmolCodeStore } from '../../electron/store/database';

const cleanDirs: string[] = [];

afterEach(() => {
  while (cleanDirs.length > 0) {
    const dir = cleanDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('Trigram Index, Path Aliases, and Symbol Reference Graph', () => {
  it('indexes trigrams into SQLite and resolves tsconfig @/ path aliases and callers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smolcode-trigram-'));
    cleanDirs.push(dir);

    mkdirSync(join(dir, 'src/utils'), { recursive: true });
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: {
            '@/*': ['src/*'],
          },
        },
      }),
      'utf8',
    );
    writeFileSync(
      join(dir, 'src/utils/math.ts'),
      'export function computeDeltaScore(alpha: number, beta: number): number {\n  return alpha * 2 - beta;\n}\n',
      'utf8',
    );
    writeFileSync(
      join(dir, 'src/service.ts'),
      "import { computeDeltaScore } from '@/utils/math';\n\nexport function runRankingPipeline() {\n  return computeDeltaScore(10, 3);\n}\n",
      'utf8',
    );

    const aliasCfg = loadTsAliasConfig(dir);
    const known = new Set(['src/utils/math.ts', 'src/service.ts']);
    expect(resolveModuleImport('src/service.ts', '@/utils/math', known, aliasCfg)).toBe(
      'src/utils/math.ts',
    );

    expect(extractTrigrams('computeDeltaScore').size).toBeGreaterThan(3);

    const store = new SmolCodeStore(':memory:');
    const proj = store.upsertProject({ name: 'tri-demo', rootPath: dir });
    const ts = new TreeSitterService();
    const indexer = new RepoIndexer(ts, store);

    const index = await indexer.buildIndex(proj.id, dir);
    expect(index.adjacency.get('src/service.ts')).toContain('src/utils/math.ts');

    const candidates = indexer.queryTrigramCandidates(proj.id, 'computeDeltaScore');
    expect(candidates).toContain('src/utils/math.ts');
    expect(candidates).toContain('src/service.ts');

    // Fresh TrigramIndex backed only by persisted SQLite rows retrieves identical candidates
    const freshTri = new TrigramIndex(store);
    expect(freshTri.queryCandidates(proj.id, 'runRankingPipeline')).toEqual(['src/service.ts']);

    const callers = indexer.queryCallers(proj.id, 'computeDeltaScore');
    expect(callers.some((c) => c.fromFile === 'src/service.ts')).toBe(true);

    const neighborhood = getSymbolNeighborhood(index, 'src/utils/math.ts', 'computeDeltaScore', indexer);
    expect(neighborhood.some((n) => n.filePath === 'src/service.ts')).toBe(true);

    // Regression: non-BMP emojis across multiple files must never produce lone UTF-16 surrogate
    // trigrams that collide to U+FFFD in SQLite (UNIQUE constraint failed: repo_trigrams).
    writeFileSync(
      join(dir, 'src/utils/math.ts'),
      'export const statusA = "🚀 launch";\nexport function computeDeltaScore(alpha: number, beta: number): number {\n  return alpha * 2 - beta;\n}\n',
      'utf8',
    );
    writeFileSync(
      join(dir, 'src/service.ts'),
      'import { computeDeltaScore } from "@/utils/math";\nexport const statusB = "🔥 hot";\nexport const statusC = "✅ ok";\nexport function runRankingPipeline() {\n  return computeDeltaScore(10, 3);\n}\n',
      'utf8',
    );

    const indexerReloaded = new RepoIndexer(ts, store);
    await indexerReloaded.buildIndex(proj.id, dir);
    expect(indexerReloaded.queryTrigramCandidates(proj.id, 'launch')).toContain('src/utils/math.ts');

    store.close();
  });
});
