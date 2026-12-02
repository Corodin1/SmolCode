import { useCallback, useEffect, useRef, useState } from 'react';
import { FrostedSurface } from './components/Common/FrostedSurface';
import { Composer } from './components/Composer/Composer';
import { CommandPalette, type PaletteCommand } from './components/Modals/CommandPalette';
import { FilePreviewModal, type FilePreviewTarget } from './components/Modals/FilePreviewModal';
import { ShortcutsModal } from './components/Modals/ShortcutsModal';
import { UndoConfirmModal } from './components/Modals/UndoConfirmModal';
import { Sidebar } from './components/Sidebar/Sidebar';
import { SwarmMissionControl } from './components/Swarm/SwarmMissionControl';
import { TerminalDrawer } from './components/Terminal/TerminalDrawer';
import { NewThreadHero } from './components/Thread/NewThreadHero';
import { ThreadView } from './components/Thread/ThreadView';
import { Titlebar } from './components/Titlebar';
import { ArchivedThreadsView } from './components/Views/ArchivedThreadsView';
import { AutomationsView } from './components/Views/AutomationsView';
import { McpView } from './components/Views/McpView';
import { SettingsView } from './components/Views/SettingsView';
import { SkillsView } from './components/Views/SkillsView';
import type { ApprovalRequest, ComposerChip, ThreadRecord } from './shared/types';
import { useAgentStream } from './state/useAgentStream';
import { isDraftThreadId, useWorkspaceStore } from './state/useWorkspaceStore';
import { playCompletionChime } from './utils/audio-notify';

export function App() {
  const ws = useWorkspaceStore();
  const {
    setThreads,
    activeThreadId,
    refreshVram,
    settings,
  } = ws;
  const [draggingPane, setDraggingPane] = useState<'sidebar' | 'terminal' | 'swarm' | null>(
    null,
  );
  const [composerRevision, setComposerRevision] = useState(0);
  const [dockSettling, setDockSettling] = useState(false);
  const [filePreviewTarget, setFilePreviewTarget] = useState<FilePreviewTarget | null>(null);
  const [undoTargetTurnId, setUndoTargetTurnId] = useState<string | null>(null);
  const [swarmOpen, setSwarmOpen] = useState(false);
  const [swarmWidth, setSwarmWidth] = useState(390);
  const [selectedSwarmTurnId, setSelectedSwarmTurnId] = useState<string | null>(null);
  const lastAutoOpenedSwarmRef = useRef<string | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const composerDockRef = useRef<HTMLDivElement | null>(null);

  const handleThreadPatchLocal = useCallback(
    (threadId: string, patch: Partial<ThreadRecord>) => {
      setThreads((prev) =>
        prev.map((t) => (t.id === threadId ? { ...t, ...patch } : t)),
      );
    },
    [setThreads],
  );

  const handleThreadReplaced = useCallback(
    (thread: ThreadRecord) => {
      setThreads((prev) => prev.map((t) => (t.id === thread.id ? thread : t)));
    },
    [setThreads],
  );

  const handleTurnFinished = useCallback(
    (threadId: string, threadTitle?: string) => {
      if (threadId === activeThreadId) {
        void refreshVram();
      }
      if (settings.soundOnComplete) {
        playCompletionChime();
      }
      if (settings.notifyOnComplete && threadId !== activeThreadId) {
        void window.smolcode?.showDesktopNotification(
          'SmolCode finished a task',
          threadTitle || 'Background thread completed',
        );
      }
    },
    [activeThreadId, refreshVram, settings.notifyOnComplete, settings.soundOnComplete],
  );

  const handleApprovalRequested = useCallback(
    (req: ApprovalRequest) => {
      if (settings.notifyOnComplete && req.threadId !== activeThreadId) {
        void window.smolcode?.showDesktopNotification(
          'SmolCode needs approval',
          req.commandOrPath,
        );
      }
    },
    [activeThreadId, settings.notifyOnComplete],
  );

  const stream = useAgentStream({
    activeThreadId: ws.activeThreadId,
    onThreadStatusChange: handleThreadPatchLocal,
    onThreadReplaced: handleThreadReplaced,
    onTurnFinished: handleTurnFinished,
    onApprovalRequested: handleApprovalRequested,
  });

  const latestTelemetry =
    [...stream.turns].reverse().find((t) => t.telemetry)?.telemetry ?? null;
  const latestSwarmTurn = [...stream.turns].reverse().find((t) => Boolean(t.swarm)) ?? null;
  const activeSwarmTurn =
    (selectedSwarmTurnId
      ? stream.turns.find((t) => t.id === selectedSwarmTurnId && Boolean(t.swarm))
      : null) ?? latestSwarmTurn;
  const activeSwarm = activeSwarmTurn?.swarm ?? null;
  const activeSwarmWorkingCount =
    activeSwarm?.workers.filter(
      (w) => w.status === 'working' || w.status === 'queued' || w.status === 'waiting',
    ).length ?? 0;

  useEffect(() => {
    if (!activeSwarm) return;
    if (
      ws.settings.showSwarmPaneAuto !== false &&
      activeSwarm.status === 'running' &&
      lastAutoOpenedSwarmRef.current !== activeSwarm.id
    ) {
      lastAutoOpenedSwarmRef.current = activeSwarm.id;
      setSelectedSwarmTurnId(activeSwarm.turnId);
      setSwarmOpen(true);
    }
  }, [activeSwarm, ws.settings.showSwarmPaneAuto]);

  // Global Codex keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        ws.setPaletteOpen((v) => !v);
      } else if (key === 'b') {
        e.preventDefault();
        ws.setSidebarOpen((v) => !v);
      } else if (key === 'j') {
        e.preventDefault();
        ws.setTerminalOpen((v) => !v);
      } else if (e.shiftKey && key === 'm') {
        e.preventDefault();
        void ws.toggleMiniMode();
      } else if (key === 'n') {
        e.preventDefault();
        if (ws.activeProject) {
          ws.startNewThread(ws.activeProject.id);
        } else {
          void ws.pickAndOpenProject();
        }
      } else if (key === ',') {
        e.preventDefault();
        ws.setSettingsTab('general');
        ws.setCenterView('settings');
      } else if (key === '/') {
        e.preventDefault();
        ws.setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [ws]);

  // Pointer-capture drag resizing
  useEffect(() => {
    if (!draggingPane) return;
    const onMove = (e: PointerEvent) => {
      if (draggingPane === 'sidebar') {
        ws.setSidebarWidth(Math.max(210, Math.min(360, e.clientX)));
      } else if (draggingPane === 'terminal') {
        ws.setTerminalHeight(Math.max(130, Math.min(460, window.innerHeight - e.clientY)));
      } else if (draggingPane === 'swarm') {
        setSwarmWidth(Math.max(320, Math.min(640, window.innerWidth - e.clientX)));
      }
    };
    const onUp = () => setDraggingPane(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [draggingPane, ws]);

  const isEmptyActiveThread = Boolean(
    ws.activeProject && ws.activeThread && stream.turns.length === 0,
  );

  // Keep --composer-dock-height synced with floating Composer size for scroll-under clearance
  useEffect(() => {
    const stageEl = stageRef.current;
    const dockEl = composerDockRef.current;
    if (!stageEl) return;
    if (!dockEl) {
      stageEl.style.setProperty(
        '--composer-dock-height',
        ws.centerView === 'thread' && ws.activeThread && !isEmptyActiveThread ? '136px' : '0px',
      );
      return;
    }
    const syncDockHeight = () => {
      const h = Math.ceil(dockEl.getBoundingClientRect().height);
      if (h > 0) {
        stageEl.style.setProperty('--composer-dock-height', `${h}px`);
      }
    };
    syncDockHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncDockHeight);
    ro.observe(dockEl);
    return () => ro.disconnect();
  }, [
    ws.activeThread,
    ws.activeProject?.id,
    ws.centerView,
    isEmptyActiveThread,
    composerRevision,
  ]);

  useEffect(() => {
    if (!dockSettling) return;
    const timer = setTimeout(() => setDockSettling(false), 380);
    return () => clearTimeout(timer);
  }, [dockSettling]);

  const sendPromptFromActiveContext = async (
    content: string,
    chips?: ComposerChip[],
  ) => {
    if (!window.smolcode) return;
    const isEmptyTransition = stream.turns.length === 0;
    if (isEmptyTransition) {
      setDockSettling(true);
    }
    const targetId = ws.activeThreadId
      ? ws.activeThreadId
      : (await ws.materializeDraftThread())?.id ?? null;
    if (!targetId) {
      setDockSettling(false);
      return;
    }
    await window.smolcode.sendPrompt({
      threadId: targetId,
      content,
      chips,
    });
  };

  const handleSlashAction = async (cmdName: string) => {
    const th = ws.activeThread;
    if (cmdName === 'new') {
      if (ws.activeProject) ws.startNewThread(ws.activeProject.id);
      else void ws.pickAndOpenProject();
      return;
    }
    if (cmdName === 'skills') {
      ws.setCenterView('skills');
      return;
    }
    if (cmdName === 'mcp') {
      ws.setCenterView('mcp');
      return;
    }
    if (!th) return;

    if (cmdName === 'plan') {
      await ws.updateThread(th.id, {
        interactionMode: th.interactionMode === 'plan' ? 'build' : 'plan',
      });
      return;
    }
    if (cmdName === 'compact') {
      if (isDraftThreadId(th.id)) return;
      await window.smolcode.compactThread(th.id);
      const reloaded = await window.smolcode.listTurns(th.id);
      stream.setTurns(reloaded);
      ws.showToast('Thread context compacted');
      return;
    }
    if (cmdName === 'init') {
      await sendPromptFromActiveContext(
        'Analyze this repository structure, test/build scripts, and conventions, then create or update AGENTS.md at the project root.',
      );
    }
  };

  const paletteCommands: PaletteCommand[] = [
    {
      id: 'cmd-new-thread',
      label: 'New Thread',
      group: 'Workspace',
      shortcut: 'Ctrl+N',
      run: () => {
        if (ws.activeProject) ws.startNewThread(ws.activeProject.id);
        else void ws.pickAndOpenProject();
      },
    },
    {
      id: 'cmd-open-folder',
      label: 'Open Project Folder',
      group: 'Workspace',
      run: () => void ws.pickAndOpenProject(),
    },
    {
      id: 'cmd-skills',
      label: 'Browse Skills',
      group: 'Navigation',
      run: () => ws.setCenterView('skills'),
    },
    {
      id: 'cmd-mcp',
      label: 'Browse MCP Servers',
      group: 'Navigation',
      run: () => ws.setCenterView('mcp'),
    },
    {
      id: 'cmd-automations',
      label: 'Open Automations',
      group: 'Navigation',
      run: () => ws.setCenterView('automations'),
    },
    {
      id: 'cmd-archived',
      label: 'Archived Threads',
      group: 'Navigation',
      run: () => ws.setCenterView('archived'),
    },
    {
      id: 'cmd-toggle-sidebar',
      label: 'Toggle Sidebar',
      group: 'View',
      shortcut: 'Ctrl+B',
      run: () => ws.setSidebarOpen((v) => !v),
    },
    {
      id: 'cmd-toggle-terminal',
      label: 'Toggle Integrated Terminal',
      group: 'View',
      shortcut: 'Ctrl+J',
      run: () => ws.setTerminalOpen((v) => !v),
    },
    {
      id: 'cmd-mini-window',
      label: 'Toggle Pop-out Mini Window',
      group: 'View',
      shortcut: 'Ctrl+Shift+M',
      run: () => void ws.toggleMiniMode(),
    },
    {
      id: 'cmd-toggle-theme',
      label: `Switch to ${ws.resolvedTheme === 'dark' ? 'Light' : 'Dark'} Theme`,
      group: 'Appearance',
      run: () =>
        void ws.updateSettings({
          theme: ws.resolvedTheme === 'dark' ? 'light' : 'dark',
          ...(ws.settings.activeCustomThemeId ? { activeCustomThemeId: null } : {}),
        }),
    },
    {
      id: 'cmd-settings',
      label: 'Open Settings',
      group: 'Preferences',
      shortcut: 'Ctrl+,',
      run: () => {
        ws.setSettingsTab('general');
        ws.setCenterView('settings');
      },
    },
    {
      id: 'cmd-shortcuts',
      label: 'Keyboard Shortcuts',
      group: 'Help',
      shortcut: 'Ctrl+/',
      run: () => ws.setShortcutsOpen(true),
    },
  ];

  const activeWorkdir = ws.activeProject?.rootPath ?? '';

  return (
    <div className="app-shell">
      <Titlebar
        project={ws.activeProject}
        thread={ws.activeThread}
        centerView={ws.centerView}
        theme={ws.resolvedTheme}
        sidebarOpen={ws.sidebarOpen}
        terminalOpen={ws.terminalOpen}
        swarmOpen={swarmOpen && Boolean(activeSwarm)}
        swarmActiveCount={activeSwarmWorkingCount}
        hasSwarm={Boolean(activeSwarm)}
        miniWindow={ws.miniWindow}
        preferredEditor={ws.settings.preferredEditor}
        onToggleSidebar={() => ws.setSidebarOpen((v) => !v)}
        onToggleTerminal={() => ws.setTerminalOpen((v) => !v)}
        onToggleSwarm={() => setSwarmOpen((v) => !v)}
        onToggleTheme={() =>
          void ws.updateSettings({
            theme: ws.resolvedTheme === 'dark' ? 'light' : 'dark',
            ...(ws.settings.activeCustomThemeId ? { activeCustomThemeId: null } : {}),
          })
        }
        onToggleMiniWindow={() => void ws.toggleMiniMode()}
        onNewThread={() => {
          if (ws.activeProject) ws.startNewThread(ws.activeProject.id);
          else void ws.pickAndOpenProject();
        }}
        onRenameThread={(title) => {
          if (ws.activeThread && !isDraftThreadId(ws.activeThread.id)) {
            void ws.updateThread(ws.activeThread.id, { title });
          }
        }}
        onOpenInEditor={(editor, persistPreference) => {
          if (!activeWorkdir) return;
          void window.smolcode?.openInEditor(activeWorkdir, editor).then((res) => {
            if (persistPreference && res?.ok && editor !== ws.settings.preferredEditor) {
              void ws.updateSettings({ preferredEditor: editor });
            }
            if (res?.message) ws.showToast(res.message);
          });
        }}
      />

      <div className="workspace-body">
        {ws.sidebarOpen && (
          <>
            <Sidebar
              width={ws.sidebarWidth}
              centerView={ws.centerView}
              projects={ws.projects}
              threads={ws.threads}
              activeThreadId={ws.activeThreadId}
              skillsCount={ws.skills.length}
              mcpCount={ws.mcpServers.length}
              enabledMcpCount={ws.mcpServers.filter((s) => s.enabled).length}
              automationsCount={ws.automations.length}
              onNewThread={(pid) => {
                const target = pid ?? ws.activeProject?.id;
                if (target) ws.startNewThread(target);
                else void ws.pickAndOpenProject();
              }}
              onAddProject={() => void ws.pickAndOpenProject()}
              onRemoveProject={(pid) => void ws.removeProject(pid)}
              onOpenProjectEnv={(_pid) => {
                ws.setSettingsTab('environments');
                ws.setCenterView('settings');
              }}
              onToggleProject={(pid, collapsed) => {
                ws.setProjects((prev) =>
                  prev.map((p) => (p.id === pid ? { ...p, collapsed } : p)),
                );
                void window.smolcode?.setProjectCollapsed(pid, collapsed);
              }}
              onSelectThread={(tid) => void ws.selectThread(tid)}
              onRenameThread={(tid, title) => void ws.updateThread(tid, { title })}
              onTogglePin={(th) => void ws.updateThread(th.id, { pinned: !th.pinned })}
              onArchiveThread={(tid, archived) => void ws.updateThread(tid, { archived })}
              onDeleteThread={(tid) => void ws.deleteThread(tid)}
              onNavigateView={(view) => ws.setCenterView(view)}
              onOpenShortcuts={() => ws.setShortcutsOpen(true)}
            />
            <div
              className="resize-handle-v"
              data-dragging={draggingPane === 'sidebar'}
              onPointerDown={() => setDraggingPane('sidebar')}
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
            />
          </>
        )}

        <main className="center-column">
          {ws.centerView !== 'thread' ? (
            <div
              key={ws.centerView}
              className="ag-view-enter"
              style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
            >
              {ws.centerView === 'skills' ? (
            <SkillsView
              project={ws.activeProject}
              skills={ws.skills}
              onBack={() => ws.setCenterView('thread')}
              onUseSkill={(sk) => {
                if (ws.activeThread) {
                  const chip = {
                    id: `skill:${sk.name}`,
                    kind: 'skill' as const,
                    label: `/${sk.name}`,
                    skillName: sk.name,
                  };
                  const existing = ws.activeThread.draftChips ?? [];
                  if (!existing.some((c) => c.id === chip.id)) {
                    void ws.updateThread(ws.activeThread.id, {
                      draftChips: [...existing, chip],
                    });
                  }
                }
                ws.setCenterView('thread');
              }}
              onCreateSkill={async (input) => {
                const created = await window.smolcode.createSkill(input);
                const refreshed = await window.smolcode.listSkills(ws.activeProject?.id);
                ws.setSkills(refreshed);
                ws.showToast(`Created skill /${created.name}`);
              }}
              onUpdateSkill={async (input) => {
                const updated = await window.smolcode.updateSkill(input);
                const refreshed = await window.smolcode.listSkills(ws.activeProject?.id);
                ws.setSkills(refreshed);
                ws.showToast(`Updated skill /${updated.name}`);
              }}
              onDeleteSkill={async (sourcePath, projectId) => {
                await window.smolcode.deleteSkill(sourcePath, projectId);
                const refreshed = await window.smolcode.listSkills(projectId);
                ws.setSkills(refreshed);
                ws.showToast('Deleted skill');
              }}
              onGenerateWithAi={() => {
                if (ws.activeThread) {
                  const chip = {
                    id: 'skill:skill-creator',
                    kind: 'skill' as const,
                    label: '/skill-creator',
                    skillName: 'skill-creator',
                  };
                  const existing = ws.activeThread.draftChips ?? [];
                  void ws.updateThread(ws.activeThread.id, {
                    draftChips: existing.some((c) => c.id === chip.id)
                      ? existing
                      : [...existing, chip],
                    draftText:
                      'Inspect this workspace and create a reusable skill in .smolcode/skills/ for: ',
                  });
                  setComposerRevision((r) => r + 1);
                }
                ws.setCenterView('thread');
              }}
            />
          ) : ws.centerView === 'mcp' ? (
            <McpView
              project={ws.activeProject}
              mcpServers={ws.mcpServers}
              onBack={() => ws.setCenterView('thread')}
              onSaveMcpServer={async (srv) => {
                const saved = await window.smolcode.saveMcpServer(srv);
                ws.setMcpServers((prev) =>
                  prev.some((s) => s.id === saved.id)
                    ? prev.map((s) => (s.id === saved.id ? saved : s))
                    : [...prev, saved],
                );
                return saved;
              }}
              onDeleteMcpServer={async (id) => {
                await window.smolcode.deleteMcpServer(id);
                ws.setMcpServers((prev) => prev.filter((s) => s.id !== id));
                ws.showToast('Deleted MCP server');
              }}
              onTestMcpServer={async (id) => {
                const tested = await window.smolcode.testMcpServer(id);
                ws.setMcpServers((prev) =>
                  prev.map((s) => (s.id === tested.id ? tested : s)),
                );
                if (tested.lastStatus === 'ok') {
                  ws.showToast(`${tested.name}: ${tested.tools?.length ?? 0} tools ready`);
                } else if (tested.lastError) {
                  ws.showToast(`${tested.name} connection failed`);
                }
                return tested;
              }}
              onScaffoldMcpServer={async (input) => {
                const created = await window.smolcode.scaffoldMcpServer(input);
                ws.setMcpServers((prev) =>
                  prev.some((s) => s.id === created.id)
                    ? prev.map((s) => (s.id === created.id ? created : s))
                    : [...prev, created],
                );
                ws.showToast(`Created MCP server "${created.name}"`);
                return created;
              }}
              onRestoreDefaults={async () => {
                const refreshed = await window.smolcode.restoreDefaultMcpServers();
                ws.setMcpServers(refreshed);
                ws.showToast('Default MCP servers restored');
              }}
              onCreateWithAi={() => {
                if (ws.activeThread) {
                  void ws.updateThread(ws.activeThread.id, {
                    draftText:
                      'Build a custom local Node.js stdio MCP server in .smolcode/mcp/ (implementing initialize, tools/list, and tools/call over JSON-RPC 2.0) for: ',
                  });
                  setComposerRevision((r) => r + 1);
                }
                ws.setCenterView('thread');
              }}
              onOpenSourceFile={(filePath) => {
                void window.smolcode
                  ?.openInEditor(filePath, ws.settings.preferredEditor)
                  .then((res) => {
                    if (res?.message) ws.showToast(res.message);
                  });
              }}
            />
          ) : ws.centerView === 'automations' ? (
            <AutomationsView
              project={ws.activeProject}
              projects={ws.projects}
              automations={ws.automations}
              onBack={() => ws.setCenterView('thread')}
              onSaveAutomation={async (rule) => {
                const saved = await window.smolcode.saveAutomation(rule);
                ws.setAutomations((prev) =>
                  prev.some((a) => a.id === saved.id)
                    ? prev.map((a) => (a.id === saved.id ? saved : a))
                    : [...prev, saved],
                );
              }}
              onDeleteAutomation={async (id) => {
                await window.smolcode.deleteAutomation(id);
                ws.setAutomations((prev) => prev.filter((a) => a.id !== id));
              }}
              onRunAutomationNow={async (id) => {
                await window.smolcode.runAutomationNow(id);
                await ws.refreshAll();
              }}
              onOpenThread={(tid) => void ws.selectThread(tid)}
            />
          ) : ws.centerView === 'settings' ? (
            <SettingsView
              tab={ws.settingsTab}
              onChangeTab={ws.setSettingsTab}
              settings={ws.settings}
              models={ws.models}
              providerAccountTier={ws.providerAccountTier}
              providerStatuses={ws.providerStatuses}
              modelCatalogError={ws.modelCatalogError}
              loadingModels={ws.loadingModels}
              vram={ws.vram}
              projects={ws.projects}
              activeProject={ws.activeProject}
              onBack={() => ws.setCenterView('thread')}
              onSaveSettings={async (patch) => {
                await ws.updateSettings(patch);
              }}
              onRefreshModels={async () => {
                await ws.loadModelsForProvider(ws.settings);
              }}
              onSetProviderApiKey={ws.setProviderApiKey}
              onClearProviderApiKey={ws.clearProviderApiKey}
            />
          ) : ws.centerView === 'archived' ? (
            <ArchivedThreadsView
              threads={ws.threads}
              projects={ws.projects}
              onBack={() => ws.setCenterView('thread')}
              onUnarchive={(tid) => {
                void ws.updateThread(tid, { archived: false });
                void ws.selectThread(tid);
              }}
              onDelete={(tid) => void ws.deleteThread(tid)}
            />
              ) : null}
            </div>
          ) : (
            (() => {
              const activeModelMeta = ws.models.find(
                (m) => m.name === ws.activeThread?.mainModel,
              );
              const resolvedContextBudget =
                (latestTelemetry?.mainModelUsed &&
                latestTelemetry.mainModelUsed !== ws.activeThread?.mainModel &&
                activeModelMeta?.contextLength
                  ? activeModelMeta.contextLength
                  : latestTelemetry?.contextBudget) ??
                activeModelMeta?.contextLength ??
                16384;
              const lastTurn = stream.turns[stream.turns.length - 1];
              const isThreadBusy =
                ws.activeThread?.status === 'scouting' ||
                ws.activeThread?.status === 'thinking' ||
                ws.activeThread?.status === 'verifying' ||
                ws.activeThread?.status === 'queued' ||
                ws.activeThread?.status === 'awaiting_input';
              const activeAssistantTurn =
                isThreadBusy && lastTurn?.role === 'assistant' ? lastTurn : null;
              const composerEl = ws.activeThread && (
                <Composer
                  key={`${isEmptyActiveThread ? `empty:${ws.activeProject?.id ?? 'none'}` : ws.activeThread.id}:${composerRevision}`}
                  dockRef={composerDockRef}
                  centered={isEmptyActiveThread}
                  dockSettling={dockSettling}
                  thread={ws.activeThread}
                  activeTurn={activeAssistantTurn}
                  models={ws.models}
                  skills={ws.skills}
                  vram={ws.vram}
                  latestTelemetry={latestTelemetry}
                  inferenceProvider={ws.settings.inferenceProvider ?? 'local'}
                  providerAccountTier={ws.providerAccountTier}
                  toolSystem={ws.settings.toolSystem ?? 'smolcode'}
                  modelCatalogError={ws.modelCatalogError}
                  showAdvancedDualModel={ws.settings.showAdvancedDualModel}
                  pinFastToCpu={ws.settings.pinFastToCpu}
                  activeContextTokens={latestTelemetry?.activeContextTokens ?? 0}
                  contextBudget={resolvedContextBudget}
                  imageGenSize={ws.settings.imageGenDefaultSize}
                  onChangeImageGenSize={(size) =>
                    void ws.updateSettings({ imageGenDefaultSize: size })
                  }
                  onOpenModelSettings={() => {
                    ws.setSettingsTab('models');
                    ws.setCenterView('settings');
                  }}
                  onUpdateThread={(patch) => void ws.updateThread(ws.activeThread!.id, patch)}
                  onSendPrompt={(content, chips) =>
                    void sendPromptFromActiveContext(content, chips)
                  }
                  onSteerThread={(content, chips) =>
                    void window.smolcode.steerThread({
                      threadId: ws.activeThread!.id,
                      content,
                      chips,
                    })
                  }
                  onEnqueuePrompt={(content, chips) => {
                    void window.smolcode
                      .enqueuePrompt({
                        threadId: ws.activeThread!.id,
                        content,
                        chips,
                      })
                      .then(handleThreadReplaced);
                  }}
                  onRemoveQueuedPrompt={(queueId) => {
                    void window.smolcode
                      .removeQueuedPrompt(ws.activeThread!.id, queueId)
                      .then(handleThreadReplaced);
                  }}
                  onStopThread={() => void window.smolcode.stopThread(ws.activeThread!.id)}
                  onSlashAction={(cmd) => void handleSlashAction(cmd)}
                  onAttachFiles={() => {
                    if (!ws.activeThread) return;
                    void window.smolcode
                      .pickAttachmentFiles(ws.activeThread.projectId)
                      .then((picked) => {
                        if (picked.length > 0 && ws.activeThread) {
                          void ws.updateThread(ws.activeThread.id, {
                            draftChips: [...(ws.activeThread.draftChips ?? []), ...picked],
                          });
                        }
                      });
                  }}
                  onOpenSkills={() => ws.setCenterView('skills')}
                />
              );

              return (
                <div
                  ref={stageRef}
                  className="thread-composer-stage"
                  data-centered-empty={isEmptyActiveThread ? 'true' : undefined}
                >
                  {isEmptyActiveThread ? (
                    <>
                      <div className="ag-stage-gradient" aria-hidden="true" />
                      <div
                        key={`empty:${ws.activeProject?.id ?? 'none'}`}
                        className="ag-empty-center-stack ag-empty-stage-enter"
                      >
                        <NewThreadHero
                          embedAboveComposer
                          project={ws.activeProject}
                          thread={ws.activeThread}
                          onQuickPrompt={(prompt) => {
                            void sendPromptFromActiveContext(prompt);
                          }}
                          onOpenProject={() => void ws.pickAndOpenProject()}
                        />
                        {composerEl}
                      </div>
                    </>
                  ) : (
                    <>
                      <div
                        key={`thread:${ws.activeThreadId ?? 'no-project'}`}
                        className="ag-thread-stage-enter"
                        style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
                      >
                        <ThreadView
                          project={ws.activeProject}
                          thread={ws.activeThread}
                          turns={stream.turns}
                          approvals={stream.pendingApprovals}
                          inferenceProvider={ws.settings.inferenceProvider ?? 'local'}
                          toolSystem={ws.settings.toolSystem ?? 'auto'}
                          hybridRouting={ws.settings.hybridRouting}
                          skillsCount={ws.skills.length}
                          mcpCount={ws.mcpServers.filter((s) => s.enabled).length}
                          onOpenModelSettings={() => {
                            ws.setSettingsTab('models');
                            ws.setCenterView('settings');
                          }}
                          onToggleInteractionMode={() => {
                            if (!ws.activeThread) return;
                            void ws.updateThread(ws.activeThread.id, {
                              interactionMode:
                                ws.activeThread.interactionMode === 'plan' ? 'build' : 'plan',
                            });
                          }}
                          onQuickPrompt={(prompt) => {
                            void sendPromptFromActiveContext(prompt);
                          }}
                        onOpenProject={() => void ws.pickAndOpenProject()}
                        onResolveApproval={(reqId, decision) => {
                          stream.clearApproval(reqId);
                          void window.smolcode.resolveApproval(reqId, decision);
                        }}
                        onRestoreSnapshot={(turnId) => {
                          if (!ws.activeThread) return;
                          setUndoTargetTurnId(turnId);
                        }}
                        onForkTurn={async (turnId) => {
                          if (!ws.activeThread) return;
                          const forked = await window.smolcode.forkThreadFromTurn(
                            ws.activeThread.id,
                            turnId,
                          );
                          ws.setThreads((prev) => [forked, ...prev]);
                          void ws.selectThread(forked.id);
                        }}
                        onApprovePlan={async (turnId) => {
                          if (!ws.activeThread) return;
                          stream.markPlanApprovedLocal(turnId);
                          await window.smolcode.approvePlanAndBuild(ws.activeThread.id, turnId);
                        }}
                        onAnswerQuestion={async (turnId, promptId, answers, answersByQuestion) => {
                          if (!ws.activeThread) return;
                          stream.markQuestionAnsweredLocal(turnId, answers, answersByQuestion);
                          await window.smolcode.answerQuestionPrompt(
                            ws.activeThread.id,
                            turnId,
                            promptId,
                            answers,
                            answersByQuestion,
                          );
                        }}
                        onEditUserPrompt={(content) => {
                          if (ws.activeThread) {
                            void ws.updateThread(ws.activeThread.id, { draftText: content });
                            setComposerRevision((r) => r + 1);
                          }
                        }}
                        onPreviewFile={(filePath, startLine, endLine) => {
                          if (!ws.activeProject) return;
                          setFilePreviewTarget({
                            projectId: ws.activeProject.id,
                            filePath,
                            startLine,
                            endLine,
                          });
                        }}
                        onOpenFileInEditor={(filePath) => {
                          if (!ws.activeProject) return;
                          const cleanRel = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
                          const full = `${ws.activeProject.rootPath.replace(/[\\/]+$/, '')}/${cleanRel}`;
                          void window.smolcode?.openInEditor(full, ws.settings.preferredEditor).then((res) => {
                            if (res?.message) ws.showToast(res.message);
                          });
                        }}
                        onRetryToolError={(tool) => {
                          if (!ws.activeThread) return;
                          const detail = tool.liveOutput || tool.resultPreview || tool.argsPreview;
                          const fixPrompt = `Tool "${tool.toolName}" (${tool.summary}) failed:\n${detail.slice(0, 400)}\n\nDiagnose the cause, apply a fix, and verify.`;
                          void window.smolcode?.sendPrompt({
                            threadId: ws.activeThread.id,
                            content: fixPrompt,
                          });
                        }}
                        onSaveGeneratedImage={async (image) => {
                          if (!ws.activeProject) return;
                          const res = await window.smolcode.saveGeneratedImageToWorkspace({
                            projectId: ws.activeProject.id,
                            sourcePath: image.filePath,
                          });
                          ws.showToast(`Saved image to ${res.savedRelPath}`);
                        }}
                        onCopyGeneratedImage={async (image) => {
                          const ok = await window.smolcode.copyGeneratedImageToClipboard(image.filePath);
                          if (ok) ws.showToast('Image copied to clipboard');
                          return ok;
                        }}
                        onReuseImagePrompt={(prompt) => {
                          if (!ws.activeThread) return;
                          const existing = ws.activeThread.draftChips ?? [];
                          const hasImgSkill = existing.some(
                            (c) =>
                              c.kind === 'skill' &&
                              (c.skillName ?? c.label).replace(/^\/+/, '') === 'image-gen',
                          );
                          void ws.updateThread(ws.activeThread.id, {
                            draftText: prompt,
                            ...(hasImgSkill
                              ? {}
                              : {
                                  draftChips: [
                                    ...existing,
                                    {
                                      id: 'skill:image-gen',
                                      kind: 'skill',
                                      label: '/image-gen',
                                      skillName: 'image-gen',
                                    },
                                  ],
                                }),
                          });
                          setComposerRevision((r) => r + 1);
                        }}
                        onOpenSwarm={(turnId) => {
                          setSelectedSwarmTurnId(turnId);
                          setSwarmOpen(true);
                        }}
                      />
                      </div>
                      {composerEl}
                    </>
                  )}
                </div>
              );
            })()
          )}

          {ws.terminalOpen && (
            <>
              <div
                className="resize-handle-h"
                data-dragging={draggingPane === 'terminal'}
                onPointerDown={() => setDraggingPane('terminal')}
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize terminal"
              />
              <TerminalDrawer
                threadId={ws.activeThreadId}
                height={ws.terminalHeight}
                theme={ws.resolvedTheme}
                fontSizeScale={ws.settings.fontSize}
                defaultShell={ws.settings.defaultShell}
                onSendSelectionToComposer={(snippet) => {
                  if (!ws.activeThread) return;
                  void ws.updateThread(ws.activeThread.id, {
                    draftChips: [
                      ...(ws.activeThread.draftChips ?? []),
                      {
                        id: `term:${Date.now()}`,
                        kind: 'terminal',
                        label: `Terminal output`,
                        body: snippet,
                      },
                    ],
                  });
                  ws.setCenterView('thread');
                }}
                onClose={() => ws.setTerminalOpen(false)}
              />
            </>
          )}
        </main>

        {swarmOpen && activeSwarm && ws.centerView === 'thread' && (
          <>
            <div
              className="resize-handle-v"
              data-dragging={draggingPane === 'swarm'}
              onPointerDown={() => setDraggingPane('swarm')}
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize Swarm Mission Control"
            />
            <SwarmMissionControl
              swarm={activeSwarm}
              width={swarmWidth}
              onClose={() => setSwarmOpen(false)}
              onRefreshTurns={async () => {
                if (!ws.activeThreadId || !window.smolcode) return;
                const reloaded = await window.smolcode.listTurns(ws.activeThreadId);
                stream.setTurns(reloaded);
              }}
              onToast={ws.showToast}
            />
          </>
        )}
      </div>

      {ws.toast && (
        <FrostedSurface
          variant="pill"
          cornerRadius={12}
          role="status"
          aria-live="polite"
          className="codex-popover ag-toast"
          style={{
            position: 'fixed',
            bottom: 18,
            right: 20,
            padding: '8px 14px',
            fontSize: 'calc(12.5px * var(--text-scale, 1))',
            zIndex: 'var(--z-tooltip)',
          }}
        >
          <span>{ws.toast.message}</span>
          {ws.toast.actionLabel && ws.toast.onAction && (
            <button
              type="button"
              className="ag-toast-action pressable"
              onClick={() => {
                const fn = ws.toast?.onAction;
                ws.dismissToast();
                fn?.();
              }}
            >
              {ws.toast.actionLabel}
            </button>
          )}
        </FrostedSurface>
      )}

      {ws.paletteOpen && (
        <CommandPalette
          threads={ws.threads}
          skills={ws.skills}
          commands={paletteCommands}
          onSelectThread={(tid) => void ws.selectThread(tid)}
          onSelectSkill={(sk) => {
            if (ws.activeThread) {
              const chip = {
                id: `skill:${sk.name}`,
                kind: 'skill' as const,
                label: `/${sk.name}`,
                skillName: sk.name,
              };
              const existing = ws.activeThread.draftChips ?? [];
              if (!existing.some((c) => c.id === chip.id)) {
                void ws.updateThread(ws.activeThread.id, {
                  draftChips: [...existing, chip],
                });
              }
            }
            ws.setCenterView('thread');
          }}
          onClose={() => ws.setPaletteOpen(false)}
        />
      )}

      {ws.shortcutsOpen && <ShortcutsModal onClose={() => ws.setShortcutsOpen(false)} />}

      {undoTargetTurnId && ws.activeThread && (
        <UndoConfirmModal
          threadId={ws.activeThread.id}
          targetTurnId={undoTargetTurnId}
          onConfirm={async () => {
            const targetThreadId = ws.activeThread?.id;
            if (!targetThreadId) return;
            const res = await window.smolcode.restoreTurnSnapshot(
              targetThreadId,
              undoTargetTurnId,
            );
            const reloaded = await window.smolcode.listTurns(targetThreadId);
            stream.setTurns(reloaded);
            handleThreadPatchLocal(targetThreadId, {
              draftText: res.restoredPrompt,
              draftChips: res.restoredChips,
            });
            setComposerRevision((r) => r + 1);
            setUndoTargetTurnId(null);
            const fileCount = res.restoredFiles.length + res.removedFiles.length;
            ws.showToast(
              `Undid ${res.turnsRemoved} turn${res.turnsRemoved === 1 ? '' : 's'} (${fileCount} file change${fileCount === 1 ? '' : 's'})`,
              {
                label: 'Revert undo',
                onAction: () => {
                  void window.smolcode
                    .revertUndoRollback(targetThreadId, res.redoId)
                    .then(async () => {
                      const restoredTurns = await window.smolcode.listTurns(targetThreadId);
                      stream.setTurns(restoredTurns);
                      setComposerRevision((r) => r + 1);
                      ws.showToast('Undo reverted');
                    });
                },
              },
            );
          }}
          onClose={() => setUndoTargetTurnId(null)}
        />
      )}

      {filePreviewTarget && (
        <FilePreviewModal
          target={filePreviewTarget}
          preferredEditor={ws.settings.preferredEditor}
          onOpenInEditor={(targetPath) => {
            void window.smolcode
              ?.openInEditor(targetPath, ws.settings.preferredEditor)
              .then((res) => {
                if (res?.message) ws.showToast(res.message);
              });
          }}
          onClose={() => setFilePreviewTarget(null)}
        />
      )}
    </div>
  );
}
