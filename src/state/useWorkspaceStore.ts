import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CUSTOM_THEME_VAR_KEYS,
  THEME_PRESETS,
  deriveCustomThemeVariables,
  resolveActiveCustomTheme,
  resolveTextScaleFactor,
} from '../shared/theme-presets';
import type {
  AppSettings,
  AutomationRule,
  CenterView,
  CloudProvider,
  ComposerChip,
  InferenceProvider,
  InspectFileTarget,
  McpServerConfig,
  OllamaModelInfo,
  ProjectRecord,
  ProviderKeyStatus,
  RightPanelTab,
  SettingsTab,
  SkillEntry,
  ThreadRecord,
  VramStatus,
} from '../shared/types';
import { DEFAULT_APP_SETTINGS } from './defaults';

export const DRAFT_THREAD_ID = '__draft__';

export function isDraftThreadId(threadId?: string | null): boolean {
  return !threadId || threadId === DRAFT_THREAD_ID;
}

interface DraftThreadState {
  projectId: string | null;
  interactionMode: ThreadRecord['interactionMode'];
  mainModel?: string;
  fastModel?: string;
  effort?: ThreadRecord['effort'];
  thinkingEnabled?: boolean;
  approvalPolicy?: ThreadRecord['approvalPolicy'];
  draftText: string;
  draftChips: ComposerChip[];
  createdAt: number;
}

function createInitialDraftThread(projectId: string | null = null): DraftThreadState {
  return {
    projectId,
    interactionMode: 'build',
    draftText: '',
    draftChips: [],
    createdAt: Date.now(),
  };
}

export function useWorkspaceStore() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [models, setModels] = useState<OllamaModelInfo[]>([]);
  const [providerAccountTier, setProviderAccountTier] = useState<'free' | 'paid' | null>(null);
  const [providerStatuses, setProviderStatuses] = useState<ProviderKeyStatus[]>([]);
  const [modelCatalogError, setModelCatalogError] = useState<string | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [vram, setVram] = useState<VramStatus>({
    totalMb: 0,
    freeMb: 0,
    loadedModels: [],
  });
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [threads, setThreads] = useState<ThreadRecord[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [draftThread, setDraftThread] = useState<DraftThreadState>(() =>
    createInitialDraftThread(null),
  );
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [automations, setAutomations] = useState<AutomationRule[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);

  const [centerView, setCenterView] = useState<CenterView>('thread');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(268);
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [rightPanelWidth, setRightPanelWidth] = useState(360);
  const [rightPanelTab, setRightPanelTab] = useState<RightPanelTab>('home');
  const [inspectFileTarget, setInspectFileTarget] = useState<InspectFileTarget | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalHeight, setTerminalHeight] = useState(230);
  const [miniWindow, setMiniWindow] = useState(false);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);

  const showToast = useCallback(
    (message: string, action?: { label: string; onAction: () => void }) => {
      const id = Date.now() + Math.random();
      setToast({
        id,
        message,
        actionLabel: action?.label,
        onAction: action?.onAction,
      });
      const ttl = action ? 8500 : 3000;
      setTimeout(() => {
        setToast((curr) => (curr?.id === id ? null : curr));
      }, ttl);
    },
    [],
  );

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const persistedActiveThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const effectiveDraftProjectId =
    draftThread.projectId && projects.some((p) => p.id === draftThread.projectId)
      ? draftThread.projectId
      : projects[0]?.id ?? null;
  const activeProject = persistedActiveThread
    ? projects.find((p) => p.id === persistedActiveThread.projectId) ?? null
    : projects.find((p) => p.id === effectiveDraftProjectId) ?? null;
  const activeProviderDefaultModel =
    settings.defaultModelByProvider?.[settings.inferenceProvider ?? 'local'] ||
    settings.defaultMainModel;
  const activeThread: ThreadRecord | null = persistedActiveThread
    ? persistedActiveThread
    : activeProject
      ? {
          id: DRAFT_THREAD_ID,
          projectId: activeProject.id,
          title: 'New thread',
          interactionMode: draftThread.interactionMode,
          mainModel: draftThread.mainModel ?? activeProviderDefaultModel,
          fastModel: draftThread.fastModel ?? settings.defaultFastModel,
          effort: draftThread.effort ?? settings.defaultEffort,
          thinkingEnabled: draftThread.thinkingEnabled,
          approvalPolicy: draftThread.approvalPolicy ?? settings.defaultApprovalPolicy,
          draftText: draftThread.draftText,
          draftChips: draftThread.draftChips,
          queuedPrompts: [],
          status: 'idle',
          unread: false,
          pinned: false,
          archived: false,
          createdAt: draftThread.createdAt,
          updatedAt: draftThread.createdAt,
        }
      : null;

  const activeCustomTheme = resolveActiveCustomTheme(
    settings.activeCustomThemeId,
    settings.customThemes,
  );

  const resolvedTheme: 'light' | 'dark' = activeCustomTheme
    ? activeCustomTheme.base
    : settings.theme === 'system'
      ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : settings.theme;

  const presetMeta = THEME_PRESETS.find((p) => p.id === settings.themePreset);
  const resolvedPreset =
    presetMeta && presetMeta.base === resolvedTheme
      ? presetMeta.id
      : resolvedTheme === 'light'
        ? 'alabaster'
        : 'blackHole';

  useEffect(() => {
    const el = document.documentElement;
    const glassMode = settings.glassIntensity ?? 'off';
    const acrylicActive =
      glassMode !== 'off' && (Boolean(activeCustomTheme) || resolvedPreset !== 'high-contrast');
    el.setAttribute('data-theme', resolvedTheme);
    el.setAttribute('data-preset', resolvedPreset);
    if (activeCustomTheme) {
      el.setAttribute('data-custom-theme', activeCustomTheme.id);
      const vars = deriveCustomThemeVariables(activeCustomTheme);
      for (const key of CUSTOM_THEME_VAR_KEYS) {
        el.style.setProperty(key, vars[key]);
      }
    } else {
      el.removeAttribute('data-custom-theme');
      for (const key of CUSTOM_THEME_VAR_KEYS) {
        el.style.removeProperty(key);
      }
    }
    el.setAttribute('data-accent', settings.accentColor ?? 'blue');
    el.setAttribute('data-density', settings.uiDensity ?? 'comfortable');
    el.setAttribute('data-font-size', String(settings.fontSize ?? 'md'));
    el.style.setProperty('--text-scale', String(resolveTextScaleFactor(settings.fontSize)));
    el.setAttribute('data-glass', glassMode);
    el.setAttribute('data-acrylic', String(acrylicActive));
    el.setAttribute('data-reduce-motion', String(Boolean(settings.reduceMotion)));
    el.setAttribute('data-code-font', settings.codeFont ?? 'jetbrains');
    el.setAttribute('data-message-style', settings.messageStyle ?? 'editorial');
    el.setAttribute('data-tool-timeline', settings.toolTimelineStyle ?? 'grouped');
    el.setAttribute('data-thinking-display', settings.thinkingDisplay ?? 'auto');
    el.setAttribute('data-show-telemetry', String(settings.showTokenTelemetry !== false));
  }, [
    activeCustomTheme,
    resolvedTheme,
    resolvedPreset,
    settings.accentColor,
    settings.uiDensity,
    settings.fontSize,
    settings.glassIntensity,
    settings.reduceMotion,
    settings.codeFont,
    settings.messageStyle,
    settings.toolTimelineStyle,
    settings.thinkingDisplay,
    settings.showTokenTelemetry,
  ]);

  useEffect(() => {
    document.documentElement.setAttribute('data-mini-window', String(miniWindow));
  }, [miniWindow]);

  const hydrateModels = useCallback(
    (
      loadedSettings: AppSettings,
      catalog: OllamaModelInfo[],
      providerOverride?: InferenceProvider,
      accountTier?: 'free' | 'paid' | null,
    ) => {
      const activeProvider = providerOverride ?? loadedSettings.inferenceProvider ?? 'local';
      setModels(catalog);
      if (catalog.length > 0) {
        const providerDefault =
          loadedSettings.defaultModelByProvider?.[activeProvider] ??
          (activeProvider === 'local' ? loadedSettings.defaultMainModel : '');
        const existingMeta = providerDefault
          ? catalog.find((m) => m.name === providerDefault)
          : undefined;
        const paidMismatch =
          accountTier === 'free' &&
          Boolean(existingMeta) &&
          existingMeta?.isFree === false &&
          catalog.some((m) => m.isFree);
        const isCurrentValid = Boolean(existingMeta) && !paidMismatch;
        if (!isCurrentValid) {
          const preferred =
            accountTier === 'free'
              ? (catalog.find((m) => m.isFree) ?? catalog[0])
              : catalog[0];
          const first = preferred.name;
          const nextMap = {
            ...(loadedSettings.defaultModelByProvider ?? {}),
            [activeProvider]: first,
          };
          const patch: Partial<AppSettings> = {
            defaultMainModel: first,
            defaultModelByProvider: nextMap,
            ...(activeProvider === 'local'
              ? { defaultFastModel: loadedSettings.defaultFastModel || first }
              : {}),
          };
          setSettings((prev) => ({ ...prev, ...patch }));
          void window.smolcode?.updateSettings(patch);
        }
      }
    },
    [],
  );

  const loadModelsForProvider = useCallback(
    async (loadedSettings: AppSettings, providerOverride?: InferenceProvider) => {
      if (!window.smolcode) return [];
      const activeProvider = providerOverride ?? loadedSettings.inferenceProvider ?? 'local';
      setLoadingModels(true);
      try {
        if (window.smolcode.fetchProviderModels) {
          const res = await window.smolcode.fetchProviderModels(activeProvider);
          const tier = res.accountTier ?? null;
          setProviderAccountTier(tier);
          setModelCatalogError(res.error ?? null);
          hydrateModels(loadedSettings, res.models, activeProvider, tier);
          return res.models;
        }
        const catalog = await window.smolcode.listOllamaModels();
        setProviderAccountTier(null);
        setModelCatalogError(null);
        hydrateModels(loadedSettings, catalog, activeProvider, null);
        return catalog;
      } catch (err) {
        setProviderAccountTier(null);
        setModelCatalogError(err instanceof Error ? err.message : String(err));
        setModels([]);
        return [];
      } finally {
        setLoadingModels(false);
      }
    },
    [hydrateModels],
  );

  const refreshAll = useCallback(async () => {
    if (!window.smolcode) return;
    const [loadedSettings, loadedProjects, loadedThreads] = await Promise.all([
      window.smolcode.getSettings(),
      window.smolcode.listProjects(),
      window.smolcode.listThreads(),
    ]);
    setSettings(loadedSettings);
    if (typeof loadedSettings.rightPanelOpen === 'boolean') {
      setRightPanelOpen(loadedSettings.rightPanelOpen);
    }
    if (typeof loadedSettings.rightPanelWidth === 'number') {
      setRightPanelWidth(Math.max(320, Math.min(760, loadedSettings.rightPanelWidth)));
    }
    if (loadedSettings.rightPanelTab) {
      setRightPanelTab(loadedSettings.rightPanelTab);
    }
    setProjects(loadedProjects);
    setThreads(loadedThreads);
    setActiveThreadId((prev) =>
      prev && loadedThreads.some((t) => t.id === prev) ? prev : null,
    );
    setDraftThread((prev) => ({
      ...prev,
      projectId:
        prev.projectId && loadedProjects.some((p) => p.id === prev.projectId)
          ? prev.projectId
          : loadedProjects[0]?.id ?? null,
    }));

    void loadModelsForProvider(loadedSettings);
    void window.smolcode.getProviderStatuses?.().then(setProviderStatuses).catch(() => {});
    void window.smolcode.getVramStatus().then(setVram).catch(() => {});
    void window.smolcode.listSkills(loadedProjects[0]?.id).then(setSkills).catch(() => {});
    void window.smolcode.listAutomations().then(setAutomations).catch(() => {});
    void window.smolcode.listMcpServers().then(setMcpServers).catch(() => {});
  }, [loadModelsForProvider]);

  useEffect(() => {
    if (!window.smolcode) return;
    let cancelled = false;
    void (async () => {
      const [loadedSettings, loadedProjects, loadedThreads] = await Promise.all([
        window.smolcode.getSettings(),
        window.smolcode.listProjects(),
        window.smolcode.listThreads(),
      ]);
      if (cancelled) return;
      setSettings(loadedSettings);
      if (typeof loadedSettings.rightPanelOpen === 'boolean') {
        setRightPanelOpen(loadedSettings.rightPanelOpen);
      }
      if (typeof loadedSettings.rightPanelWidth === 'number') {
        setRightPanelWidth(Math.max(320, Math.min(760, loadedSettings.rightPanelWidth)));
      }
      if (loadedSettings.rightPanelTab) {
        setRightPanelTab(loadedSettings.rightPanelTab);
      }
      setProjects(loadedProjects);
      setThreads(loadedThreads);
      // Startup always opens into a fresh draft new thread (persisted only on first message)
      setActiveThreadId(null);
      setDraftThread(createInitialDraftThread(loadedProjects[0]?.id ?? null));
      void loadModelsForProvider(loadedSettings);
      void window.smolcode
        .getProviderStatuses?.()
        .then((s) => !cancelled && setProviderStatuses(s))
        .catch(() => {});
      void window.smolcode.getVramStatus().then((v) => !cancelled && setVram(v)).catch(() => {});
      void window.smolcode
        .listSkills(loadedProjects[0]?.id)
        .then((s) => !cancelled && setSkills(s))
        .catch(() => {});
      void window.smolcode
        .listAutomations()
        .then((a) => !cancelled && setAutomations(a))
        .catch(() => {});
      void window.smolcode
        .listMcpServers()
        .then((m) => !cancelled && setMcpServers(m))
        .catch(() => {});
    })();
    return () => {
      cancelled = true;
    };
  }, [loadModelsForProvider]);

  useEffect(() => {
    if (!activeProject?.id || !window.smolcode) return;
    void window.smolcode.listSkills(activeProject.id).then(setSkills).catch(() => {});
  }, [activeProject?.id]);

  useEffect(() => {
    if (!window.smolcode) return;
    return window.smolcode.onAgentEvent((ev) => {
      if (ev.type === 'skills_updated') {
        setSkills(ev.skills);
      }
    });
  }, []);

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const prevProvider = settings.inferenceProvider ?? 'local';
      const next = await window.smolcode.updateSettings(patch);
      setSettings(next);

      const nextProvider = next.inferenceProvider ?? 'local';
      if (
        patch.inferenceProvider !== undefined &&
        nextProvider !== prevProvider
      ) {
        const catalog = await loadModelsForProvider(next, nextProvider);
        const providerDefault =
          next.defaultModelByProvider?.[nextProvider] ||
          catalog[0]?.name ||
          '';
        if (providerDefault && next.defaultMainModel !== providerDefault) {
          const synced = await window.smolcode.updateSettings({
            defaultMainModel: providerDefault,
          });
          setSettings(synced);
        }
        if (activeThreadId && providerDefault) {
          const currThread = threads.find((t) => t.id === activeThreadId);
          const modelStillValid =
            currThread && catalog.some((m) => m.name === currThread.mainModel);
          if (currThread && !modelStillValid) {
            const updatedThread = await window.smolcode.updateThread(
              activeThreadId,
              { mainModel: providerDefault },
            );
            setThreads((prev) =>
              prev.map((t) => (t.id === activeThreadId ? updatedThread : t)),
            );
          }
        } else if (!activeThreadId && providerDefault) {
          setDraftThread((prev) =>
            prev.mainModel && !catalog.some((m) => m.name === prev.mainModel)
              ? { ...prev, mainModel: providerDefault }
              : prev,
          );
        }
      } else if (patch.ollamaBaseUrl !== undefined || patch.cloudBaseUrls !== undefined) {
        await loadModelsForProvider(next, nextProvider);
      }

      return next;
    },
    [activeThreadId, loadModelsForProvider, settings.inferenceProvider, threads],
  );

  const setProviderApiKey = useCallback(
    async (provider: CloudProvider, apiKey: string) => {
      const status = await window.smolcode.setProviderApiKey(provider, apiKey);
      setProviderStatuses((prev) => {
        const filtered = prev.filter((p) => p.provider !== provider);
        return [...filtered, status];
      });
      if ((settings.inferenceProvider ?? 'local') === provider) {
        const catalog = await loadModelsForProvider(settings, provider);
        const preferred =
          settings.defaultModelByProvider?.[provider] || catalog[0]?.name || '';
        if (activeThreadId && preferred) {
          const currThread = threads.find((t) => t.id === activeThreadId);
          if (currThread && !catalog.some((m) => m.name === currThread.mainModel)) {
            const updatedThread = await window.smolcode.updateThread(activeThreadId, {
              mainModel: preferred,
            });
            setThreads((prev) =>
              prev.map((t) => (t.id === activeThreadId ? updatedThread : t)),
            );
          }
        } else if (!activeThreadId && preferred) {
          setDraftThread((prev) =>
            prev.mainModel && !catalog.some((m) => m.name === prev.mainModel)
              ? { ...prev, mainModel: preferred }
              : prev,
          );
        }
      }
      return status;
    },
    [activeThreadId, loadModelsForProvider, settings, threads],
  );

  const clearProviderApiKey = useCallback(
    async (provider: CloudProvider) => {
      const status = await window.smolcode.clearProviderApiKey(provider);
      setProviderStatuses((prev) => {
        const filtered = prev.filter((p) => p.provider !== provider);
        return [...filtered, status];
      });
      if ((settings.inferenceProvider ?? 'local') === provider) {
        setModels([]);
        setModelCatalogError(`No API key configured for ${provider}.`);
      }
      return status;
    },
    [settings.inferenceProvider],
  );

  const startNewThread = useCallback(
    (
      projectId?: string,
      opts?: { interactionMode?: ThreadRecord['interactionMode'] },
    ) => {
      const targetProjectId = projectId ?? activeProject?.id ?? null;
      setActiveThreadId(null);
      setCenterView('thread');
      setDraftThread((prev) => {
        const isAlreadyEmptySameProject =
          activeThreadId === null &&
          prev.projectId === targetProjectId &&
          !prev.draftText &&
          prev.draftChips.length === 0 &&
          (!opts?.interactionMode || opts.interactionMode === prev.interactionMode);
        if (isAlreadyEmptySameProject) {
          return prev;
        }
        return {
          ...createInitialDraftThread(targetProjectId),
          interactionMode: opts?.interactionMode ?? 'build',
        };
      });
    },
    [activeProject?.id, activeThreadId],
  );

  const pickAndOpenProject = useCallback(async () => {
    const project = await window.smolcode.pickProjectFolder();
    if (!project) return null;
    setProjects((prev) =>
      prev.some((p) => p.id === project.id) ? prev : [...prev, project],
    );
    startNewThread(project.id);
    return project;
  }, [startNewThread]);

  const removeProject = useCallback(async (projectId: string) => {
    await window.smolcode.removeProject(projectId);
    setProjects((prev) => {
      const remaining = prev.filter((p) => p.id !== projectId);
      setDraftThread((curr) =>
        curr.projectId === projectId
          ? createInitialDraftThread(remaining[0]?.id ?? null)
          : curr,
      );
      return remaining;
    });
    setThreads((prev) => {
      const next = prev.filter((t) => t.projectId !== projectId);
      setActiveThreadId((curr) =>
        curr && next.some((t) => t.id === curr) ? curr : null,
      );
      return next;
    });
  }, []);

  const createThread = useCallback(
    async (
      projectId: string,
      opts?: { interactionMode?: ThreadRecord['interactionMode'] },
    ) => {
      const created = await window.smolcode.createThread({
        projectId,
        interactionMode: opts?.interactionMode,
      });
      setThreads((prev) => [created, ...prev]);
      setActiveThreadId(created.id);
      setCenterView('thread');
      return created;
    },
    [],
  );

  const materializeLockRef = useRef<Promise<ThreadRecord> | null>(null);

  const materializeDraftThread = useCallback(async (): Promise<ThreadRecord | null> => {
    if (persistedActiveThread) return persistedActiveThread;
    if (materializeLockRef.current) return materializeLockRef.current;
    const targetProjectId = effectiveDraftProjectId;
    if (!targetProjectId || !window.smolcode) return null;

    const task = (async () => {
      const created = await window.smolcode.createThread({
        projectId: targetProjectId,
        interactionMode: draftThread.interactionMode,
        mainModel: draftThread.mainModel ?? activeProviderDefaultModel,
        fastModel: draftThread.fastModel ?? settings.defaultFastModel,
        effort: draftThread.effort ?? settings.defaultEffort,
        thinkingEnabled: draftThread.thinkingEnabled,
        approvalPolicy: draftThread.approvalPolicy ?? settings.defaultApprovalPolicy,
      });
      setThreads((prev) =>
        prev.some((t) => t.id === created.id) ? prev : [created, ...prev],
      );
      setActiveThreadId(created.id);
      setDraftThread(createInitialDraftThread(targetProjectId));
      setCenterView('thread');
      return created;
    })();

    materializeLockRef.current = task;
    try {
      return await task;
    } finally {
      materializeLockRef.current = null;
    }
  }, [
    activeProviderDefaultModel,
    draftThread,
    effectiveDraftProjectId,
    persistedActiveThread,
    settings.defaultApprovalPolicy,
    settings.defaultEffort,
    settings.defaultFastModel,
  ]);

  const threadUpdateSeqRef = useRef<Map<string, number>>(new Map());

  const updateThread = useCallback(
    async (threadId: string, patch: Partial<ThreadRecord>) => {
      if (isDraftThreadId(threadId)) {
        let nextSnapshot: DraftThreadState = draftThread;
        setDraftThread((prev) => {
          nextSnapshot = {
            ...prev,
            ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
            ...(patch.interactionMode !== undefined
              ? { interactionMode: patch.interactionMode }
              : {}),
            ...(patch.mainModel !== undefined ? { mainModel: patch.mainModel } : {}),
            ...(patch.fastModel !== undefined ? { fastModel: patch.fastModel } : {}),
            ...(patch.effort !== undefined ? { effort: patch.effort } : {}),
            ...(patch.thinkingEnabled !== undefined
              ? { thinkingEnabled: patch.thinkingEnabled }
              : {}),
            ...(patch.approvalPolicy !== undefined
              ? { approvalPolicy: patch.approvalPolicy }
              : {}),
            ...(patch.draftText !== undefined ? { draftText: patch.draftText } : {}),
            ...(patch.draftChips !== undefined ? { draftChips: patch.draftChips } : {}),
          };
          return nextSnapshot;
        });
        return {
          id: DRAFT_THREAD_ID,
          projectId: nextSnapshot.projectId ?? activeProject?.id ?? '',
          title: 'New thread',
          interactionMode: nextSnapshot.interactionMode,
          mainModel: nextSnapshot.mainModel ?? activeProviderDefaultModel,
          fastModel: nextSnapshot.fastModel ?? settings.defaultFastModel,
          effort: nextSnapshot.effort ?? settings.defaultEffort,
          thinkingEnabled: nextSnapshot.thinkingEnabled,
          approvalPolicy: nextSnapshot.approvalPolicy ?? settings.defaultApprovalPolicy,
          draftText: nextSnapshot.draftText,
          draftChips: nextSnapshot.draftChips,
          queuedPrompts: [],
          status: 'idle',
          unread: false,
          pinned: false,
          archived: false,
          createdAt: nextSnapshot.createdAt,
          updatedAt: Date.now(),
        } satisfies ThreadRecord;
      }

      const nextSeq = (threadUpdateSeqRef.current.get(threadId) ?? 0) + 1;
      threadUpdateSeqRef.current.set(threadId, nextSeq);
      setThreads((prev) =>
        prev.map((t) => (t.id === threadId ? { ...t, ...patch } : t)),
      );
      const updated = await window.smolcode.updateThread(threadId, patch);
      if (threadUpdateSeqRef.current.get(threadId) === nextSeq) {
        setThreads((prev) => prev.map((t) => (t.id === threadId ? updated : t)));
      }
      return updated;
    },
    [
      activeProject?.id,
      activeProviderDefaultModel,
      draftThread,
      settings.defaultApprovalPolicy,
      settings.defaultEffort,
      settings.defaultFastModel,
    ],
  );

  const deleteThread = useCallback(async (threadId: string) => {
    await window.smolcode.deleteThread(threadId);
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    setActiveThreadId((curr) => (curr === threadId ? null : curr));
  }, []);

  const selectThread = useCallback(async (threadId: string) => {
    setActiveThreadId(threadId);
    setCenterView('thread');
    setThreads((prev) =>
      prev.map((t) => (t.id === threadId ? { ...t, unread: false } : t)),
    );
    try {
      await window.smolcode.updateThread(threadId, { unread: false });
    } catch {
      // Ignore transient update failure
    }
  }, []);

  const refreshVram = useCallback(async () => {
    if (!window.smolcode) return;
    try {
      setVram(await window.smolcode.getVramStatus());
    } catch {
      // Ignore probe error
    }
  }, []);

  const toggleMiniMode = useCallback(async () => {
    const next = !miniWindow;
    setMiniWindow(next);
    if (next) {
      setSidebarOpen(false);
      setRightPanelOpen(false);
    } else {
      setSidebarOpen(true);
    }
    try {
      await window.smolcode?.toggleMiniWindow(next);
    } catch {
      // Ignore in web preview
    }
  }, [miniWindow]);

  const setRightPanelOpenPersisted = useCallback(
    (nextOrFn: boolean | ((prev: boolean) => boolean)) => {
      setRightPanelOpen((prev) => {
        const next = typeof nextOrFn === 'function' ? nextOrFn(prev) : nextOrFn;
        void window.smolcode?.updateSettings({ rightPanelOpen: next }).catch(() => {});
        return next;
      });
    },
    [],
  );

  const openRightPanelTab = useCallback((tab: RightPanelTab) => {
    setRightPanelTab(tab);
    setRightPanelOpen(true);
    void window.smolcode
      ?.updateSettings({ rightPanelTab: tab, rightPanelOpen: true })
      .catch(() => {});
  }, []);

  const persistRightPanelWidth = useCallback((w: number) => {
    const clamped = Math.max(320, Math.min(760, Math.round(w)));
    setRightPanelWidth(clamped);
    void window.smolcode?.updateSettings({ rightPanelWidth: clamped }).catch(() => {});
  }, []);

  const inspectWorkspaceFile = useCallback(
    (target: InspectFileTarget) => {
      setInspectFileTarget(target);
      setRightPanelTab('files');
      setRightPanelOpen(true);
      void window.smolcode
        ?.updateSettings({ rightPanelTab: 'files', rightPanelOpen: true })
        .catch(() => {});
    },
    [],
  );

  return {
    settings,
    resolvedTheme,
    resolvedPreset,
    models,
    providerAccountTier,
    providerStatuses,
    modelCatalogError,
    loadingModels,
    vram,
    projects,
    threads,
    activeThread,
    activeProject,
    activeThreadId,
    skills,
    automations,
    mcpServers,
    centerView,
    settingsTab,
    sidebarOpen,
    sidebarWidth,
    rightPanelOpen,
    rightPanelWidth,
    rightPanelTab,
    inspectFileTarget,
    terminalOpen,
    terminalHeight,
    miniWindow,
    paletteOpen,
    shortcutsOpen,
    toast,
    dismissToast,
    setCenterView,
    setSettingsTab,
    setSidebarOpen,
    setSidebarWidth,
    setRightPanelOpen: setRightPanelOpenPersisted,
    setRightPanelWidth,
    persistRightPanelWidth,
    setRightPanelTab,
    openRightPanelTab,
    setInspectFileTarget,
    inspectWorkspaceFile,
    setTerminalOpen,
    setTerminalHeight,
    setPaletteOpen,
    setShortcutsOpen,
    setProjects,
    setThreads,
    setSkills,
    setAutomations,
    setMcpServers,
    setModels,
    loadModelsForProvider,
    setProviderApiKey,
    clearProviderApiKey,
    showToast,
    updateSettings,
    pickAndOpenProject,
    removeProject,
    startNewThread,
    materializeDraftThread,
    createThread,
    updateThread,
    deleteThread,
    selectThread,
    refreshVram,
    refreshAll,
    toggleMiniMode,
  };
}
