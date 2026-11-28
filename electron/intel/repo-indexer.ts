import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync as requireReadFileSync,
  statSync as requireStatSync,
  watch,
  type FSWatcher,
} from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';
import type { SearchSuggestion } from '../../src/shared/types';
import type { SmolCodeStore, SymbolRefRow } from '../store/database';
import type { AstSymbol, TreeSitterService } from './tree-sitter-service';
import {
  loadTsAliasConfig,
  resolveModuleImport,
  TrigramIndex,
  type TsAliasConfig,
} from './trigram-index';

const SKIP_DIRS = new Set([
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

const INDEXABLE_EXTS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.rs',
  '.go',
  '.c',
  '.h',
  '.cc',
  '.cpp',
  '.hpp',
  '.css',
  '.html',
  '.json',
  '.md',
  '.toml',
  '.yaml',
  '.yml',
]);

export interface IndexedFile {
  relPath: string;
  mtimeMs: number;
  symbols: AstSymbol[];
  imports: string[];
  lineCount: number;
}

export interface RepoIndex {
  projectId: string;
  workdir: string;
  files: Map<string, IndexedFile>;
  adjacency: Map<string, Set<string>>;
  reverseAdj: Map<string, Set<string>>;
}

async function loadGitIgnorePrefixes(rootDir: string): Promise<Set<string>> {
  const gitIgnorePath = join(rootDir, '.gitignore');
  const patterns = new Set<string>();
  if (!existsSync(gitIgnorePath)) return patterns;
  try {
    const raw = await readFile(gitIgnorePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const cleaned = line.trim();
      if (!cleaned || cleaned.startsWith('#') || cleaned.startsWith('!')) continue;
      patterns.add(cleaned.replace(/^\/+/, '').replace(/\/+$/, ''));
    }
  } catch {
    // Ignore unreadable .gitignore
  }
  return patterns;
}

async function scanIndexableFilesAsync(
  rootDir: string,
  ignorePrefixes: Set<string>,
  currentDir = rootDir,
  acc: string[] = [],
): Promise<string[]> {
  if (acc.length >= 15_000) return acc;
  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch {
    return acc;
  }

  for (const entry of entries) {
    if (acc.length >= 15_000) break;
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = join(currentDir, entry.name);
    const rel = relative(rootDir, fullPath).replace(/\\/g, '/');
    if (ignorePrefixes.has(entry.name) || ignorePrefixes.has(rel)) continue;

    if (entry.isDirectory()) {
      await scanIndexableFilesAsync(rootDir, ignorePrefixes, fullPath, acc);
    } else if (entry.isFile() && INDEXABLE_EXTS.has(extname(entry.name).toLowerCase())) {
      try {
        const st = await stat(fullPath);
        if (st.size <= 512 * 1024) {
          acc.push(rel);
        }
      } catch {
        // Ignore transient file
      }
    }
  }
  return acc;
}

export class RepoIndexer {
  private watchers = new Map<string, FSWatcher>();
  private dirtyPaths = new Map<string, Set<string>>();
  private structureVersions = new Map<string, number>();
  private indexCache = new Map<string, { index: RepoIndex; builtAt: number }>();
  private contentCache = new Map<string, { mtimeMs: number; lines: string[] }>();
  private aliasConfigs = new Map<string, TsAliasConfig>();
  readonly trigramIndex: TrigramIndex;

  constructor(
    private readonly treeSitter: TreeSitterService,
    private readonly store?: SmolCodeStore,
  ) {
    this.trigramIndex = new TrigramIndex(store);
  }

  queryTrigramCandidates(projectId: string, query: string): string[] | null {
    return this.trigramIndex.queryCandidates(projectId, query);
  }

  queryCallers(projectId: string, symbolName: string, limit = 25): SymbolRefRow[] {
    return this.store ? this.store.querySymbolRefsTo(projectId, symbolName, limit) : [];
  }

  getStructureVersion(workdir: string): number {
    return this.structureVersions.get(resolve(workdir)) ?? 0;
  }

  markDirty(workdir: string, relPath: string, structural = false): void {
    const root = resolve(workdir);
    const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    let set = this.dirtyPaths.get(root);
    if (!set) {
      set = new Set();
      this.dirtyPaths.set(root, set);
    }
    set.add(norm);
    this.contentCache.delete(`${root}::${norm}`);
    if (norm === '.' || norm === '') {
      for (const key of this.contentCache.keys()) {
        if (key.startsWith(`${root}::`)) {
          this.contentCache.delete(key);
        }
      }
      for (const key of this.indexCache.keys()) {
        if (key.endsWith(`::${root}`)) {
          this.indexCache.delete(key);
        }
      }
    }
    if (structural) {
      this.structureVersions.set(root, (this.structureVersions.get(root) ?? 0) + 1);
    }
  }

  getCachedFileLines(workdir: string, relPath: string): string[] | null {
    const root = resolve(workdir);
    const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const key = `${root}::${norm}`;
    const absPath = join(root, norm);
    let st;
    try {
      st = requireStatSync(absPath);
    } catch {
      this.contentCache.delete(key);
      return null;
    }
    const cached = this.contentCache.get(key);
    if (cached && Math.abs(cached.mtimeMs - st.mtimeMs) < 1) {
      return cached.lines;
    }
    try {
      const content = requireReadFileSync(absPath, 'utf8');
      const lines = content.split(/\r?\n/);
      if (this.contentCache.size > 1500) {
        const firstKey = this.contentCache.keys().next().value;
        if (firstKey) this.contentCache.delete(firstKey);
      }
      this.contentCache.set(key, { mtimeMs: st.mtimeMs, lines });
      return lines;
    } catch {
      return null;
    }
  }

  startWatching(workdir: string): void {
    const root = resolve(workdir);
    if (this.watchers.has(root) || !existsSync(root)) return;
    try {
      const watcher = watch(root, { recursive: true }, (eventType, filename) => {
        if (!filename) return;
        const rel = String(filename).replace(/\\/g, '/');
        const parts = rel.split('/');
        if (parts.some((p) => SKIP_DIRS.has(p))) return;
        const ext = extname(rel).toLowerCase();
        if (ext && !INDEXABLE_EXTS.has(ext)) return;
        this.markDirty(root, rel, eventType === 'rename');
      });
      watcher.on('error', () => {
        this.stopWatching(root);
      });
      this.watchers.set(root, watcher);
    } catch {
      // Recursive fs.watch may be unsupported on some filesystems
    }
  }

  stopWatching(workdir: string): void {
    const root = resolve(workdir);
    const w = this.watchers.get(root);
    if (w) {
      try {
        w.close();
      } catch {
        // Ignore close errors
      }
      this.watchers.delete(root);
    }
  }

  closeAllWatchers(): void {
    for (const root of [...this.watchers.keys()]) {
      this.stopWatching(root);
    }
  }

  async buildIndex(projectId: string, workdir: string): Promise<RepoIndex> {
    const root = resolve(workdir);
    this.startWatching(root);
    const cacheKey = `${projectId}::${root}`;
    const cachedEntry = this.indexCache.get(cacheKey);
    const dirtySet = this.dirtyPaths.get(root) ?? new Set<string>();
    const now = Date.now();

    // Fast path: in-memory RepoIndex is warm and fs.watch recorded no dirty paths
    if (
      cachedEntry &&
      dirtySet.size === 0 &&
      this.watchers.has(root) &&
      now - cachedEntry.builtAt < 60_000
    ) {
      return cachedEntry.index;
    }

    // Incremental path: only update dirty paths in-place without full 2,500-file rescan
    if (
      cachedEntry &&
      dirtySet.size > 0 &&
      !dirtySet.has('.') &&
      this.watchers.has(root)
    ) {
      const idx = cachedEntry.index;
      for (const dirtyRel of [...dirtySet]) {
        const absPath = join(root, dirtyRel);
        if (!existsSync(absPath)) {
          idx.files.delete(dirtyRel);
          this.contentCache.delete(`${root}::${dirtyRel}`);
          dirtySet.delete(dirtyRel);
          continue;
        }
        try {
          const st = await stat(absPath);
          if (!st.isFile() || st.size > 512 * 1024 || !INDEXABLE_EXTS.has(extname(dirtyRel).toLowerCase())) {
            dirtySet.delete(dirtyRel);
            continue;
          }
          const content = await readFile(absPath, 'utf8');
          const lines = content.split(/\r?\n/);
          const lineCount = lines.length;
          const contentHash = createHash('sha1').update(content).digest('hex');
          const parsed = await this.treeSitter.extractSymbolsAndImports(dirtyRel, content);
          idx.files.set(dirtyRel, {
            relPath: dirtyRel,
            mtimeMs: st.mtimeMs,
            symbols: parsed.symbols,
            imports: parsed.imports,
            lineCount,
          });
          this.contentCache.set(`${root}::${dirtyRel}`, { mtimeMs: st.mtimeMs, lines });
          this.trigramIndex.indexFile(projectId, dirtyRel, content, st.mtimeMs, lineCount);
          if (this.store && parsed.references) {
            this.store.replaceFileSymbolRefs(
              projectId,
              dirtyRel,
              parsed.references.map((r) => ({
                projectId,
                fromFile: dirtyRel,
                fromSymbol: r.fromSymbol,
                toSymbol: r.toSymbol,
                toFile: null,
                refKind: r.refKind,
                line: r.line,
              })),
            );
          }
          this.store?.upsertAstCache({
            projectId,
            filePath: dirtyRel,
            mtimeMs: st.mtimeMs,
            contentHash,
            symbolsJson: JSON.stringify(parsed.symbols),
            importsJson: JSON.stringify(parsed.imports),
            lineCount,
          });
        } catch {
          // Ignore transient read error
        }
        dirtySet.delete(dirtyRel);
      }
      this.rebuildAdjacency(idx);
      cachedEntry.builtAt = now;
      return idx;
    }

    const ignorePrefixes = await loadGitIgnorePrefixes(root);
    const relFiles = await scanIndexableFilesAsync(root, ignorePrefixes);
    const memFiles = cachedEntry?.index.files;
    const cachedRows = !memFiles && this.store ? this.store.getAstCache(projectId) : [];
    const cacheByPath = new Map(cachedRows.map((r) => [r.filePath, r]));
    const files = new Map<string, IndexedFile>();
    const existingSet = new Set(relFiles);

    const CONCURRENCY = 24;
    for (let i = 0; i < relFiles.length; i += CONCURRENCY) {
      const batch = relFiles.slice(i, i + CONCURRENCY);
      const prepared = await Promise.all(
        batch.map(async (relPath) => {
          const absPath = join(root, relPath);
          let st;
          try {
            st = await stat(absPath);
          } catch {
            return null;
          }

          const isDirty = dirtySet.has(relPath) || dirtySet.has('.');
          const memHit = memFiles?.get(relPath);
          if (!isDirty && memHit && Math.abs(memHit.mtimeMs - st.mtimeMs) < 1 && memHit.lineCount > 0) {
            return { kind: 'hit' as const, relPath, entry: memHit };
          }

          const cached = cacheByPath.get(relPath);
          if (
            !isDirty &&
            cached &&
            Math.abs(cached.mtimeMs - st.mtimeMs) < 1 &&
            cached.lineCount > 0
          ) {
            return {
              kind: 'hit' as const,
              relPath,
              entry: {
                relPath,
                mtimeMs: cached.mtimeMs,
                symbols: JSON.parse(cached.symbolsJson) as AstSymbol[],
                imports: JSON.parse(cached.importsJson) as string[],
                lineCount: cached.lineCount,
              },
            };
          }

          let content: string;
          try {
            content = await readFile(absPath, 'utf8');
          } catch {
            return null;
          }

          const lines = content.split(/\r?\n/);
          const lineCount = lines.length;
          const contentHash = createHash('sha1').update(content).digest('hex');
          this.contentCache.set(`${root}::${relPath}`, { mtimeMs: st.mtimeMs, lines });

          if (!isDirty && cached && cached.contentHash === contentHash) {
            const entry: IndexedFile = {
              relPath,
              mtimeMs: st.mtimeMs,
              symbols: JSON.parse(cached.symbolsJson) as AstSymbol[],
              imports: JSON.parse(cached.importsJson) as string[],
              lineCount,
            };
            if (cached.lineCount !== lineCount || Math.abs(cached.mtimeMs - st.mtimeMs) >= 1) {
              this.store?.upsertAstCache({
                projectId,
                filePath: relPath,
                mtimeMs: st.mtimeMs,
                contentHash,
                symbolsJson: cached.symbolsJson,
                importsJson: cached.importsJson,
                lineCount,
              });
            }
            return { kind: 'hit' as const, relPath, entry };
          }

          return {
            kind: 'parse' as const,
            relPath,
            mtimeMs: st.mtimeMs,
            content,
            contentHash,
            lineCount,
          };
        }),
      );

      for (const item of prepared) {
        if (!item) continue;
        if (item.kind === 'hit') {
          files.set(item.relPath, item.entry);
        } else {
          const parsed = await this.treeSitter.extractSymbolsAndImports(
            item.relPath,
            item.content,
          );
          const entry: IndexedFile = {
            relPath: item.relPath,
            mtimeMs: item.mtimeMs,
            symbols: parsed.symbols,
            imports: parsed.imports,
            lineCount: item.lineCount,
          };
          files.set(item.relPath, entry);
          this.trigramIndex.indexFile(
            projectId,
            item.relPath,
            item.content,
            item.mtimeMs,
            item.lineCount,
          );
          if (this.store && parsed.references) {
            this.store.replaceFileSymbolRefs(
              projectId,
              item.relPath,
              parsed.references.map((r) => ({
                projectId,
                fromFile: item.relPath,
                fromSymbol: r.fromSymbol,
                toSymbol: r.toSymbol,
                toFile: null,
                refKind: r.refKind,
                line: r.line,
              })),
            );
          }
          this.store?.upsertAstCache({
            projectId,
            filePath: item.relPath,
            mtimeMs: item.mtimeMs,
            contentHash: item.contentHash,
            symbolsJson: JSON.stringify(parsed.symbols),
            importsJson: JSON.stringify(parsed.imports),
            lineCount: item.lineCount,
          });
        }
        dirtySet.delete(item.relPath);
      }
    }

    dirtySet.delete('.');
    this.store?.deleteAstCacheMissing(projectId, existingSet);
    this.trigramIndex.flushToStore(projectId);

    const builtIndex: RepoIndex = {
      projectId,
      workdir: root,
      files,
      adjacency: new Map(),
      reverseAdj: new Map(),
    };
    this.rebuildAdjacency(builtIndex);
    this.indexCache.set(cacheKey, { index: builtIndex, builtAt: now });
    return builtIndex;
  }

  private rebuildAdjacency(index: RepoIndex): void {
    const existingSet = new Set(index.files.keys());
    let aliasCfg = this.aliasConfigs.get(index.workdir);
    if (!aliasCfg) {
      aliasCfg = loadTsAliasConfig(index.workdir);
      this.aliasConfigs.set(index.workdir, aliasCfg);
    }
    index.adjacency.clear();
    index.reverseAdj.clear();
    for (const rel of existingSet) {
      index.adjacency.set(rel, new Set());
      index.reverseAdj.set(rel, new Set());
    }
    for (const [rel, info] of index.files) {
      for (const imp of info.imports) {
        const target = resolveModuleImport(rel, imp, existingSet, aliasCfg);
        if (target && target !== rel) {
          index.adjacency.get(rel)?.add(target);
          index.reverseAdj.get(target)?.add(rel);
        }
      }
    }
  }

  searchSuggestions(index: RepoIndex, query: string, limit = 20): SearchSuggestion[] {
    const q = query.trim().toLowerCase();
    const out: SearchSuggestion[] = [];

    for (const [relPath, info] of index.files) {
      if (!q || relPath.toLowerCase().includes(q)) {
        out.push({
          kind: 'file',
          label: relPath,
          filePath: relPath,
        });
      }
      for (const sym of info.symbols) {
        if (
          !q ||
          sym.name.toLowerCase().includes(q) ||
          `${relPath}:${sym.name}`.toLowerCase().includes(q)
        ) {
          out.push({
            kind: 'symbol',
            label: `${sym.name} — ${relPath}:${sym.startLine}`,
            filePath: relPath,
            symbolName: sym.name,
            startLine: sym.startLine,
            endLine: sym.endLine,
          });
        }
      }
    }

    return out
      .sort((a, b) => {
        const aExact = a.label.toLowerCase().startsWith(q) ? 0 : 1;
        const bExact = b.label.toLowerCase().startsWith(q) ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        if (a.kind !== b.kind) return a.kind === 'file' ? -1 : 1;
        return a.label.localeCompare(b.label);
      })
      .slice(0, limit);
  }

  findSymbolBodyRange(
    index: RepoIndex,
    filePath: string,
    symbolName: string,
  ): { startLine: number; endLine: number } | null {
    const norm = filePath.replace(/\\/g, '/');
    const file = index.files.get(norm);
    if (!file) return null;
    const match =
      file.symbols.find((s) => s.name === symbolName) ??
      file.symbols.find((s) => s.name.endsWith(`.${symbolName}`)) ??
      file.symbols.find((s) => s.name.toLowerCase().includes(symbolName.toLowerCase()));
    if (!match) return null;
    return { startLine: match.startLine, endLine: match.endLine };
  }
}

export function extractMentionedPathsFromText(
  text: string,
  index: RepoIndex,
): string[] {
  const hits = new Set<string>();
  const tokens = text.match(/[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]+/g) ?? [];
  for (const raw of tokens) {
    const norm = raw
      .replace(/[.,;:!?)'"`]+$/, '')
      .replace(/\\/g, '/')
      .replace(/^\.\//, '');
    if (index.files.has(norm)) {
      hits.add(norm);
      continue;
    }
    for (const rel of index.files.keys()) {
      if (rel.endsWith(`/${norm}`) || (dirname(rel) === '.' && rel === norm)) {
        hits.add(rel);
      }
    }
  }
  return [...hits];
}
