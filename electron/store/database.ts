import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import type {
  AppSettings,
  AutomationRule,
  CloudProvider,
  ComposerChip,
  GeneratedImageRecord,
  McpServerCategory,
  McpServerConfig,
  McpToolSummary,
  ProjectEnvironment,
  ProjectRecord,
  QueuedPromptItem,
  StructuredPlan,
  SwarmSession,
  ThreadRecord,
  ThreadStatus,
  TurnRecord,
  UserQuestionPrompt,
} from '../../src/shared/types';
import { DEFAULT_MCP_SERVERS, toDefaultServerConfig } from '../mcp/default-mcps';
import { runMigrations } from './migrations';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  inferenceProvider: 'local',
  toolSystem: 'auto',
  cloudBaseUrls: {},
  localServerUrls: {
    llamacpp: 'http://127.0.0.1:8080/v1',
    lmstudio: 'http://127.0.0.1:1234/v1',
    vllm: 'http://127.0.0.1:8000/v1',
    'custom-local': 'http://127.0.0.1:8080/v1',
  },
  defaultModelByProvider: {},
  hybridRouting: {
    enabled: false,
    scout: { provider: 'local', model: '' },
    main: { provider: 'local', model: '' },
    verify: { provider: 'local', model: '' },
    escalateOnStall: false,
  },
  adaptiveNumCtx: true,
  useDiagnosticDaemon: true,
  useWorktreeIsolation: false,
  ollamaBaseUrl: 'http://127.0.0.1:11434',
  vramScheduleMode: 'stage-batched',
  pinFastToCpu: false,
  theme: 'dark',
  themePreset: 'obsidian',
  accentColor: 'blue',
  customThemes: [],
  activeCustomThemeId: null,
  uiDensity: 'comfortable',
  fontSize: 'md',
  glassIntensity: 'subtle',
  reduceMotion: false,
  codeFont: 'jetbrains',
  messageStyle: 'editorial',
  toolTimelineStyle: 'grouped',
  thinkingDisplay: 'auto',
  showTokenTelemetry: true,
  showSwarmPaneAuto: true,
  sendOnEnter: true,
  defaultMainModel: '',
  defaultFastModel: '',
  defaultEffort: 'medium',
  defaultApprovalPolicy: 'auto',
  defaultShell: 'auto',
  preferredEditor: 'auto',
  notifyOnComplete: true,
  soundOnComplete: true,
  sttEndpointUrl: '',
  sttModel: 'whisper-1',
  showAdvancedDualModel: true,
  webLookupEnabled: true,
  imageGenProvider: 'auto',
  sdCppPath: '',
  sdCppModelPath: '',
  sdCppVaePath: '',
  sdCppExtraArgs: '',
  imageGenLocalUrl: 'http://127.0.0.1:8188',
  ollamaImageModel: 'x/z-image-turbo',
  imageGenDefaultSize: '1024x1024',
  imageGenUnloadOllama: true,
};

export interface RepoFileRow {
  projectId: string;
  fileId: number;
  relPath: string;
  mtimeMs: number;
  contentHash: string;
  lineCount: number;
}

export interface SymbolRefRow {
  projectId: string;
  fromFile: string;
  fromSymbol: string;
  toSymbol: string;
  toFile: string | null;
  refKind: 'import' | 'call' | 'type' | 'extends';
  line: number;
}

export interface AstCacheRow {
  projectId: string;
  filePath: string;
  mtimeMs: number;
  contentHash: string;
  symbolsJson: string;
  importsJson: string;
  lineCount: number;
}

export interface SnapshotRow {
  id: string;
  threadId: string;
  workdir: string;
  manifestJson: string;
  createdAt: number;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export type CreateThreadInput = Omit<
  ThreadRecord,
  | 'id'
  | 'createdAt'
  | 'updatedAt'
  | 'archived'
  | 'interactionMode'
  | 'queuedPrompts'
> & {
  id?: string;
  archived?: boolean;
  interactionMode?: ThreadRecord['interactionMode'];
  queuedPrompts?: QueuedPromptItem[];
};

export class SmolCodeStore {
  readonly db: DatabaseSync;
  readonly baseDir: string;

  constructor(dbPath?: string, options?: { seedDefaults?: boolean }) {
    const resolvedPath =
      dbPath ?? join(homedir(), '.smolcode', 'smolcode.db');
    this.baseDir =
      resolvedPath === ':memory:'
        ? join(homedir(), '.smolcode')
        : dirname(resolvedPath);
    if (resolvedPath !== ':memory:') {
      mkdirSync(this.baseDir, { recursive: true });
    }
    this.db = new DatabaseSync(resolvedPath);
    if (resolvedPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    runMigrations(this.db);
    const shouldSeedDefaults = options?.seedDefaults ?? resolvedPath !== ':memory:';
    if (shouldSeedDefaults) {
      this.seedDefaultMcpServersIfNeeded();
    }
  }

  close(): void {
    this.db.close();
  }

  getSettings(): AppSettings {
    const row = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('app_settings') as { value_json: string } | undefined;
    if (!row) return { ...DEFAULT_APP_SETTINGS };
    return {
      ...DEFAULT_APP_SETTINGS,
      ...safeJsonParse<Partial<AppSettings>>(row.value_json, {}),
    };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const next = { ...this.getSettings(), ...patch };
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run('app_settings', JSON.stringify(next));
    return next;
  }

  listProjects(): ProjectRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM projects ORDER BY created_at ASC')
      .all() as Array<{
      id: string;
      name: string;
      root_path: string;
      collapsed: number;
      created_at: number;
    }>;
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      rootPath: row.root_path,
      collapsed: Boolean(row.collapsed),
      createdAt: row.created_at,
    }));
  }

  getProject(id: string): ProjectRecord | null {
    const row = this.db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .get(id) as
      | {
          id: string;
          name: string;
          root_path: string;
          collapsed: number;
          created_at: number;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      rootPath: row.root_path,
      collapsed: Boolean(row.collapsed),
      createdAt: row.created_at,
    };
  }

  upsertProject(input: { name: string; rootPath: string }): ProjectRecord {
    const existing = this.db
      .prepare('SELECT * FROM projects WHERE root_path = ?')
      .get(input.rootPath) as
      | {
          id: string;
          name: string;
          root_path: string;
          collapsed: number;
          created_at: number;
        }
      | undefined;
    if (existing) {
      return {
        id: existing.id,
        name: existing.name,
        rootPath: existing.root_path,
        collapsed: Boolean(existing.collapsed),
        createdAt: existing.created_at,
      };
    }
    const id = randomUUID();
    const createdAt = Date.now();
    this.db
      .prepare(
        `INSERT INTO projects (id, name, root_path, default_branch, collapsed, created_at)
         VALUES (?, ?, ?, 'local', 0, ?)`,
      )
      .run(id, input.name, input.rootPath, createdAt);
    return {
      id,
      name: input.name,
      rootPath: input.rootPath,
      collapsed: false,
      createdAt,
    };
  }

  setProjectCollapsed(projectId: string, collapsed: boolean): void {
    this.db
      .prepare('UPDATE projects SET collapsed = ? WHERE id = ?')
      .run(collapsed ? 1 : 0, projectId);
  }

  removeProject(projectId: string): void {
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
  }

  private mapThreadRow(row: Record<string, unknown>): ThreadRecord {
    const rawThinking = row.thinking_enabled;
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      title: String(row.title),
      interactionMode: (row.interaction_mode as ThreadRecord['interactionMode']) || 'build',
      mainModel: String(row.main_model),
      fastModel: String(row.fast_model),
      effort: row.effort as ThreadRecord['effort'],
      ...(rawThinking === 0 || rawThinking === 1
        ? { thinkingEnabled: Boolean(rawThinking) }
        : {}),
      approvalPolicy: row.approval_policy as ThreadRecord['approvalPolicy'],
      draftText: String(row.draft_text ?? ''),
      draftChips: safeJsonParse<ComposerChip[]>(
        row.draft_chips_json as string | undefined,
        [],
      ),
      queuedPrompts: safeJsonParse<QueuedPromptItem[]>(
        row.queued_prompts_json as string | undefined,
        [],
      ),
      status: row.status as ThreadStatus,
      unread: Boolean(row.unread),
      pinned: Boolean(row.pinned),
      archived: Boolean(row.archived),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  listThreads(projectId?: string): ThreadRecord[] {
    const rows = projectId
      ? (this.db
          .prepare(
            'SELECT * FROM threads WHERE project_id = ? ORDER BY pinned DESC, updated_at DESC',
          )
          .all(projectId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM threads ORDER BY pinned DESC, updated_at DESC')
          .all() as Array<Record<string, unknown>>);
    return rows.map((row) => this.mapThreadRow(row));
  }

  getThread(threadId: string): ThreadRecord | null {
    const row = this.db
      .prepare('SELECT * FROM threads WHERE id = ?')
      .get(threadId) as Record<string, unknown> | undefined;
    return row ? this.mapThreadRow(row) : null;
  }

  createThread(input: CreateThreadInput): ThreadRecord {
    const id = input.id ?? randomUUID();
    const now = Date.now();
    const interactionMode = input.interactionMode ?? 'build';
    const queuedPrompts = input.queuedPrompts ?? [];
    const archived = Boolean(input.archived);
    const thinkingParam =
      input.thinkingEnabled === undefined ? null : input.thinkingEnabled ? 1 : 0;
    this.db
      .prepare(
        `INSERT INTO threads (
          id, project_id, title, mode, interaction_mode, worktree_path, worktree_branch, base_branch,
          main_model, fast_model, effort, thinking_enabled, approval_policy, draft_text, draft_chips_json,
          queued_prompts_json, status, unread, pinned, archived, created_at, updated_at
        ) VALUES (?, ?, ?, 'local', ?, NULL, NULL, 'local', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.projectId,
        input.title,
        interactionMode,
        input.mainModel,
        input.fastModel,
        input.effort,
        thinkingParam,
        input.approvalPolicy,
        input.draftText,
        JSON.stringify(input.draftChips ?? []),
        JSON.stringify(queuedPrompts),
        input.status,
        input.unread ? 1 : 0,
        input.pinned ? 1 : 0,
        archived ? 1 : 0,
        now,
        now,
      );
    return {
      ...input,
      id,
      interactionMode,
      queuedPrompts,
      archived,
      createdAt: now,
      updatedAt: now,
    };
  }

  updateThread(threadId: string, patch: Partial<ThreadRecord>): ThreadRecord {
    const current = this.getThread(threadId);
    if (!current) {
      throw new Error(`Thread not found: ${threadId}`);
    }
    const next: ThreadRecord = {
      ...current,
      ...patch,
      updatedAt: Date.now(),
    };
    const thinkingParam =
      next.thinkingEnabled === undefined ? null : next.thinkingEnabled ? 1 : 0;
    this.db
      .prepare(
        `UPDATE threads SET
          title = ?, interaction_mode = ?,
          main_model = ?, fast_model = ?, effort = ?, thinking_enabled = ?, approval_policy = ?,
          draft_text = ?, draft_chips_json = ?, queued_prompts_json = ?,
          status = ?, unread = ?, pinned = ?, archived = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.title,
        next.interactionMode,
        next.mainModel,
        next.fastModel,
        next.effort,
        thinkingParam,
        next.approvalPolicy,
        next.draftText,
        JSON.stringify(next.draftChips ?? []),
        JSON.stringify(next.queuedPrompts ?? []),
        next.status,
        next.unread ? 1 : 0,
        next.pinned ? 1 : 0,
        next.archived ? 1 : 0,
        next.updatedAt,
        threadId,
      );
    return next;
  }

  deleteThread(threadId: string): void {
    this.db.prepare('DELETE FROM threads WHERE id = ?').run(threadId);
  }

  private mapTurnRow(row: Record<string, unknown>): TurnRecord {
    return {
      id: String(row.id),
      threadId: String(row.thread_id),
      role: row.role as TurnRecord['role'],
      content: String(row.content),
      chips: safeJsonParse(row.chips_json as string | undefined, undefined),
      thinking: (row.thinking as string | null) ?? undefined,
      toolCalls: safeJsonParse(row.tool_calls_json as string | undefined, undefined),
      plan: safeJsonParse<StructuredPlan | undefined>(
        row.plan_json as string | undefined,
        undefined,
      ),
      questionPrompt: safeJsonParse<UserQuestionPrompt | undefined>(
        row.question_json as string | undefined,
        undefined,
      ),
      ledger: safeJsonParse(row.ledger_json as string | undefined, undefined),
      telemetry: safeJsonParse(row.telemetry_json as string | undefined, undefined),
      generatedImages: safeJsonParse<GeneratedImageRecord[] | undefined>(
        row.generated_images_json as string | undefined,
        undefined,
      ),
      swarm: safeJsonParse<SwarmSession | undefined>(
        row.swarm_json as string | undefined,
        undefined,
      ),
      snapshotId: (row.snapshot_id as string | null) ?? null,
      createdAt: Number(row.created_at),
    };
  }

  listTurns(threadId: string): TurnRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM turns WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(threadId) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapTurnRow(row));
  }

  insertTurn(turn: TurnRecord): TurnRecord {
    this.db
      .prepare(
        `INSERT INTO turns (
          id, thread_id, role, content, chips_json, thinking,
          tool_calls_json, plan_json, question_json, ledger_json, telemetry_json, generated_images_json, swarm_json, snapshot_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        turn.id,
        turn.threadId,
        turn.role,
        turn.content,
        turn.chips ? JSON.stringify(turn.chips) : null,
        turn.thinking ?? null,
        turn.toolCalls ? JSON.stringify(turn.toolCalls) : null,
        turn.plan ? JSON.stringify(turn.plan) : null,
        turn.questionPrompt ? JSON.stringify(turn.questionPrompt) : null,
        turn.ledger ? JSON.stringify(turn.ledger) : null,
        turn.telemetry ? JSON.stringify(turn.telemetry) : null,
        turn.generatedImages ? JSON.stringify(turn.generatedImages) : null,
        turn.swarm ? JSON.stringify(turn.swarm) : null,
        turn.snapshotId ?? null,
        turn.createdAt,
      );
    this.db
      .prepare('UPDATE threads SET updated_at = ? WHERE id = ?')
      .run(Date.now(), turn.threadId);
    return turn;
  }

  updateTurn(turnId: string, patch: Partial<TurnRecord>): void {
    const row = this.db
      .prepare('SELECT * FROM turns WHERE id = ?')
      .get(turnId) as Record<string, unknown> | undefined;
    if (!row) return;
    const current = this.mapTurnRow(row);
    const next: TurnRecord = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE turns SET
          content = ?, thinking = ?, tool_calls_json = ?,
          plan_json = ?, question_json = ?,
          ledger_json = ?, telemetry_json = ?, generated_images_json = ?, swarm_json = ?, snapshot_id = ?
         WHERE id = ?`,
      )
      .run(
        next.content,
        next.thinking ?? null,
        next.toolCalls ? JSON.stringify(next.toolCalls) : null,
        next.plan ? JSON.stringify(next.plan) : null,
        next.questionPrompt ? JSON.stringify(next.questionPrompt) : null,
        next.ledger ? JSON.stringify(next.ledger) : null,
        next.telemetry ? JSON.stringify(next.telemetry) : null,
        next.generatedImages ? JSON.stringify(next.generatedImages) : null,
        next.swarm ? JSON.stringify(next.swarm) : null,
        next.snapshotId ?? null,
        turnId,
      );
  }

  deleteTurnsAfter(threadId: string, targetTurnId: string): void {
    const turns = this.listTurns(threadId);
    const idx = turns.findIndex((t) => t.id === targetTurnId);
    if (idx === -1) return;
    const toDelete = turns.slice(idx);
    const stmt = this.db.prepare('DELETE FROM turns WHERE id = ?');
    for (const turn of toDelete) {
      stmt.run(turn.id);
    }
  }

  replaceTurnsWithCompactSummary(threadId: string, summaryTurn: TurnRecord): void {
    this.db.exec('BEGIN;');
    try {
      this.db.prepare('DELETE FROM turns WHERE thread_id = ?').run(threadId);
      this.insertTurn(summaryTurn);
      this.db.exec('COMMIT;');
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
  }

  saveSnapshot(row: SnapshotRow): void {
    this.db
      .prepare(
        `INSERT INTO snapshots (id, thread_id, workdir, manifest_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(row.id, row.threadId, row.workdir, row.manifestJson, row.createdAt);
  }

  getSnapshot(snapshotId: string): SnapshotRow | null {
    const row = this.db
      .prepare('SELECT * FROM snapshots WHERE id = ?')
      .get(snapshotId) as
      | {
          id: string;
          thread_id: string;
          workdir: string;
          manifest_json: string;
          created_at: number;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      threadId: row.thread_id,
      workdir: row.workdir,
      manifestJson: row.manifest_json,
      createdAt: row.created_at,
    };
  }

  getAstCache(projectId: string): AstCacheRow[] {
    const rows = this.db
      .prepare('SELECT * FROM ast_cache WHERE project_id = ?')
      .all(projectId) as Array<{
      project_id: string;
      file_path: string;
      mtime_ms: number;
      content_hash: string;
      symbols_json: string;
      imports_json: string;
      line_count?: number;
    }>;
    return rows.map((row) => ({
      projectId: row.project_id,
      filePath: row.file_path,
      mtimeMs: row.mtime_ms,
      contentHash: row.content_hash,
      symbolsJson: row.symbols_json,
      importsJson: row.imports_json,
      lineCount: Number(row.line_count ?? 0),
    }));
  }

  upsertAstCache(row: AstCacheRow): void {
    this.db
      .prepare(
        `INSERT INTO ast_cache (project_id, file_path, mtime_ms, content_hash, symbols_json, imports_json, line_count)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, file_path) DO UPDATE SET
           mtime_ms = excluded.mtime_ms,
           content_hash = excluded.content_hash,
           symbols_json = excluded.symbols_json,
           imports_json = excluded.imports_json,
           line_count = excluded.line_count`,
      )
      .run(
        row.projectId,
        row.filePath,
        row.mtimeMs,
        row.contentHash,
        row.symbolsJson,
        row.importsJson,
        row.lineCount,
      );
  }

  deleteAstCacheMissing(projectId: string, existingFiles: Set<string>): void {
    const rows = this.db
      .prepare('SELECT file_path FROM ast_cache WHERE project_id = ?')
      .all(projectId) as Array<{ file_path: string }>;
    const del = this.db.prepare(
      'DELETE FROM ast_cache WHERE project_id = ? AND file_path = ?',
    );
    for (const row of rows) {
      if (!existingFiles.has(row.file_path)) {
        del.run(projectId, row.file_path);
      }
    }
  }

  listAutomations(projectId?: string): AutomationRule[] {
    const rows = projectId
      ? (this.db
          .prepare('SELECT * FROM automations WHERE project_id = ? ORDER BY name ASC')
          .all(projectId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM automations ORDER BY name ASC')
          .all() as Array<Record<string, unknown>>);
    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      name: String(row.name),
      prompt: String(row.prompt),
      cronExpr: String(row.cron_expr),
      enabled: Boolean(row.enabled),
      lastRunAt: (row.last_run_at as number | null) ?? null,
      lastStatus: row.last_status as AutomationRule['lastStatus'],
      lastThreadId: (row.last_thread_id as string | null) ?? null,
    }));
  }

  saveAutomation(
    rule: Partial<AutomationRule> & { projectId: string },
  ): AutomationRule {
    const existing = rule.id
      ? this.listAutomations(rule.projectId).find((a) => a.id === rule.id)
      : undefined;
    const next: AutomationRule = {
      id: existing?.id ?? rule.id ?? randomUUID(),
      projectId: rule.projectId,
      name: rule.name ?? existing?.name ?? 'Untitled automation',
      prompt: rule.prompt ?? existing?.prompt ?? '',
      cronExpr: rule.cronExpr ?? existing?.cronExpr ?? '0 * * * *',
      enabled: rule.enabled ?? existing?.enabled ?? true,
      lastRunAt: rule.lastRunAt ?? existing?.lastRunAt ?? null,
      lastStatus: rule.lastStatus ?? existing?.lastStatus ?? 'idle',
      lastThreadId: rule.lastThreadId ?? existing?.lastThreadId ?? null,
    };
    this.db
      .prepare(
        `INSERT INTO automations (
          id, project_id, name, prompt, cron_expr, mode, enabled, last_run_at, last_status, last_thread_id
        ) VALUES (?, ?, ?, ?, ?, 'local', ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          prompt = excluded.prompt,
          cron_expr = excluded.cron_expr,
          mode = 'local',
          enabled = excluded.enabled,
          last_run_at = excluded.last_run_at,
          last_status = excluded.last_status,
          last_thread_id = excluded.last_thread_id`,
      )
      .run(
        next.id,
        next.projectId,
        next.name,
        next.prompt,
        next.cronExpr,
        next.enabled ? 1 : 0,
        next.lastRunAt,
        next.lastStatus,
        next.lastThreadId,
      );
    return next;
  }

  deleteAutomation(id: string): void {
    this.db.prepare('DELETE FROM automations WHERE id = ?').run(id);
  }

  getProjectEnvironment(projectId: string): ProjectEnvironment {
    const row = this.db
      .prepare('SELECT * FROM project_environments WHERE project_id = ?')
      .get(projectId) as
      | {
          project_id: string;
          setup_script: string;
          env_vars_json: string;
        }
      | undefined;
    if (!row) {
      return {
        projectId,
        setupScript: '',
        envVarsJson: '{}',
      };
    }
    return {
      projectId: row.project_id,
      setupScript: row.setup_script,
      envVarsJson: row.env_vars_json,
    };
  }

  saveProjectEnvironment(env: ProjectEnvironment): ProjectEnvironment {
    this.db
      .prepare(
        `INSERT INTO project_environments (project_id, setup_script, env_vars_json, auto_run_on_worktree)
         VALUES (?, ?, ?, 0)
         ON CONFLICT(project_id) DO UPDATE SET
           setup_script = excluded.setup_script,
           env_vars_json = excluded.env_vars_json`,
      )
      .run(env.projectId, env.setupScript, env.envVarsJson || '{}');
    return env;
  }

  listMcpServers(): McpServerConfig[] {
    const rows = this.db
      .prepare('SELECT * FROM mcp_servers ORDER BY is_default DESC, name ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      transport: (row.transport as McpServerConfig['transport']) || 'stdio',
      command: (row.command as string | null) ?? undefined,
      args: safeJsonParse<string[]>(row.args_json as string | undefined, []),
      url: (row.url as string | null) ?? undefined,
      env: safeJsonParse<Record<string, string>>(row.env_json as string | undefined, {}),
      enabled: Boolean(row.enabled),
      lastStatus: (row.last_status as McpServerConfig['lastStatus']) || 'idle',
      lastError: (row.last_error as string | null) ?? undefined,
      tools: safeJsonParse<McpToolSummary[]>(row.tools_json as string | undefined, []),
      description: (row.description as string | null) ?? undefined,
      setupHint: (row.setup_hint as string | null) ?? undefined,
      category: (row.category as McpServerCategory | null) ?? undefined,
      isDefault: Boolean(row.is_default),
      sourcePath: (row.source_path as string | null) ?? undefined,
    }));
  }

  saveMcpServer(server: Partial<McpServerConfig> & { name: string }): McpServerConfig {
    const all = this.listMcpServers();
    const existing = server.id
      ? all.find((s) => s.id === server.id)
      : all.find((s) => s.name === server.name);
    const next: McpServerConfig = {
      id: existing?.id ?? server.id ?? randomUUID(),
      name: server.name.trim(),
      transport: server.transport ?? existing?.transport ?? 'stdio',
      command: server.command !== undefined ? server.command : existing?.command,
      args: server.args !== undefined ? server.args : existing?.args ?? [],
      url: server.url !== undefined ? server.url : existing?.url,
      env: server.env !== undefined ? server.env : existing?.env ?? {},
      enabled: server.enabled ?? existing?.enabled ?? true,
      lastStatus: server.lastStatus ?? existing?.lastStatus ?? 'idle',
      lastError: 'lastError' in server ? server.lastError : existing?.lastError,
      tools: server.tools !== undefined ? server.tools : existing?.tools ?? [],
      description:
        server.description !== undefined ? server.description : existing?.description,
      setupHint: server.setupHint !== undefined ? server.setupHint : existing?.setupHint,
      category: server.category !== undefined ? server.category : existing?.category,
      isDefault: server.isDefault !== undefined ? server.isDefault : existing?.isDefault,
      sourcePath: server.sourcePath !== undefined ? server.sourcePath : existing?.sourcePath,
    };
    this.db
      .prepare(
        `INSERT INTO mcp_servers (
          id, name, transport, command, args_json, url, env_json, enabled, last_status, last_error, tools_json,
          description, setup_hint, category, is_default, source_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          transport = excluded.transport,
          command = excluded.command,
          args_json = excluded.args_json,
          url = excluded.url,
          env_json = excluded.env_json,
          enabled = excluded.enabled,
          last_status = excluded.last_status,
          last_error = excluded.last_error,
          tools_json = excluded.tools_json,
          description = excluded.description,
          setup_hint = excluded.setup_hint,
          category = excluded.category,
          is_default = excluded.is_default,
          source_path = excluded.source_path`,
      )
      .run(
        next.id,
        next.name,
        next.transport,
        next.command ?? null,
        JSON.stringify(next.args ?? []),
        next.url ?? null,
        JSON.stringify(next.env ?? {}),
        next.enabled ? 1 : 0,
        next.lastStatus ?? 'idle',
        next.lastError ?? null,
        JSON.stringify(next.tools ?? []),
        next.description ?? null,
        next.setupHint ?? null,
        next.category ?? null,
        next.isDefault ? 1 : 0,
        next.sourcePath ?? null,
        Date.now(),
      );
    return next;
  }

  deleteMcpServer(id: string): void {
    this.db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(id);
  }

  seedDefaultMcpServersIfNeeded(): void {
    const seeded = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('mcp_defaults_seeded_v1') as { value_json: string } | undefined;
    if (seeded) return;

    const existingNames = new Set(
      this.listMcpServers().map((s) => s.name.toLowerCase()),
    );
    for (const tpl of DEFAULT_MCP_SERVERS) {
      if (existingNames.has(tpl.name.toLowerCase())) continue;
      this.saveMcpServer(toDefaultServerConfig(tpl));
    }
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run('mcp_defaults_seeded_v1', JSON.stringify(true));
  }

  restoreDefaultMcpServers(): McpServerConfig[] {
    const existing = this.listMcpServers();
    const existingByName = new Set(existing.map((s) => s.name.toLowerCase()));
    const existingById = new Set(existing.map((s) => s.id));
    for (const tpl of DEFAULT_MCP_SERVERS) {
      if (existingById.has(tpl.id) || existingByName.has(tpl.name.toLowerCase())) {
        continue;
      }
      this.saveMcpServer(toDefaultServerConfig(tpl));
    }
    return this.listMcpServers();
  }

  getProviderSecret(
    provider: CloudProvider,
  ): { provider: CloudProvider; encryptedKey: string; maskedHint: string; updatedAt: number } | null {
    const row = this.db
      .prepare('SELECT provider, encrypted_key, masked_hint, updated_at FROM provider_secrets WHERE provider = ?')
      .get(provider) as
      | { provider: string; encrypted_key: string; masked_hint: string; updated_at: number }
      | undefined;
    if (!row) return null;
    return {
      provider: row.provider as CloudProvider,
      encryptedKey: row.encrypted_key,
      maskedHint: row.masked_hint,
      updatedAt: row.updated_at,
    };
  }

  upsertProviderSecret(
    provider: CloudProvider,
    encryptedKey: string,
    maskedHint: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO provider_secrets (provider, encrypted_key, masked_hint, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(provider) DO UPDATE SET
           encrypted_key = excluded.encrypted_key,
           masked_hint = excluded.masked_hint,
           updated_at = excluded.updated_at`,
      )
      .run(provider, encryptedKey, maskedHint, Date.now());
  }

  deleteProviderSecret(provider: CloudProvider): void {
    this.db.prepare('DELETE FROM provider_secrets WHERE provider = ?').run(provider);
  }

  listProviderSecretMeta(): Array<{ provider: CloudProvider; maskedHint: string; updatedAt: number }> {
    const rows = this.db
      .prepare('SELECT provider, masked_hint, updated_at FROM provider_secrets')
      .all() as Array<{ provider: string; masked_hint: string; updated_at: number }>;
    return rows.map((r) => ({
      provider: r.provider as CloudProvider,
      maskedHint: r.masked_hint,
      updatedAt: r.updated_at,
    }));
  }

  listRepoFiles(projectId: string): RepoFileRow[] {
    const rows = this.db
      .prepare('SELECT * FROM repo_files WHERE project_id = ? ORDER BY file_id ASC')
      .all(projectId) as Array<{
      project_id: string;
      file_id: number;
      rel_path: string;
      mtime_ms: number;
      content_hash: string;
      line_count: number;
    }>;
    return rows.map((r) => ({
      projectId: r.project_id,
      fileId: r.file_id,
      relPath: r.rel_path,
      mtimeMs: r.mtime_ms,
      contentHash: r.content_hash,
      lineCount: r.line_count,
    }));
  }

  upsertRepoFilesBatch(rows: RepoFileRow[]): void {
    if (rows.length === 0) return;
    const stmt = this.db.prepare(
      `INSERT INTO repo_files (project_id, file_id, rel_path, mtime_ms, content_hash, line_count)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, rel_path) DO UPDATE SET
         file_id = excluded.file_id,
         mtime_ms = excluded.mtime_ms,
         content_hash = excluded.content_hash,
         line_count = excluded.line_count`,
    );
    this.db.exec('BEGIN;');
    try {
      for (const r of rows) {
        stmt.run(r.projectId, r.fileId, r.relPath, r.mtimeMs, r.contentHash, r.lineCount);
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  deleteRepoFiles(projectId: string, relPaths: string[]): void {
    if (relPaths.length === 0) return;
    const stmt = this.db.prepare('DELETE FROM repo_files WHERE project_id = ? AND rel_path = ?');
    this.db.exec('BEGIN;');
    try {
      for (const rel of relPaths) {
        stmt.run(projectId, rel);
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  getTrigramPostings(projectId: string, trigrams: string[]): Map<string, number[]> {
    const out = new Map<string, number[]>();
    if (trigrams.length === 0) return out;
    const stmt = this.db.prepare(
      'SELECT file_ids_json FROM repo_trigrams WHERE project_id = ? AND trigram = ?',
    );
    for (const tri of trigrams) {
      const row = stmt.get(projectId, tri) as { file_ids_json: string } | undefined;
      if (row) {
        out.set(tri, safeJsonParse<number[]>(row.file_ids_json, []));
      }
    }
    return out;
  }

  replaceProjectTrigrams(projectId: string, postings: Map<string, number[]>): void {
    this.db.exec('BEGIN;');
    try {
      this.db.prepare('DELETE FROM repo_trigrams WHERE project_id = ?').run(projectId);
      const stmt = this.db.prepare(
        `INSERT INTO repo_trigrams (project_id, trigram, file_ids_json)
         VALUES (?, ?, ?)
         ON CONFLICT(project_id, trigram) DO UPDATE SET
           file_ids_json = excluded.file_ids_json`,
      );
      for (const [tri, ids] of postings) {
        stmt.run(projectId, tri, JSON.stringify(ids));
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  replaceFileSymbolRefs(projectId: string, fromFile: string, refs: SymbolRefRow[]): void {
    this.db.exec('BEGIN;');
    try {
      this.db
        .prepare('DELETE FROM symbol_refs WHERE project_id = ? AND from_file = ?')
        .run(projectId, fromFile);
      const stmt = this.db.prepare(
        `INSERT INTO symbol_refs (project_id, from_file, from_symbol, to_symbol, to_file, ref_kind, line)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const ref of refs) {
        stmt.run(
          projectId,
          ref.fromFile,
          ref.fromSymbol,
          ref.toSymbol,
          ref.toFile,
          ref.refKind,
          ref.line,
        );
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  querySymbolRefsTo(projectId: string, symbolName: string, limit = 25): SymbolRefRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM symbol_refs
         WHERE project_id = ? AND to_symbol = ?
         LIMIT ?`,
      )
      .all(projectId, symbolName, limit) as Array<{
      project_id: string;
      from_file: string;
      from_symbol: string;
      to_symbol: string;
      to_file: string | null;
      ref_kind: SymbolRefRow['refKind'];
      line: number;
    }>;
    return rows.map((r) => ({
      projectId: r.project_id,
      fromFile: r.from_file,
      fromSymbol: r.from_symbol,
      toSymbol: r.to_symbol,
      toFile: r.to_file,
      refKind: r.ref_kind,
      line: r.line,
    }));
  }

  querySymbolRefsFrom(projectId: string, fromFile: string, limit = 40): SymbolRefRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM symbol_refs
         WHERE project_id = ? AND from_file = ?
         LIMIT ?`,
      )
      .all(projectId, fromFile, limit) as Array<{
      project_id: string;
      from_file: string;
      from_symbol: string;
      to_symbol: string;
      to_file: string | null;
      ref_kind: SymbolRefRow['refKind'];
      line: number;
    }>;
    return rows.map((r) => ({
      projectId: r.project_id,
      fromFile: r.from_file,
      fromSymbol: r.from_symbol,
      toSymbol: r.to_symbol,
      toFile: r.to_file,
      refKind: r.ref_kind,
      line: r.line,
    }));
  }
}
