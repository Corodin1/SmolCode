import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { RepoFileRow, SmolCodeStore } from '../store/database';

export interface TsAliasConfig {
  baseUrl: string;
  paths: Array<{ prefix: string; suffix: string; targets: string[] }>;
}

/**
 * Parses tsconfig.json / jsconfig.json compilerOptions.baseUrl and paths for alias resolution.
 */
export function loadTsAliasConfig(workdir: string): TsAliasConfig {
  const candidates = ['tsconfig.json', 'tsconfig.web.json', 'tsconfig.node.json', 'jsconfig.json'];
  const mergedPaths: TsAliasConfig['paths'] = [];
  let baseUrl = '.';

  for (const file of candidates) {
    const abs = join(workdir, file);
    if (!existsSync(abs)) continue;
    try {
      // Strip // line comments and /* */ block comments safely enough for standard tsconfigs
      const raw = readFileSync(abs, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/,\s*([}\]])/g, '$1');
      const parsed = JSON.parse(raw) as {
        compilerOptions?: {
          baseUrl?: string;
          paths?: Record<string, string[]>;
        };
      };
      const co = parsed.compilerOptions;
      if (!co) continue;
      if (co.baseUrl) baseUrl = co.baseUrl.replace(/\\/g, '/').replace(/^\.\//, '');
      if (co.paths) {
        for (const [pattern, targets] of Object.entries(co.paths)) {
          const starIdx = pattern.indexOf('*');
          const prefix = starIdx >= 0 ? pattern.slice(0, starIdx) : pattern;
          const suffix = starIdx >= 0 ? pattern.slice(starIdx + 1) : '';
          mergedPaths.push({
            prefix,
            suffix,
            targets: Array.isArray(targets) ? targets : [],
          });
        }
      }
    } catch {
      // Ignore malformed config
    }
  }

  return { baseUrl, paths: mergedPaths };
}

function tryResolveCandidateFile(base: string, knownFiles: Set<string>): string | null {
  const clean = posix.normalize(base).replace(/^\.\//, '');
  const candidates = [
    clean,
    `${clean}.ts`,
    `${clean}.tsx`,
    `${clean}.mts`,
    `${clean}.js`,
    `${clean}.jsx`,
    `${clean}.mjs`,
    `${clean}.py`,
    `${clean}.rs`,
    `${clean}/index.ts`,
    `${clean}/index.tsx`,
    `${clean}/index.js`,
  ];
  for (const c of candidates) {
    if (knownFiles.has(c)) return c;
  }
  return null;
}

export function resolveModuleImport(
  fromRel: string,
  specifier: string,
  knownFiles: Set<string>,
  aliasCfg?: TsAliasConfig,
): string | null {
  if (!specifier) return null;
  if (specifier.startsWith('.')) {
    const fromDir = posix.dirname(fromRel);
    return tryResolveCandidateFile(posix.join(fromDir, specifier), knownFiles);
  }

  if (aliasCfg) {
    for (const rule of aliasCfg.paths) {
      if (
        specifier.startsWith(rule.prefix) &&
        specifier.endsWith(rule.suffix) &&
        specifier.length >= rule.prefix.length + rule.suffix.length
      ) {
        const wild = specifier.slice(
          rule.prefix.length,
          specifier.length - rule.suffix.length,
        );
        for (const rawTarget of rule.targets) {
          const substituted = rawTarget.replace('*', wild).replace(/\\/g, '/');
          const joined =
            aliasCfg.baseUrl && aliasCfg.baseUrl !== '.'
              ? posix.join(aliasCfg.baseUrl, substituted)
              : substituted;
          const hit = tryResolveCandidateFile(joined, knownFiles);
          if (hit) return hit;
        }
      }
    }
  }

  // Rust crate::foo::bar or Python pkg.submod fallback
  if (specifier.startsWith('crate::')) {
    const modPath = specifier.slice('crate::'.length).replace(/::/g, '/');
    return tryResolveCandidateFile(`src/${modPath}`, knownFiles);
  }
  if (/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(specifier) && !specifier.includes('/')) {
    const pyPath = specifier.replace(/\./g, '/');
    return tryResolveCandidateFile(pyPath, knownFiles);
  }

  return null;
}

export function extractTrigrams(text: string): Set<string> {
  const lower = text.toLowerCase();
  const out = new Set<string>();
  const maxScan = Math.min(lower.length, 48_000);
  for (let i = 0; i <= maxScan - 3; i++) {
    const tri = lower.slice(i, i + 3);
    if (!/\S/.test(tri)) continue;
    // Reject lone UTF-16 surrogates (which collapse to U+FFFD in SQLite UTF-8 bindings
    // and collide on UNIQUE(project_id, trigram)) plus NUL and newline characters.
    if (/[\0\r\n\uD800-\uDFFF]/.test(tri)) continue;
    out.add(tri);
    if (out.size >= 4000) break;
  }
  return out;
}

/**
 * SQLite-backed inverted trigram index for sub-5ms multi-thousand-file repo search.
 */
export class TrigramIndex {
  private memoryPostings = new Map<string, Map<string, Set<number>>>();
  private idToPath = new Map<string, Map<number, string>>();
  private pathToId = new Map<string, Map<string, number>>();
  private nextFileId = new Map<string, number>();
  private hydratedProjects = new Set<string>();

  constructor(private readonly store?: SmolCodeStore) {}

  private ensureMaps(projectId: string) {
    if (!this.memoryPostings.has(projectId)) {
      this.memoryPostings.set(projectId, new Map());
    }
    if (!this.idToPath.has(projectId)) {
      this.idToPath.set(projectId, new Map());
    }
    if (!this.pathToId.has(projectId)) {
      this.pathToId.set(projectId, new Map());
    }
    if (!this.nextFileId.has(projectId)) {
      this.nextFileId.set(projectId, 1);
    }
  }

  hydrateFromStore(projectId: string): void {
    this.ensureMaps(projectId);
    this.hydratedProjects.add(projectId);
    if (!this.store) return;
    const rows = this.store.listRepoFiles(projectId);
    const idMap = this.idToPath.get(projectId)!;
    const pathMap = this.pathToId.get(projectId)!;
    let maxId = 0;
    for (const r of rows) {
      idMap.set(r.fileId, r.relPath);
      pathMap.set(r.relPath, r.fileId);
      if (r.fileId > maxId) maxId = r.fileId;
    }
    this.nextFileId.set(projectId, maxId + 1);
  }

  indexFile(projectId: string, relPath: string, content: string, mtimeMs: number, lineCount: number): void {
    this.ensureMaps(projectId);
    if (!this.hydratedProjects.has(projectId) && this.store) {
      this.hydrateFromStore(projectId);
    }
    const idMap = this.idToPath.get(projectId)!;
    const pathMap = this.pathToId.get(projectId)!;
    const postings = this.memoryPostings.get(projectId)!;

    let fileId = pathMap.get(relPath);
    if (fileId === undefined) {
      fileId = this.nextFileId.get(projectId)!;
      this.nextFileId.set(projectId, fileId + 1);
      pathMap.set(relPath, fileId);
      idMap.set(fileId, relPath);
    } else {
      // Remove stale postings for this fileId in memory
      for (const set of postings.values()) {
        set.delete(fileId);
      }
    }

    const tris = extractTrigrams(`${relPath}\n${content}`);
    for (const tri of tris) {
      let set = postings.get(tri);
      if (!set) {
        set = new Set<number>();
        postings.set(tri, set);
      }
      set.add(fileId);
    }

    if (this.store) {
      const contentHash = createHash('sha1').update(content).digest('hex');
      const row: RepoFileRow = {
        projectId,
        fileId,
        relPath,
        mtimeMs,
        contentHash,
        lineCount,
      };
      this.store.upsertRepoFilesBatch([row]);
    }
  }

  removeFile(projectId: string, relPath: string): void {
    this.ensureMaps(projectId);
    const pathMap = this.pathToId.get(projectId)!;
    const idMap = this.idToPath.get(projectId)!;
    const postings = this.memoryPostings.get(projectId)!;
    const fileId = pathMap.get(relPath);
    if (fileId !== undefined) {
      pathMap.delete(relPath);
      idMap.delete(fileId);
      for (const set of postings.values()) {
        set.delete(fileId);
      }
    }
    this.store?.deleteRepoFiles(projectId, [relPath]);
  }

  flushToStore(projectId: string): void {
    if (!this.store) return;
    const postings = this.memoryPostings.get(projectId);
    if (!postings || postings.size === 0) return;
    const serialized = new Map<string, number[]>();
    for (const [tri, ids] of postings) {
      if (ids.size > 0) {
        serialized.set(tri, [...ids]);
      }
    }
    this.store.replaceProjectTrigrams(projectId, serialized);
  }

  /**
   * Returns candidate relPaths containing all trigrams of `query`, or `null` if query < 3 chars
   * or index isn't populated (caller falls back to indexed file list).
   */
  queryCandidates(projectId: string, query: string): string[] | null {
    const clean = query.trim().toLowerCase();
    if (clean.length < 3) return null;
    this.ensureMaps(projectId);

    const idMap = this.idToPath.get(projectId)!;
    if (idMap.size === 0 && this.store) {
      this.hydrateFromStore(projectId);
    }
    if (idMap.size === 0) return null;

    const queryTris = [...extractTrigrams(clean)];
    if (queryTris.length === 0) return null;

    const memPostings = this.memoryPostings.get(projectId)!;
    const missingFromMem = queryTris.filter((t) => !memPostings.has(t));
    if (missingFromMem.length > 0 && this.store) {
      const dbHits = this.store.getTrigramPostings(projectId, missingFromMem);
      for (const [t, ids] of dbHits) {
        memPostings.set(t, new Set(ids));
      }
    }

    const lists: number[][] = [];
    for (const tri of queryTris) {
      const set = memPostings.get(tri);
      if (!set || set.size === 0) {
        return [];
      }
      lists.push([...set]);
    }

    lists.sort((a, b) => a.length - b.length);
    let current = new Set(lists[0]);
    for (let i = 1; i < lists.length; i++) {
      const nextSet = new Set(lists[i]);
      const filtered = new Set<number>();
      for (const id of current) {
        if (nextSet.has(id)) filtered.add(id);
      }
      current = filtered;
      if (current.size === 0) return [];
    }

    const out: string[] = [];
    for (const id of current) {
      const p = idMap.get(id);
      if (p) out.push(p);
    }
    return out;
  }
}
