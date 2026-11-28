import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative, resolve } from 'node:path';
import type { DiagnosticIssue } from '../../src/shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TsModule = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TsLanguageService = any;

interface WorkspaceTsService {
  ts: TsModule;
  service: TsLanguageService;
  rootDir: string;
  versions: Map<string, number>;
  contents: Map<string, string>;
  fileNames: Set<string>;
}

const TS_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

function loadTypeScriptForWorkspace(workdir: string): TsModule | null {
  try {
    const pkgPath = join(workdir, 'package.json');
    if (existsSync(pkgPath)) {
      const wsReq = createRequire(pkgPath);
      return wsReq('typescript');
    }
  } catch {
    // Fallback to host typescript
  }
  try {
    const hostReq = createRequire(import.meta.url);
    return hostReq('typescript');
  } catch {
    return null;
  }
}

/**
 * Persistent incremental TypeScript LanguageService daemon.
 * Keeps AST/type-checker state warm in memory across edits so post-edit semantic diagnostics
 * complete in ~30-120ms instead of spawning a cold `tsc --noEmit` process every turn.
 */
export class DiagnosticDaemon {
  private workspaces = new Map<string, WorkspaceTsService>();

  private getOrCreateWorkspace(workdir: string): WorkspaceTsService | null {
    const rootDir = resolve(workdir);
    const existing = this.workspaces.get(rootDir);
    if (existing) return existing;

    const ts = loadTypeScriptForWorkspace(rootDir);
    if (!ts) return null;

    const tsconfigPath =
      ['tsconfig.json', 'tsconfig.web.json', 'tsconfig.node.json', 'jsconfig.json']
        .map((name) => join(rootDir, name))
        .find((p) => existsSync(p)) ?? null;

    let compilerOptions: Record<string, unknown> = {
      allowJs: true,
      checkJs: false,
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.ReactJSX,
    };
    const rootFileNames = new Set<string>();

    if (tsconfigPath) {
      try {
        const cfgFile = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
        if (!cfgFile.error && cfgFile.config) {
          const parsed = ts.parseJsonConfigFileContent(
            cfgFile.config,
            ts.sys,
            dirname(tsconfigPath),
          );
          compilerOptions = { ...parsed.options, noEmit: true, skipLibCheck: true };
          for (const f of parsed.fileNames ?? []) {
            rootFileNames.add(resolve(f));
          }
        }
      } catch {
        // Use safe default compilerOptions
      }
    }

    const versions = new Map<string, number>();
    const contents = new Map<string, string>();

    const host = {
      getScriptFileNames: () => [...rootFileNames],
      getScriptVersion: (fileName: string) => {
        const norm = resolve(fileName);
        return String(versions.get(norm) ?? 1);
      },
      getScriptSnapshot: (fileName: string) => {
        const norm = resolve(fileName);
        let text = contents.get(norm);
        if (text === undefined) {
          if (!existsSync(norm)) return undefined;
          try {
            text = readFileSync(norm, 'utf8');
            contents.set(norm, text);
          } catch {
            return undefined;
          }
        }
        return ts.ScriptSnapshot.fromString(text);
      },
      getCurrentDirectory: () => rootDir,
      getCompilationSettings: () => compilerOptions,
      getDefaultLibFileName: (opts: unknown) => ts.getDefaultLibFilePath(opts),
      fileExists: ts.sys.fileExists,
      readFile: ts.sys.readFile,
      readDirectory: ts.sys.readDirectory,
      directoryExists: ts.sys.directoryExists,
      getDirectories: ts.sys.getDirectories,
    };

    const service = ts.createLanguageService(host, ts.createDocumentRegistry());
    const entry: WorkspaceTsService = {
      ts,
      service,
      rootDir,
      versions,
      contents,
      fileNames: rootFileNames,
    };
    this.workspaces.set(rootDir, entry);
    return entry;
  }

  notifyFileChanged(workdir: string, relOrAbsPath: string, content?: string): void {
    const ext = extname(relOrAbsPath).toLowerCase();
    if (!TS_EXTS.has(ext)) return;
    const ws = this.workspaces.get(resolve(workdir));
    if (!ws) return;

    const abs = resolve(ws.rootDir, relOrAbsPath);
    ws.fileNames.add(abs);
    if (content !== undefined) {
      ws.contents.set(abs, content);
    } else if (existsSync(abs)) {
      try {
        ws.contents.set(abs, readFileSync(abs, 'utf8'));
      } catch {
        ws.contents.delete(abs);
      }
    } else {
      ws.contents.delete(abs);
      ws.fileNames.delete(abs);
    }
    ws.versions.set(abs, (ws.versions.get(abs) ?? 1) + 1);
  }

  checkFiles(
    workdir: string,
    relPaths: string[],
    maxIssues = 18,
  ): { issues: DiagnosticIssue[]; durationMs: number; available: boolean } {
    const t0 = Date.now();
    const tsTargets = relPaths.filter((p) => TS_EXTS.has(extname(p).toLowerCase()));
    if (tsTargets.length === 0) {
      return { issues: [], durationMs: 0, available: true };
    }

    const ws = this.getOrCreateWorkspace(workdir);
    if (!ws) {
      return { issues: [], durationMs: Date.now() - t0, available: false };
    }

    const issues: DiagnosticIssue[] = [];
    for (const rel of tsTargets) {
      const abs = resolve(ws.rootDir, rel);
      if (!existsSync(abs)) continue;
      ws.fileNames.add(abs);
      try {
        const diskText = readFileSync(abs, 'utf8');
        if (ws.contents.get(abs) !== diskText) {
          ws.contents.set(abs, diskText);
          ws.versions.set(abs, (ws.versions.get(abs) ?? 1) + 1);
        }
      } catch {
        continue;
      }

      const rawDiags = [
        ...(ws.service.getSyntacticDiagnostics(abs) ?? []),
        ...(ws.service.getSemanticDiagnostics(abs) ?? []),
      ];

      for (const d of rawDiags) {
        if (issues.length >= maxIssues) break;
        const msg = ws.ts.flattenDiagnosticMessageText(d.messageText, '\n');
        let line = 1;
        let column = 1;
        if (d.file && typeof d.start === 'number') {
          const pos = d.file.getLineAndCharacterOfPosition(d.start);
          line = pos.line + 1;
          column = pos.character + 1;
        }
        issues.push({
          filePath: relative(ws.rootDir, abs).replace(/\\/g, '/'),
          line,
          column,
          severity: d.category === ws.ts.DiagnosticCategory.Warning ? 'warning' : 'error',
          code: d.code,
          message: msg,
          source: 'tsc',
        });
      }
      if (issues.length >= maxIssues) break;
    }

    return {
      issues,
      durationMs: Date.now() - t0,
      available: true,
    };
  }

  disposeWorkspace(workdir: string): void {
    const rootDir = resolve(workdir);
    const ws = this.workspaces.get(rootDir);
    if (ws) {
      try {
        ws.service.dispose?.();
      } catch {
        // Ignore dispose failure
      }
      this.workspaces.delete(rootDir);
    }
  }

  disposeAll(): void {
    for (const rootDir of [...this.workspaces.keys()]) {
      this.disposeWorkspace(rootDir);
    }
  }
}

export function formatDiagnosticIssues(issues: DiagnosticIssue[]): string {
  if (issues.length === 0) return '';
  return issues
    .map(
      (iss) =>
        `${iss.filePath}:${iss.line}:${iss.column} [${iss.source}${iss.code ? ` ${iss.code}` : ''}] ${iss.message}`,
    )
    .join('\n');
}
