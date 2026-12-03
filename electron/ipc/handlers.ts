import { clipboard, ClipboardItem, dialog, ipcMain, nativeImage, nativeTheme, Notification, shell, type BrowserWindow, type Rectangle } from 'electron';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { resolveActiveCustomTheme, resolveWindowMaterial } from '../../src/shared/theme-presets';
import { resolveInsideWorkdir } from '../tools/fs-tools';
import { openTargetInEditor } from '../tools/open-in-editor';
import {
  getGitFileDiffContents,
  getGitRepoSummary,
  listDirectoryEntries,
  readWorkspaceFileSafe,
  revertGitFileChanges,
  stageOrUnstageGitFile,
  writeWorkspaceFileSafe,
} from '../tools/workspace-inspector';
import {
  detectLocalImageBackends,
  downloadImageModelPreset,
  getGeneratedImagesRoot,
} from '../tools/image-gen';
import type {
  AppSettings,
  ApprovalDecision,
  ApprovalPolicy,
  AutomationRule,
  CloudProvider,
  ComposerChip,
  EffortLevel,
  ImageModelPresetId,
  InferenceProvider,
  InteractionMode,
  McpServerConfig,
  PreferredEditor,
  ProjectEnvironment,
  ScaffoldMcpInput,
  ThreadRecord,
} from '../../src/shared/types';
import type { AutomationRunner } from '../agent/automation-runner';
import type { AgentOrchestrator } from '../agent/orchestrator';
import type { InferenceRouter } from '../inference/router';
import type { McpManager } from '../mcp/mcp-manager';
import { scaffoldLocalMcpServer } from '../mcp/mcp-scaffolder';
import type { OllamaClient } from '../ollama/client';
import type { VramScheduler } from '../ollama/vram-scheduler';
import type { SmolCodeStore } from '../store/database';
import type { SnapshotManager } from '../store/snapshots';
import { UndoService } from '../store/undo-service';
import type { PtyManager } from '../terminal/pty-manager';
import {
  deleteSkillFile,
  discoverSkills,
  readSkillResource,
  saveSkillFile,
} from '../tools/agents-skills';

export function registerIpcHandlers(deps: {
  getWindow: () => BrowserWindow | null;
  store: SmolCodeStore;
  snapshots: SnapshotManager;
  ollama: OllamaClient;
  router?: InferenceRouter;
  scheduler: VramScheduler;
  orchestrator: AgentOrchestrator;
  automations: AutomationRunner;
  ptyManager: PtyManager;
  mcp: McpManager;
}): void {
  const {
    getWindow,
    store,
    snapshots,
    ollama,
    router,
    scheduler,
    orchestrator,
    automations,
    ptyManager,
    mcp,
  } = deps;

  let savedNormalBounds: Rectangle | null = null;
  let isMini = false;
  const undoService = new UndoService(store, snapshots);

  const resolveThreadWorkdir = (threadId: string): {
    thread: ThreadRecord;
    projectRoot: string;
    workdir: string;
  } => {
    const thread = store.getThread(threadId);
    if (!thread) throw new Error(`Thread not found: ${threadId}`);
    const project = store.getProject(thread.projectId);
    if (!project) throw new Error(`Project not found: ${thread.projectId}`);
    return { thread, projectRoot: project.rootPath, workdir: project.rootPath };
  };

  orchestrator.subscribe((ev) => {
    getWindow()?.webContents.send('smolcode:agent-event', ev);
  });

  ipcMain.handle('smolcode:get-settings', () => store.getSettings());
  ipcMain.handle('smolcode:update-settings', (_e, patch: Partial<AppSettings>) => {
    const prev = store.getSettings();
    const next = store.updateSettings(patch);
    if (patch.ollamaBaseUrl) {
      ollama.setBaseUrl(patch.ollamaBaseUrl);
    }
    if (
      patch.inferenceProvider !== undefined &&
      patch.inferenceProvider !== prev.inferenceProvider
    ) {
      router?.clearModelCache();
    }
    if (patch.cloudBaseUrls !== undefined) {
      router?.clearModelCache();
    }
    if (
      patch.theme !== undefined ||
      patch.themePreset !== undefined ||
      patch.glassIntensity !== undefined ||
      patch.activeCustomThemeId !== undefined ||
      patch.customThemes !== undefined
    ) {
      const win = getWindow();
      const activeCustomTheme = resolveActiveCustomTheme(
        next.activeCustomThemeId,
        next.customThemes,
      );
      nativeTheme.themeSource = activeCustomTheme ? activeCustomTheme.base : next.theme;
      const windowMat = resolveWindowMaterial(
        next.theme,
        next.themePreset,
        next.glassIntensity,
        nativeTheme.shouldUseDarkColors,
        activeCustomTheme,
      );
      if (process.platform === 'win32') {
        win?.setBackgroundMaterial?.(windowMat.useAcrylic ? 'acrylic' : 'none');
      }
      win?.setBackgroundColor?.(windowMat.backgroundColor);
      win?.setTitleBarOverlay?.({
        color: windowMat.overlayColor,
        symbolColor: windowMat.symbolColor,
        height: 38,
      });
    }
    return next;
  });

  ipcMain.handle('smolcode:list-ollama-models', () => orchestrator.refreshModelCatalog());
  ipcMain.handle('smolcode:get-provider-statuses', () =>
    router ? router.getProviderStatuses() : [],
  );
  ipcMain.handle(
    'smolcode:set-provider-api-key',
    (_e, provider: CloudProvider, apiKey: string) => {
      if (!router) throw new Error('InferenceRouter unavailable');
      return router.setProviderApiKey(provider, apiKey);
    },
  );
  ipcMain.handle('smolcode:clear-provider-api-key', (_e, provider: CloudProvider) => {
    if (!router) throw new Error('InferenceRouter unavailable');
    return router.clearProviderApiKey(provider);
  });
  ipcMain.handle('smolcode:fetch-provider-models', (_e, provider?: InferenceProvider) =>
    orchestrator.fetchProviderModels(provider),
  );
  ipcMain.handle('smolcode:get-vram-status', () => scheduler.probeVram());

  ipcMain.handle(
    'smolcode:open-in-editor',
    (_e, targetPath: string, editor: PreferredEditor) =>
      openTargetInEditor({
        targetPath,
        editor,
        defaultShell: store.getSettings().defaultShell,
        shell,
      }),
  );

  ipcMain.handle('smolcode:toggle-mini-window', (_e, mini: boolean) => {
    const win = getWindow();
    if (!win) return false;
    if (mini && !isMini) {
      savedNormalBounds = win.getBounds();
      win.setAlwaysOnTop(true);
      win.setSize(440, 680);
      isMini = true;
    } else if (!mini && isMini) {
      win.setAlwaysOnTop(false);
      if (savedNormalBounds) {
        win.setBounds(savedNormalBounds);
      } else {
        win.setSize(1440, 920);
      }
      isMini = false;
    }
    return isMini;
  });

  ipcMain.handle(
    'smolcode:show-desktop-notification',
    (_e, title: string, body: string) => {
      if (Notification.isSupported()) {
        new Notification({ title, body }).show();
      }
    },
  );

  ipcMain.handle(
    'smolcode:transcribe-audio',
    async (_e, audioBase64: string, mimeType: string) => {
      const settings = store.getSettings();
      if (!settings.sttEndpointUrl.trim()) {
        return {
          ok: false,
          error: 'No Whisper / STT endpoint configured in Settings → Notifications & Voice.',
        };
      }
      try {
        const buffer = Buffer.from(audioBase64, 'base64');
        const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm';
        const form = new FormData();
        form.append('file', new Blob([buffer], { type: mimeType || 'audio/webm' }), `audio.${ext}`);
        form.append('model', settings.sttModel || 'whisper-1');

        const resp = await fetch(settings.sttEndpointUrl.trim(), {
          method: 'POST',
          body: form,
        });
        if (!resp.ok) {
          return { ok: false, error: `STT server returned HTTP ${resp.status}` };
        }
        const json = (await resp.json()) as { text?: string };
        return { ok: true, text: (json.text ?? '').trim() };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  ipcMain.handle('smolcode:list-projects', () => store.listProjects());
  ipcMain.handle('smolcode:pick-project-folder', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win ?? undefined!, {
      properties: ['openDirectory'],
      title: 'Open Project Folder',
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const rootPath = res.filePaths[0];
    return store.upsertProject({
      name: basename(rootPath),
      rootPath,
    });
  });

  ipcMain.handle('smolcode:add-project', (_e, rootPath: string) =>
    store.upsertProject({
      name: basename(rootPath),
      rootPath,
    }),
  );

  ipcMain.handle('smolcode:remove-project', (_e, projectId: string) => {
    store.removeProject(projectId);
  });

  ipcMain.handle(
    'smolcode:set-project-collapsed',
    (_e, projectId: string, collapsed: boolean) => {
      store.setProjectCollapsed(projectId, collapsed);
    },
  );

  ipcMain.handle('smolcode:list-threads', (_e, projectId?: string) =>
    store.listThreads(projectId),
  );

  ipcMain.handle(
    'smolcode:create-thread',
    (
      _e,
      input: {
        projectId: string;
        interactionMode?: InteractionMode;
        mainModel?: string;
        fastModel?: string;
        effort?: EffortLevel;
        thinkingEnabled?: boolean;
        approvalPolicy?: ApprovalPolicy;
      },
    ) => {
      const project = store.getProject(input.projectId);
      if (!project) throw new Error(`Project not found: ${input.projectId}`);
      const settings = store.getSettings();
      const threadId = crypto.randomUUID();
      const providerDefault =
        settings.defaultModelByProvider?.[settings.inferenceProvider ?? 'local'] ||
        settings.defaultMainModel;

      return store.createThread({
        id: threadId,
        projectId: project.id,
        title: 'New thread',
        interactionMode: input.interactionMode ?? 'build',
        mainModel: input.mainModel ?? providerDefault,
        fastModel: input.fastModel ?? settings.defaultFastModel,
        effort: input.effort ?? settings.defaultEffort,
        ...(input.thinkingEnabled !== undefined
          ? { thinkingEnabled: input.thinkingEnabled }
          : {}),
        approvalPolicy: input.approvalPolicy ?? settings.defaultApprovalPolicy,
        draftText: '',
        draftChips: [],
        queuedPrompts: [],
        status: 'idle',
        unread: false,
        pinned: false,
        archived: false,
      });
    },
  );

  ipcMain.handle(
    'smolcode:update-thread',
    (_e, threadId: string, patch: Partial<ThreadRecord>) => {
      return store.updateThread(threadId, patch);
    },
  );

  ipcMain.handle('smolcode:delete-thread', (_e, threadId: string) => {
    orchestrator.stopThread(threadId);
    store.deleteThread(threadId);
  });

  ipcMain.handle('smolcode:list-turns', (_e, threadId: string) =>
    store.listTurns(threadId),
  );

  ipcMain.handle(
    'smolcode:send-prompt',
    (_e, input: { threadId: string; content: string; chips?: ComposerChip[] }) => {
      void orchestrator.runUserTurn(input);
    },
  );

  ipcMain.handle(
    'smolcode:steer-thread',
    (_e, input: { threadId: string; content: string; chips?: ComposerChip[] }) => {
      orchestrator.steerThread(input.threadId, input.content, input.chips);
    },
  );

  ipcMain.handle(
    'smolcode:enqueue-prompt',
    (_e, input: { threadId: string; content: string; chips?: ComposerChip[] }) =>
      orchestrator.enqueuePrompt(input.threadId, input.content, input.chips),
  );

  ipcMain.handle(
    'smolcode:remove-queued-prompt',
    (_e, threadId: string, queueId: string) =>
      orchestrator.removeQueuedPrompt(threadId, queueId),
  );

  ipcMain.handle('smolcode:stop-thread', (_e, threadId: string) => {
    orchestrator.stopThread(threadId);
  });

  ipcMain.handle(
    'smolcode:resolve-approval',
    (_e, requestId: string, decision: ApprovalDecision) => {
      orchestrator.resolveApproval(requestId, decision);
    },
  );

  ipcMain.handle(
    'smolcode:answer-question-prompt',
    (
      _e,
      threadId: string,
      turnId: string,
      promptId: string,
      answers: string[],
      answersByQuestion?: Record<string, string[]>,
    ) => {
      orchestrator.answerQuestionPrompt(
        threadId,
        turnId,
        promptId,
        answers,
        answersByQuestion,
      );
    },
  );

  ipcMain.handle(
    'smolcode:approve-plan-and-build',
    (_e, threadId: string, turnId: string) => {
      void orchestrator.approvePlanAndBuild(threadId, turnId);
    },
  );

  ipcMain.handle('smolcode:compact-thread', (_e, threadId: string) =>
    orchestrator.compactThread(threadId),
  );

  ipcMain.handle(
    'smolcode:preview-undo-to-turn',
    (_e, threadId: string, turnId: string) => {
      return undoService.previewUndoToTurn(threadId, turnId);
    },
  );

  ipcMain.handle(
    'smolcode:restore-turn-snapshot',
    (_e, threadId: string, turnId: string) => {
      const { result, updatedDraftThread } = undoService.executeUndoToTurn(
        threadId,
        turnId,
        (workdir, changedPaths) => {
          orchestrator.invalidateAfterRestore(threadId, workdir, changedPaths);
        },
      );
      getWindow()?.webContents.send('smolcode:agent-event', {
        type: 'thread_updated',
        thread: updatedDraftThread,
      });
      return result;
    },
  );

  ipcMain.handle(
    'smolcode:revert-undo-rollback',
    (_e, threadId: string, redoId: string) => {
      const { restoredFiles, removedFiles, turnsRestored, updatedDraftThread } =
        undoService.revertUndoRollback(threadId, redoId, (workdir, changedPaths) => {
          orchestrator.invalidateAfterRestore(threadId, workdir, changedPaths);
        });
      getWindow()?.webContents.send('smolcode:agent-event', {
        type: 'thread_updated',
        thread: updatedDraftThread,
      });
      return { restoredFiles, removedFiles, turnsRestored };
    },
  );

  ipcMain.handle(
    'smolcode:fork-thread-from-turn',
    async (_e, threadId: string, turnId: string) => {
      const src = store.getThread(threadId);
      if (!src) throw new Error(`Thread not found: ${threadId}`);
      const forked = store.createThread({
        projectId: src.projectId,
        title: `${src.title} (Fork)`,
        interactionMode: src.interactionMode,
        mainModel: src.mainModel,
        fastModel: src.fastModel,
        effort: src.effort,
        approvalPolicy: src.approvalPolicy,
        draftText: '',
        draftChips: [],
        queuedPrompts: [],
        status: 'idle',
        unread: false,
        pinned: false,
        archived: false,
      });

      const turns = store.listTurns(threadId);
      for (const t of turns) {
        store.insertTurn({ ...t, id: crypto.randomUUID(), threadId: forked.id });
        if (t.id === turnId) break;
      }
      return forked;
    },
  );

  ipcMain.handle(
    'smolcode:search-symbols-files',
    (_e, projectId: string, query: string) =>
      orchestrator.searchSymbolsAndFiles(projectId, query),
  );

  ipcMain.handle(
    'smolcode:read-file-slice',
    (_e, projectId: string, filePath: string, startLine = 1, endLine?: number) => {
      const project = store.getProject(projectId);
      if (!project) throw new Error(`Project not found: ${projectId}`);
      const { absPath, relPath, inside } = resolveInsideWorkdir(project.rootPath, filePath);
      if (!inside || !existsSync(absPath)) {
        throw new Error(`File not found inside workspace: ${filePath}`);
      }
      const raw = readFileSync(absPath, 'utf8');
      const allLines = raw.split(/\r?\n/);
      const from = Math.max(1, Math.floor(startLine || 1));
      const to = Math.min(
        allLines.length,
        Math.max(from, endLine !== undefined ? Math.min(endLine, from + 199) : from + 119),
      );
      const lines = [];
      for (let ln = from; ln <= to; ln++) {
        lines.push({ line: ln, text: allLines[ln - 1] ?? '' });
      }
      return {
        absPath,
        relPath,
        startLine: from,
        endLine: to,
        totalLines: allLines.length,
        lines,
      };
    },
  );

  const requireProjectRoot = (projectId: string): string => {
    const project = store.getProject(projectId);
    if (!project) throw new Error(`Project not found: ${projectId}`);
    return project.rootPath;
  };

  ipcMain.handle(
    'smolcode:list-workspace-entries',
    (_e, projectId: string, relDir = '', includeIgnored = false) =>
      listDirectoryEntries(requireProjectRoot(projectId), relDir, includeIgnored),
  );

  ipcMain.handle(
    'smolcode:read-workspace-file',
    (_e, projectId: string, filePath: string) =>
      readWorkspaceFileSafe(requireProjectRoot(projectId), filePath),
  );

  ipcMain.handle(
    'smolcode:write-workspace-file',
    (_e, projectId: string, filePath: string, content: string) =>
      writeWorkspaceFileSafe(requireProjectRoot(projectId), filePath, content),
  );

  ipcMain.handle('smolcode:get-git-summary', (_e, projectId: string) =>
    getGitRepoSummary(requireProjectRoot(projectId)),
  );

  ipcMain.handle(
    'smolcode:get-git-file-diff',
    (_e, projectId: string, filePath: string, staged = false) =>
      getGitFileDiffContents(requireProjectRoot(projectId), filePath, staged),
  );

  ipcMain.handle(
    'smolcode:stage-git-file',
    (_e, projectId: string, filePath: string, stage: boolean) =>
      stageOrUnstageGitFile(requireProjectRoot(projectId), filePath, stage),
  );

  ipcMain.handle(
    'smolcode:revert-git-file',
    (_e, projectId: string, filePath: string) =>
      revertGitFileChanges(requireProjectRoot(projectId), filePath),
  );

  ipcMain.handle(
    'smolcode:pick-attachment-files',
    async (_e, projectId: string) => {
      const win = getWindow();
      const project = store.getProject(projectId);
      const rootDir = project?.rootPath;
      const res = await dialog.showOpenDialog(win ?? undefined!, {
        defaultPath: rootDir,
        properties: ['openFile', 'multiSelections'],
        title: 'Attach Files or Images',
      });
      if (res.canceled || res.filePaths.length === 0) return [];
      const chips: ComposerChip[] = [];
      for (const absPath of res.filePaths.slice(0, 8)) {
        const ext = extname(absPath).toLowerCase();
        const isImg = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext);
        if (isImg) {
          const dataBase64 = readFileSync(absPath).toString('base64');
          const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : `image/${ext.slice(1)}`;
          chips.push({
            id: `img:${Date.now()}:${basename(absPath)}`,
            kind: 'image',
            label: basename(absPath),
            mimeType: mime,
            dataBase64,
          });
        } else {
          const rel = rootDir ? relative(rootDir, absPath).replace(/\\/g, '/') : absPath;
          chips.push({
            id: `file:${rel}`,
            kind: 'file',
            label: rel,
            filePath: rel,
          });
        }
      }
      return chips;
    },
  );

  ipcMain.handle('smolcode:list-skills', (_e, projectId?: string) => {
    const project = projectId ? store.getProject(projectId) : null;
    return discoverSkills(project?.rootPath);
  });

  const handleSaveSkill = (input: {
    projectId?: string;
    scope: 'repo' | 'global';
    name: string;
    description: string;
    content: string;
    tags?: string[];
    companionFiles?: Array<{ path: string; content: string }>;
  }) => {
    const project = input.projectId ? store.getProject(input.projectId) : null;
    const saved = saveSkillFile({
      projectRoot: project?.rootPath,
      scope: input.scope,
      name: input.name,
      description: input.description,
      content: input.content,
      tags: input.tags,
      companionFiles: input.companionFiles,
    });
    const skills = discoverSkills(project?.rootPath);
    getWindow()?.webContents.send('smolcode:agent-event', {
      type: 'skills_updated',
      projectId: input.projectId,
      skills,
    });
    return saved;
  };

  ipcMain.handle('smolcode:create-skill', (_e, input) => handleSaveSkill(input));
  ipcMain.handle('smolcode:update-skill', (_e, input) => handleSaveSkill(input));

  ipcMain.handle(
    'smolcode:delete-skill',
    (_e, sourcePath: string, projectId?: string) => {
      const project = projectId ? store.getProject(projectId) : null;
      deleteSkillFile(sourcePath, project?.rootPath);
      const skills = discoverSkills(project?.rootPath);
      getWindow()?.webContents.send('smolcode:agent-event', {
        type: 'skills_updated',
        projectId,
        skills,
      });
    },
  );

  ipcMain.handle(
    'smolcode:read-skill-resource',
    (_e, sourcePath: string, relFile: string) =>
      readSkillResource(sourcePath, relFile),
  );

  ipcMain.handle('smolcode:list-automations', (_e, projectId?: string) =>
    store.listAutomations(projectId),
  );

  ipcMain.handle(
    'smolcode:save-automation',
    (_e, rule: Partial<AutomationRule> & { projectId: string }) =>
      store.saveAutomation(rule),
  );

  ipcMain.handle('smolcode:delete-automation', (_e, id: string) => {
    store.deleteAutomation(id);
  });

  ipcMain.handle('smolcode:run-automation-now', (_e, id: string) => {
    const rule = store.listAutomations().find((r) => r.id === id);
    if (rule) {
      void automations.runNow(rule);
    }
  });

  ipcMain.handle('smolcode:get-project-environment', (_e, projectId: string) =>
    store.getProjectEnvironment(projectId),
  );

  ipcMain.handle(
    'smolcode:save-project-environment',
    (_e, env: ProjectEnvironment) => store.saveProjectEnvironment(env),
  );

  ipcMain.handle('smolcode:list-mcp-servers', () => store.listMcpServers());

  ipcMain.handle(
    'smolcode:save-mcp-server',
    (_e, server: Partial<McpServerConfig> & { name: string }) => {
      const saved = store.saveMcpServer(server);
      void mcp.invalidateServer(saved.id);
      return saved;
    },
  );

  ipcMain.handle('smolcode:delete-mcp-server', (_e, id: string) => {
    void mcp.invalidateServer(id);
    store.deleteMcpServer(id);
  });

  ipcMain.handle('smolcode:test-mcp-server', async (_e, id: string) => {
    const server = store.listMcpServers().find((s) => s.id === id);
    if (!server) throw new Error(`MCP server not found: ${id}`);
    try {
      const tools = await mcp.listTools(server);
      return store.saveMcpServer({
        ...server,
        lastStatus: 'ok',
        lastError: undefined,
        tools,
      });
    } catch (err) {
      return store.saveMcpServer({
        ...server,
        lastStatus: 'error',
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  });

  ipcMain.handle(
    'smolcode:scaffold-mcp-server',
    async (_e, input: ScaffoldMcpInput) => {
      const project = input.projectId ? store.getProject(input.projectId) : null;
      const scaffolded = scaffoldLocalMcpServer(input, project?.rootPath);
      const saved = store.saveMcpServer({
        name: scaffolded.slug,
        transport: 'stdio',
        command: scaffolded.command,
        args: scaffolded.args,
        env: {},
        enabled: true,
        description: scaffolded.description,
        setupHint: `Local Node.js MCP server at ${scaffolded.serverScriptPath}`,
        category: 'custom',
        isDefault: false,
        sourcePath: scaffolded.serverScriptPath,
      });
      void mcp.invalidateServer(saved.id);
      try {
        const tools = await mcp.listTools(saved);
        return store.saveMcpServer({
          ...saved,
          lastStatus: 'ok',
          lastError: undefined,
          tools,
        });
      } catch (err) {
        return store.saveMcpServer({
          ...saved,
          lastStatus: 'error',
          lastError: err instanceof Error ? err.message : String(err),
        });
      }
    },
  );

  ipcMain.handle('smolcode:restore-default-mcps', () =>
    store.restoreDefaultMcpServers(),
  );

  ipcMain.handle(
    'smolcode:spawn-terminal',
    (
      _e,
      input: {
        threadId?: string;
        projectId?: string;
        cols: number;
        rows: number;
        shellPref?: AppSettings['defaultShell'];
      },
    ) => {
      let workdir = '';
      if (input.threadId && !input.threadId.startsWith('draft:')) {
        try {
          workdir = resolveThreadWorkdir(input.threadId).workdir;
        } catch {
          workdir = '';
        }
      }
      if (!workdir && input.projectId) {
        workdir = store.getProject(input.projectId)?.rootPath ?? '';
      }
      if (!workdir && input.threadId?.startsWith('draft:')) {
        const draftPid = input.threadId.slice('draft:'.length);
        workdir = store.getProject(draftPid)?.rootPath ?? '';
      }
      if (!workdir) {
        workdir = store.listProjects()[0]?.rootPath ?? process.cwd();
      }
      const settings = store.getSettings();
      return ptyManager.spawn({
        cwd: workdir,
        cols: input.cols,
        rows: input.rows,
        shellPref: input.shellPref ?? settings.defaultShell,
      });
    },
  );

  ipcMain.handle('smolcode:write-terminal', (_e, ptyId: string, data: string) => {
    ptyManager.write(ptyId, data);
  });

  ipcMain.handle(
    'smolcode:resize-terminal',
    (_e, ptyId: string, cols: number, rows: number) => {
      ptyManager.resize(ptyId, cols, rows);
    },
  );

  ipcMain.handle('smolcode:close-terminal', (_e, ptyId: string) => {
    ptyManager.close(ptyId);
  });

  const isPathInsideGeneratedRoot = (targetPath: string): boolean => {
    const root = resolve(getGeneratedImagesRoot());
    const abs = resolve(targetPath);
    const rel = relative(root, abs).replace(/\\/g, '/');
    return rel !== '..' && !rel.startsWith('../') && !isAbsolute(rel);
  };

  ipcMain.handle(
    'smolcode:read-generated-image-data-url',
    (_e, filePath: string) => {
      if (!filePath || !isPathInsideGeneratedRoot(filePath) || !existsSync(filePath)) {
        return '';
      }
      const ext = extname(filePath).toLowerCase();
      const mime =
        ext === '.webp'
          ? 'image/webp'
          : ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : 'image/png';
      return `data:${mime};base64,${readFileSync(filePath).toString('base64')}`;
    },
  );

  ipcMain.handle(
    'smolcode:save-generated-image-to-workspace',
    (
      _e,
      input: {
        projectId: string;
        sourcePath: string;
        targetRelPath?: string;
      },
    ) => {
      const project = store.getProject(input.projectId);
      if (!project) throw new Error(`Project not found: ${input.projectId}`);
      if (!isPathInsideGeneratedRoot(input.sourcePath) || !existsSync(input.sourcePath)) {
        throw new Error('Generated image file not found.');
      }
      const fallbackRel = `generated/${basename(input.sourcePath)}`;
      const relInput = (input.targetRelPath ?? fallbackRel).trim() || fallbackRel;
      const resolved = resolveInsideWorkdir(project.rootPath, relInput);
      if (!resolved.inside) {
        throw new Error(`Refusing to save generated image outside workspace: ${relInput}`);
      }
      mkdirSync(dirname(resolved.absPath), { recursive: true });
      copyFileSync(input.sourcePath, resolved.absPath);
      return { savedRelPath: resolved.relPath, absPath: resolved.absPath };
    },
  );

  ipcMain.handle(
    'smolcode:copy-generated-image-to-clipboard',
    async (_e, filePath: string) => {
      if (!filePath || !isPathInsideGeneratedRoot(filePath) || !existsSync(filePath)) {
        return false;
      }
      const img = nativeImage.createFromPath(filePath);
      if (img.isEmpty()) return false;
      const pngBytes = img.toPNG();
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(pngBytes)], { type: 'image/png' }),
        }),
      ]);
      return true;
    },
  );

  ipcMain.handle('smolcode:detect-local-image-backends', () =>
    detectLocalImageBackends(store.getSettings()),
  );

  ipcMain.handle(
    'smolcode:download-local-image-model',
    async (_e, presetId: ImageModelPresetId) => {
      const res = await downloadImageModelPreset(presetId, (progress) => {
        getWindow()?.webContents.send('smolcode:agent-event', {
          type: 'image_model_download_progress',
          progress,
        });
      });
      if (res.ok && res.savedPath) {
        store.updateSettings({ sdCppModelPath: res.savedPath });
      }
      return res;
    },
  );

  ipcMain.handle(
    'smolcode:pick-local-image-file',
    async (_e, kind: 'binary' | 'model' | 'vae') => {
      const win = getWindow();
      const filters =
        kind === 'binary'
          ? process.platform === 'win32'
            ? [{ name: 'Executables', extensions: ['exe'] }]
            : undefined
          : [{ name: 'Diffusion Models', extensions: ['safetensors', 'gguf', 'ckpt', 'pt', 'bin'] }];
      const res = await dialog.showOpenDialog(win ?? undefined!, {
        properties: ['openFile'],
        title:
          kind === 'binary'
            ? 'Select sd-cli Executable'
            : kind === 'vae'
              ? 'Select VAE File'
              : 'Select Diffusion Model (.safetensors / .gguf)',
        ...(filters ? { filters } : {}),
      });
      if (res.canceled || res.filePaths.length === 0) return null;
      return res.filePaths[0];
    },
  );

  ipcMain.handle(
    'smolcode:get-swarm-worktree-diff',
    (_e, _threadId: string, turnId: string, workerId: string) =>
      orchestrator.getSwarmWorktreeDiff(turnId, workerId),
  );

  ipcMain.handle(
    'smolcode:merge-swarm-worktree',
    (_e, threadId: string, turnId: string, workerId: string) =>
      orchestrator.mergeSwarmWorktree(threadId, turnId, workerId),
  );

  ipcMain.handle(
    'smolcode:discard-swarm-worktree',
    (_e, _threadId: string, turnId: string, workerId: string) =>
      orchestrator.discardSwarmWorktree(turnId, workerId),
  );

  ipcMain.handle(
    'smolcode:kill-swarm-worker',
    (_e, _threadId: string, turnId: string, workerId: string) =>
      orchestrator.killSwarmWorker(turnId, workerId),
  );

  ipcMain.handle(
    'smolcode:post-swarm-message',
    (_e, input: { threadId: string; turnId: string; to: string; content: string }) =>
      orchestrator.postSwarmMessage(input),
  );
}
