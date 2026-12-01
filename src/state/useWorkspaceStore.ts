import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CUSTOM_THEME_VAR_KEYS,
  THEME_PRESETS,
  deriveCustomThemeVariables,
  resolveActiveCustomTheme,
} from '../shared/theme-presets';
import type {
  AppSettings,
  AutomationRule,
  CenterView,
  CloudProvider,
  InferenceProvider,
  McpServerConfig,
  OllamaModelInfo,
  ProjectRecord,
  ProviderKeyStatus,
  SettingsTab,
  SkillEntry,
  ThreadRecord,
  VramStatus,
} from '../shared/types';
import { DEFAULT_APP_SETTINGS } from './defaults';

export function useWorkspaceStore() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [models, setModels] = useState<OllamaModelInfo[]>([]);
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
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [automations, setAutomations] = useState<AutomationRule[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);

  const [centerView, setCenterView] = useState<CenterView>('thread');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(268);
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

  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const activeProject = activeThread
    ? projects.find((p) => p.id === activeThread.projectId) ?? null
    : projects[0] ?? null;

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
        : 'obsidian';

  useEffect(() => {
    const el = document.documentElement;
    const glassMode = settings.glassIntensity ?? 'subtle';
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
    el.setAttribute('data-font-size', settings.fontSize ?? 'md');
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
    ) => {
      const activeProvider = providerOverride ?? loadedSettings.inferenceProvider ?? 'local';
      setModels(catalog);
      if (catalog.length > 0) {
        const providerDefault =
          loadedSettings.defaultModelByProvider?.[activeProvider] ??
          (activeProvider === 'local' ? loadedSettings.defaultMainModel : '');
        const isCurrentValid =
          Boolean(providerDefault) && catalog.some((m) => m.name === providerDefault);
        if (!isCurrentValid) {
          const first = catalog[0].name;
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
          setModelCatalogError(res.error ?? null);
          hydrateModels(loadedSettings, res.models, activeProvider);
          return res.models;
        }
        const catalog = await window.smolcode.listOllamaModels();
        setModelCatalogError(null);
        hydrateModels(loadedSettings, catalog, activeProvider);
        return catalog;
      } catch (err) {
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
    setProjects(loadedProjects);
    setThreads(loadedThreads);
    setActiveThreadId((prev) => {
      if (prev && loadedThreads.some((t) => t.id === prev)) return prev;
      return loadedThreads.find((t) => !t.archived)?.id ?? loadedThreads[0]?.id ?? null;
    });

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
      setProjects(loadedProjects);
      setThreads(loadedThreads);
      setActiveThreadId((prev) => {
        if (prev && loadedThreads.some((t) => t.id === prev)) return prev;
        return loadedThreads.find((t) => !t.archived)?.id ?? loadedThreads[0]?.id ?? null;
      });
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
    if (!activeThreadId || !window.smolcode) return;
    const pid = activeThread?.projectId;
    if (pid) {
      void window.smolcode.listSkills(pid).then(setSkills).catch(() => {});
    }
  }, [activeThread?.projectId, activeThreadId]);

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

  const pickAndOpenProject = useCallback(async () => {
    const project = await window.smolcode.pickProjectFolder();
    if (!project) return null;
    setProjects((prev) =>
      prev.some((p) => p.id === project.id) ? prev : [...prev, project],
    );
    const created = await window.smolcode.createThread({ projectId: project.id });
    setThreads((prev) => [created, ...prev]);
    setActiveThreadId(created.id);
    setCenterView('thread');
    return project;
  }, []);

  const removeProject = useCallback(async (projectId: string) => {
    await window.smolcode.removeProject(projectId);
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    setThreads((prev) => {
      const next = prev.filter((t) => t.projectId !== projectId);
      setActiveThreadId((curr) =>
        curr && next.some((t) => t.id === curr) ? curr : next[0]?.id ?? null,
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

  const threadUpdateSeqRef = useRef<Map<string, number>>(new Map());

  const updateThread = useCallback(
    async (threadId: string, patch: Partial<ThreadRecord>) => {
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
    [],
  );

  const deleteThread = useCallback(async (threadId: string) => {
    await window.smolcode.deleteThread(threadId);
    setThreads((prev) => {
      const next = prev.filter((t) => t.id !== threadId);
      setActiveThreadId((curr) =>
        curr === threadId ? next.find((t) => !t.archived)?.id ?? null : curr,
      );
      return next;
    });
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
    } else {
      setSidebarOpen(true);
    }
    try {
      await window.smolcode?.toggleMiniWindow(next);
    } catch {
      // Ignore in web preview
    }
  }, [miniWindow]);

  return {
    settings,
    resolvedTheme,
    resolvedPreset,
    models,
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
    createThread,
    updateThread,
    deleteThread,
    selectThread,
    refreshVram,
    refreshAll,
    toggleMiniMode,
  };
}
