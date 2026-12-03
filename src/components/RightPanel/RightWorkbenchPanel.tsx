import {
  Check,
  Code2,
  File,
  FileCode2,
  FileDiff,
  FolderOpen,
  Globe,
  Home,
  MoreVertical,
  Moon,
  Plus,
  Search,
  Settings,
  SquareTerminal,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  ComposerChip,
  GitRepoSummary,
  InspectFileTarget,
  PreferredEditor,
  ProjectRecord,
  RightPanelTab,
  RightPanelWorkspaceTab,
  RightPanelWorkspaceTabKind,
  SearchSuggestion,
  SwarmSession,
  TurnRecord,
} from '../../shared/types';
import { FrostedSurface } from '../Common/FrostedSurface';
import { Tooltip } from '../Common/Tooltip';
import { SwarmBeeIcon } from '../Swarm/SwarmBeeIcon';
import { SwarmMissionControl } from '../Swarm/SwarmMissionControl';
import { TerminalDrawer } from '../Terminal/TerminalDrawer';
import { BrowserTab } from './BrowserTab';
import { ChangesTab } from './ChangesTab';
import { FilesInspectorTab } from './FilesInspectorTab';

interface RightWorkbenchPanelProps {
  width: number;
  activeTab: RightPanelTab;
  tabs?: RightPanelWorkspaceTab[];
  activeWorkspaceTabId?: string;
  closing?: boolean;
  closed?: boolean;
  instant?: boolean;
  project: ProjectRecord | null;
  thread?: ThreadRecordLike | null;
  turns: TurnRecord[];
  settings: AppSettings;
  resolvedTheme: 'light' | 'dark';
  activeSwarm: SwarmSession | null;
  swarmActiveCount: number;
  gitSummary: GitRepoSummary | null;
  inspectTarget: InspectFileTarget | null;
  terminalOpen: boolean;
  onChangeTab: (tab: RightPanelTab) => void;
  onSelectWorkspaceTab?: (tabId: string) => void;
  onCloseWorkspaceTab?: (tabId: string) => void;
  onOpenWorkspaceTab?: (
    kind: RightPanelWorkspaceTabKind,
    opts?: {
      title?: string;
      filePath?: string;
      startLine?: number;
      endLine?: number;
      url?: string;
    },
  ) => void;
  onDirtyTabChange?: (tabId: string, dirty: boolean) => void;
  onUpdateWorkspaceTab?: (
    tabId: string,
    patch: Partial<RightPanelWorkspaceTab>,
  ) => void;
  onClose: () => void;
  onInspectFile: (filePath: string) => void;
  onAttachChip: (chip: ComposerChip) => void;
  onSendTerminalToComposer?: (text: string) => void;
  onGitSummaryChange: (summary: GitRepoSummary) => void;
  onOpenInEditor: (
    targetPath: string,
    editor: PreferredEditor,
    persistPreference?: boolean,
  ) => void;
  onToggleTerminal: () => void;
  onToggleTheme: () => void;
  onOpenFullSettings: (
    tab?: 'general' | 'appearance' | 'models' | 'environments',
  ) => void;
  onRefreshTurns: () => Promise<void>;
  onToast: (msg: string) => void;
}

type ThreadRecordLike = { id: string; title: string };

const EDITORS: Array<{ id: PreferredEditor; label: string; icon: typeof Code2 }> = [
  { id: 'vscode', label: 'VS Code', icon: Code2 },
  { id: 'cursor', label: 'Cursor', icon: Code2 },
  { id: 'windsurf', label: 'Windsurf', icon: Code2 },
  { id: 'explorer', label: 'File Explorer', icon: FolderOpen },
  { id: 'terminal', label: 'External Terminal', icon: Terminal },
];

const TAB_FALLBACK_TITLES: Record<RightPanelWorkspaceTabKind, string> = {
  changes: 'Review',
  files: 'Files',
  file: 'File',
  terminal: 'Terminal',
  browser: 'Browser',
  swarm: 'Swarm',
};

function renderTabIcon(
  kind: RightPanelWorkspaceTabKind,
  swarmActiveCount: number,
) {
  switch (kind) {
    case 'changes':
      return <FileDiff size={13} aria-hidden="true" />;
    case 'files':
      return <FolderOpen size={13} aria-hidden="true" />;
    case 'file':
      return <FileCode2 size={13} aria-hidden="true" />;
    case 'terminal':
      return <SquareTerminal size={13} aria-hidden="true" />;
    case 'browser':
      return <Globe size={13} aria-hidden="true" />;
    case 'swarm':
      return <SwarmBeeIcon size={13} active={swarmActiveCount > 0} />;
  }
}

export function RightWorkbenchPanel({
  width,
  activeTab,
  tabs = [],
  activeWorkspaceTabId = 'home',
  closing = false,
  closed = false,
  instant = false,
  project,
  thread = null,
  turns,
  settings,
  resolvedTheme,
  activeSwarm,
  swarmActiveCount,
  gitSummary,
  inspectTarget,
  terminalOpen,
  onChangeTab,
  onSelectWorkspaceTab,
  onCloseWorkspaceTab,
  onOpenWorkspaceTab,
  onDirtyTabChange,
  onUpdateWorkspaceTab,
  onClose,
  onInspectFile,
  onAttachChip,
  onSendTerminalToComposer,
  onGitSummaryChange,
  onOpenInEditor,
  onToggleTerminal,
  onToggleTheme,
  onOpenFullSettings,
  onRefreshTurns,
  onToast,
}: RightWorkbenchPanelProps) {
  const [query, setQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchSuggestion[]>([]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [newTabOpen, setNewTabOpen] = useState(false);
  const [showAllTasks, setShowAllTasks] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const newTabRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreOpen && !newTabOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
      if (newTabRef.current && !newTabRef.current.contains(e.target as Node)) {
        setNewTabOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreOpen(false);
        setNewTabOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen, newTabOpen]);

  useEffect(() => {
    const q = query.trim();
    if (!q || !project || !window.smolcode?.searchSymbolsAndFiles) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void window.smolcode
        .searchSymbolsAndFiles(project.id, q)
        .then((hits) => {
          if (!cancelled) setSearchHits(hits.slice(0, 14));
        })
        .catch(() => {
          if (!cancelled) setSearchHits([]);
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, project]);

  const isControlled = Boolean(onSelectWorkspaceTab);

  const effectiveFallbackTab: RightPanelTab =
    activeTab === 'swarm' && !activeSwarm ? 'home' : activeTab;

  // Determine effective open tabs (controlled multi-tab mode never injects phantom fallback tabs)
  const effectiveTabs = useMemo<RightPanelWorkspaceTab[]>(() => {
    if (isControlled || tabs.length > 0) return tabs;
    if (effectiveFallbackTab !== 'home') {
      const kind = (
        effectiveFallbackTab === 'changes' ||
        effectiveFallbackTab === 'files' ||
        effectiveFallbackTab === 'terminal' ||
        effectiveFallbackTab === 'browser' ||
        effectiveFallbackTab === 'swarm'
          ? effectiveFallbackTab
          : 'files'
      ) as RightPanelWorkspaceTabKind;
      return [
        {
          id: `fallback:${kind}`,
          kind,
          title: TAB_FALLBACK_TITLES[kind],
        },
      ];
    }
    return [];
  }, [effectiveFallbackTab, isControlled, tabs]);

  const effectiveActiveId = isControlled
    ? activeWorkspaceTabId
    : tabs.length > 0
      ? activeWorkspaceTabId
      : effectiveFallbackTab !== 'home'
        ? `fallback:${effectiveFallbackTab}`
        : 'home';

  const isHomeActive =
    effectiveActiveId === 'home' ||
    !effectiveTabs.some((t) => t.id === effectiveActiveId);

  const launchTab = (
    kind: RightPanelWorkspaceTabKind,
    opts?: {
      title?: string;
      filePath?: string;
      startLine?: number;
      endLine?: number;
      url?: string;
      forceNew?: boolean;
    },
  ) => {
    if (onOpenWorkspaceTab) {
      onOpenWorkspaceTab(kind, opts);
      return;
    }
    if (kind === 'terminal') {
      onToggleTerminal();
      return;
    }
    if (kind === 'file' && opts?.filePath) {
      onInspectFile(opts.filePath);
      return;
    }
    onChangeTab(kind as RightPanelTab);
  };

  const selectTab = (tabId: string) => {
    if (onSelectWorkspaceTab) {
      onSelectWorkspaceTab(tabId);
    }
    if (tabId === 'home') {
      onChangeTab('home');
    }
  };

  const closeTab = (tabId: string) => {
    if (onCloseWorkspaceTab) {
      onCloseWorkspaceTab(tabId);
      return;
    }
    onChangeTab('home');
  };

  const dirtyCount = gitSummary?.changes.length ?? 0;

  const backgroundTasks = useMemo(() => {
    const items: Array<{
      id: string;
      label: string;
      filePath?: string;
      isSwarm?: boolean;
    }> = [];
    if (activeSwarm) {
      for (const w of activeSwarm.workers) {
        items.push({
          id: `sw:${w.id}`,
          label: `${w.name} — ${w.currentAction || w.status}`,
          isSwarm: true,
        });
      }
    }
    const recentTools = turns
      .flatMap((t) => t.toolCalls ?? [])
      .slice(-8)
      .reverse();
    for (const tc of recentTools) {
      items.push({
        id: `tc:${tc.id}`,
        label: tc.summary || tc.toolName,
        filePath: tc.filePath,
      });
    }
    return items;
  }, [activeSwarm, turns]);

  const visibleTasks = showAllTasks
    ? backgroundTasks
    : backgroundTasks.slice(0, 4);

  const showTabBar = effectiveTabs.length > 0;

  return (
    <aside
      className="right-workbench-panel"
      data-instant={instant ? 'true' : undefined}
      data-closing={closing ? 'true' : undefined}
      data-closed={closed ? 'true' : undefined}
      aria-hidden={closed ? true : undefined}
      style={{ width, '--wb-panel-w': `${width}px` } as React.CSSProperties}
      aria-label="Right Panel"
    >
      {/* Unified Multi-Tab Strip */}
      {showTabBar && (
        <div className="ag-wb-tabbar" role="tablist" aria-label="Workbench tabs">
          <Tooltip label="Panel home">
            <button
              type="button"
              role="tab"
              aria-selected={isHomeActive}
              aria-label="Panel home"
              className="ag-wb-home-btn pressable hover-surface"
              data-active={isHomeActive}
              onClick={() => selectTab('home')}
            >
              <Home size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>Home</span>
            </button>
          </Tooltip>

          <div className="ag-wb-tabs-scroll">
            {effectiveTabs.map((tab) => {
              const isActive = tab.id === effectiveActiveId;
              return (
                <div
                  key={tab.id}
                  className="ag-wb-tab"
                  data-active={isActive}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      closeTab(tab.id);
                    }
                  }}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className="ag-wb-tab-btn"
                    title={tab.filePath ?? tab.url ?? tab.title}
                    onClick={() => selectTab(tab.id)}
                  >
                    <span className="ag-wb-tab-icon">
                      {renderTabIcon(tab.kind, swarmActiveCount)}
                    </span>
                    <span className="ag-wb-tab-label">{tab.title}</span>
                    {tab.dirty && (
                      <span
                        className="ag-wb-tab-dirty"
                        aria-hidden="true"
                        title="Unsaved changes"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    className="ag-wb-tab-close pressable"
                    aria-label={`Close ${tab.title}`}
                    onClick={() => closeTab(tab.id)}
                  >
                    <X size={11.5} aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="ag-wb-tabbar-actions">
            <div ref={newTabRef} style={{ position: 'relative' }}>
              <Tooltip label="Open tab">
                <button
                  type="button"
                  className="titlebar-icon-btn pressable"
                  onClick={() => setNewTabOpen((v) => !v)}
                  aria-expanded={newTabOpen}
                  aria-label="Open new workbench tab"
                >
                  <Plus size={14} strokeWidth={1.8} aria-hidden="true" />
                </button>
              </Tooltip>

              {newTabOpen && (
                <FrostedSurface
                  variant="popover"
                  cornerRadius={10}
                  className="codex-popover"
                  role="menu"
                  aria-label="Open tab menu"
                  style={
                    {
                      position: 'absolute',
                      top: 30,
                      right: 0,
                      width: 176,
                      padding: 4,
                      zIndex: 'var(--z-popover)',
                      '--transform-origin': 'top right',
                    } as React.CSSProperties
                  }
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="ag-menu-item pressable hover-surface"
                    onClick={() => {
                      launchTab('terminal');
                      setNewTabOpen(false);
                    }}
                  >
                    <SquareTerminal size={13} aria-hidden="true" />
                    <span>Terminal</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="ag-menu-item pressable hover-surface"
                    onClick={() => {
                      launchTab('browser', { forceNew: true });
                      setNewTabOpen(false);
                    }}
                  >
                    <Globe size={13} aria-hidden="true" />
                    <span>Built-in Browser</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="ag-menu-item pressable hover-surface"
                    onClick={() => {
                      launchTab('files');
                      setNewTabOpen(false);
                    }}
                  >
                    <FolderOpen size={13} aria-hidden="true" />
                    <span>File Explorer</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="ag-menu-item pressable hover-surface"
                    onClick={() => {
                      launchTab('changes');
                      setNewTabOpen(false);
                    }}
                  >
                    <FileDiff size={13} aria-hidden="true" />
                    <span>Review Changes</span>
                  </button>
                  {activeSwarm && (
                    <button
                      type="button"
                      role="menuitem"
                      className="ag-menu-item pressable hover-surface"
                      onClick={() => {
                        launchTab('swarm');
                        setNewTabOpen(false);
                      }}
                    >
                      <SwarmBeeIcon size={13} active={swarmActiveCount > 0} />
                      <span>Swarm</span>
                    </button>
                  )}
                </FrostedSurface>
              )}
            </div>

            {project && (
              <Tooltip label="Open folder">
                <button
                  type="button"
                  className="titlebar-icon-btn pressable"
                  onClick={() =>
                    onOpenInEditor(project.rootPath, 'explorer', false)
                  }
                  aria-label="Open folder"
                >
                  <FolderOpen size={13.5} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </Tooltip>
            )}

            <Tooltip label="Close panel" shortcut="Ctrl+Shift+B">
              <button
                type="button"
                className="titlebar-icon-btn pressable"
                onClick={onClose}
                aria-label="Close right panel"
              >
                <X size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </div>
      )}

      {/* Home Launcher View */}
      {isHomeActive && (
        <div
          className="ag-panel-home ag-subview-enter"
          data-instant={instant ? 'true' : undefined}
        >
          {/* Search Bar + Overflow Menu */}
          <div className="ag-panel-search-row">
            <div className="ag-panel-search-pill">
              <Search
                size={14}
                className="ag-panel-search-icon"
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  const next = e.target.value;
                  setQuery(next);
                  if (!next.trim()) setSearchHits([]);
                }}
                placeholder="Search files or symbols"
                aria-label="Search files or symbols"
                className="ag-panel-search-input"
              />
              {query && (
                <button
                  type="button"
                  className="ag-mini-icon-btn pressable"
                  onClick={() => {
                    setQuery('');
                    setSearchHits([]);
                  }}
                  aria-label="Clear search"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              )}
            </div>

            <div ref={moreRef} style={{ position: 'relative' }}>
              <Tooltip label="More options">
                <button
                  type="button"
                  className="titlebar-icon-btn pressable"
                  onClick={() => setMoreOpen((v) => !v)}
                  aria-expanded={moreOpen}
                  aria-label="More panel options"
                >
                  <MoreVertical size={15} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </Tooltip>

              {moreOpen && (
                <FrostedSurface
                  variant="popover"
                  cornerRadius={10}
                  className="codex-popover"
                  role="menu"
                  aria-label="Panel options menu"
                  style={
                    {
                      position: 'absolute',
                      top: 32,
                      right: 0,
                      width: 204,
                      padding: 4,
                      zIndex: 'var(--z-popover)',
                      '--transform-origin': 'top right',
                    } as React.CSSProperties
                  }
                >
                  {project && (
                    <>
                      <div className="ag-menu-eyebrow">Open workspace in</div>
                      {EDITORS.map((ed) => {
                        const Icon = ed.icon;
                        const isPreferred = ed.id === settings.preferredEditor;
                        return (
                          <button
                            key={ed.id}
                            type="button"
                            role="menuitem"
                            className="ag-menu-item pressable hover-surface"
                            onClick={() => {
                              onOpenInEditor(project.rootPath, ed.id, true);
                              setMoreOpen(false);
                            }}
                          >
                            <Icon
                              size={13}
                              style={{ color: 'var(--text-secondary)' }}
                              aria-hidden="true"
                            />
                            <span style={{ flex: 1 }}>{ed.label}</span>
                            {isPreferred && (
                              <Check
                                size={12}
                                style={{ color: 'var(--accent-brand)' }}
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })}
                      <div className="ag-menu-sep" />
                    </>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="ag-menu-item pressable hover-surface"
                    onClick={() => {
                      onToggleTheme();
                      setMoreOpen(false);
                    }}
                  >
                    {resolvedTheme === 'dark' ? (
                      <Sun
                        size={13}
                        style={{ color: 'var(--text-secondary)' }}
                        aria-hidden="true"
                      />
                    ) : (
                      <Moon
                        size={13}
                        style={{ color: 'var(--text-secondary)' }}
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      {resolvedTheme === 'dark'
                        ? 'Switch to light theme'
                        : 'Switch to dark theme'}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="ag-menu-item pressable hover-surface"
                    onClick={() => {
                      onOpenFullSettings('general');
                      setMoreOpen(false);
                    }}
                  >
                    <Settings
                      size={13}
                      style={{ color: 'var(--text-secondary)' }}
                      aria-hidden="true"
                    />
                    <span>All Settings...</span>
                  </button>
                </FrostedSurface>
              )}
            </div>
          </div>

          <div className="ag-panel-scroll">
            {query.trim() ? (
              <div className="ag-panel-list">
                {searchHits.length === 0 ? (
                  <div className="ag-panel-muted-row">
                    No matching files or symbols
                  </div>
                ) : (
                  searchHits.map((hit, i) => (
                    <button
                      key={`${hit.filePath}:${hit.symbolName ?? i}`}
                      type="button"
                      className="ag-panel-row ag-row-pressable hover-surface"
                      onClick={() => {
                        launchTab('file', { filePath: hit.filePath });
                        setQuery('');
                        setSearchHits([]);
                      }}
                    >
                      <File
                        size={14}
                        className="ag-panel-row-icon"
                        aria-hidden="true"
                      />
                      <span className="ag-panel-row-label">
                        {hit.symbolName
                          ? `${hit.symbolName} · ${hit.filePath}`
                          : hit.filePath}
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : (
              <>
                {/* Primary Action List */}
                <nav className="ag-panel-list" aria-label="Workbench actions">
                  <button
                    type="button"
                    className="ag-panel-row ag-row-pressable hover-surface"
                    onClick={() => launchTab('changes')}
                  >
                    <FileDiff
                      size={14.5}
                      className="ag-panel-row-icon"
                      aria-hidden="true"
                    />
                    <span className="ag-panel-row-label">Review</span>
                    {dirtyCount > 0 && (
                      <span className="ag-panel-count">{dirtyCount}</span>
                    )}
                  </button>

                  <button
                    type="button"
                    className="ag-panel-row ag-row-pressable hover-surface"
                    onClick={() => launchTab('files')}
                  >
                    <File
                      size={14.5}
                      className="ag-panel-row-icon"
                      aria-hidden="true"
                    />
                    <span className="ag-panel-row-label">Open File</span>
                  </button>

                  <button
                    type="button"
                    className="ag-panel-row ag-row-pressable hover-surface"
                    data-active={terminalOpen}
                    onClick={() => launchTab('terminal')}
                    aria-label="Terminal"
                  >
                    <SquareTerminal
                      size={14.5}
                      className="ag-panel-row-icon"
                      aria-hidden="true"
                    />
                    <span className="ag-panel-row-label">Terminal</span>
                  </button>

                  <button
                    type="button"
                    className="ag-panel-row ag-row-pressable hover-surface"
                    onClick={() => launchTab('browser')}
                  >
                    <Globe
                      size={14.5}
                      className="ag-panel-row-icon"
                      aria-hidden="true"
                    />
                    <span className="ag-panel-row-label">Browser</span>
                  </button>

                  {activeSwarm && (
                    <button
                      type="button"
                      className="ag-panel-row ag-row-pressable hover-surface"
                      onClick={() => launchTab('swarm')}
                    >
                      <SwarmBeeIcon
                        size={14.5}
                        active={swarmActiveCount > 0}
                        className="ag-panel-row-icon"
                      />
                      <span className="ag-panel-row-label">Swarm</span>
                      {swarmActiveCount > 0 && (
                        <span className="status-orb" aria-hidden="true" />
                      )}
                    </button>
                  )}

                  {project && (
                    <button
                      type="button"
                      className="ag-panel-row ag-row-pressable hover-surface"
                      onClick={() =>
                        onOpenInEditor(project.rootPath, 'explorer', false)
                      }
                    >
                      <FolderOpen
                        size={14.5}
                        className="ag-panel-row-icon"
                        aria-hidden="true"
                      />
                      <span className="ag-panel-row-label">Open folder</span>
                    </button>
                  )}
                </nav>

                {/* Background Tasks / Recent Activity Section */}
                {backgroundTasks.length > 0 && (
                  <div className="ag-panel-section">
                    <div className="ag-panel-section-hdr">
                      <span>Background Tasks</span>
                      <span className="ag-panel-count">
                        {backgroundTasks.length}
                      </span>
                    </div>
                    <div className="ag-panel-list">
                      {visibleTasks.map((task) => (
                        <button
                          key={task.id}
                          type="button"
                          className="ag-panel-row ag-row-pressable hover-surface"
                          onClick={() => {
                            if (task.isSwarm) launchTab('swarm');
                            else if (task.filePath) {
                              launchTab('file', { filePath: task.filePath });
                            } else {
                              launchTab('files');
                            }
                          }}
                        >
                          <SquareTerminal
                            size={14}
                            className="ag-panel-row-icon"
                            aria-hidden="true"
                          />
                          <span className="ag-panel-row-label">
                            {task.label}
                          </span>
                        </button>
                      ))}
                    </div>
                    {backgroundTasks.length > 4 && (
                      <button
                        type="button"
                        className="ag-panel-see-all pressable"
                        onClick={() => setShowAllTasks((v) => !v)}
                      >
                        {showAllTasks ? 'Show less' : 'See all'}
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Persistent Tab Panes (keeps Terminal & Browser state alive across tab switches) */}
      {effectiveTabs.map((tab) => {
        const isActive = tab.id === effectiveActiveId;
        const keepMounted = tab.kind === 'terminal' || tab.kind === 'browser';
        if (!isActive && !keepMounted) return null;

        return (
          <div
            key={tab.id}
            role="tabpanel"
            aria-label={tab.title}
            className="ag-wb-tab-pane ag-subview-enter"
            data-instant={instant ? 'true' : undefined}
            style={{
              display: isActive ? 'flex' : 'none',
              flex: 1,
              minHeight: 0,
              flexDirection: 'column',
            }}
          >
            {tab.kind === 'files' && (
              <FilesInspectorTab
                key={project?.id ?? 'none'}
                project={project}
                theme={resolvedTheme}
                preferredEditor={settings.preferredEditor}
                inspectTarget={inspectTarget}
                onOpenFileTab={(target) => launchTab('file', target)}
                onAttachChip={onAttachChip}
                onOpenInEditor={(absPath) =>
                  onOpenInEditor(absPath, settings.preferredEditor, false)
                }
                onToast={onToast}
              />
            )}

            {tab.kind === 'file' && tab.filePath && (
              <FilesInspectorTab
                key={`${project?.id ?? 'none'}:${tab.filePath}`}
                project={project}
                theme={resolvedTheme}
                preferredEditor={settings.preferredEditor}
                inspectTarget={inspectTarget}
                fileOnlyPath={tab.filePath}
                highlightStartLine={tab.startLine}
                highlightEndLine={tab.endLine}
                onDirtyChange={(dirty) => onDirtyTabChange?.(tab.id, dirty)}
                onAttachChip={onAttachChip}
                onOpenInEditor={(absPath) =>
                  onOpenInEditor(absPath, settings.preferredEditor, false)
                }
                onToast={onToast}
              />
            )}

            {tab.kind === 'changes' && (
              <ChangesTab
                key={project?.id ?? 'none'}
                project={project}
                turns={turns}
                theme={resolvedTheme}
                gitSummary={gitSummary}
                onGitSummaryChange={onGitSummaryChange}
                onInspectFile={(filePath) => launchTab('file', { filePath })}
                onAttachChip={onAttachChip}
                onToast={onToast}
              />
            )}

            {tab.kind === 'terminal' && (
              <TerminalDrawer
                embedded
                active={isActive}
                threadId={thread?.id ?? null}
                projectId={project?.id ?? null}
                height={320}
                theme={resolvedTheme}
                fontSizeScale={settings.fontSize}
                defaultShell={settings.defaultShell}
                onSendSelectionToComposer={(snippet) => {
                  if (onSendTerminalToComposer) {
                    onSendTerminalToComposer(snippet);
                  } else {
                    onAttachChip({
                      id: `term:${Date.now()}`,
                      kind: 'terminal',
                      label: 'Terminal output',
                      body: snippet,
                    });
                  }
                }}
                onClose={() => closeTab(tab.id)}
              />
            )}

            {tab.kind === 'browser' && (
              <BrowserTab
                initialUrl={tab.url}
                onAttachChip={onAttachChip}
                onTitleChange={(title, url) =>
                  onUpdateWorkspaceTab?.(tab.id, { title, url })
                }
                onToast={onToast}
              />
            )}

            {tab.kind === 'swarm' &&
              (activeSwarm ? (
                <SwarmMissionControl
                  embedded
                  swarm={activeSwarm}
                  onClose={() => closeTab(tab.id)}
                  onRefreshTurns={onRefreshTurns}
                  onToast={onToast}
                />
              ) : (
                <div className="ag-panel-empty">
                  <SwarmBeeIcon size={24} active={false} />
                  <div className="ag-panel-empty-title">No active swarm</div>
                  <div className="ag-panel-empty-sub">
                    Start a multi-agent swarm from the composer to view live
                    orchestration here.
                  </div>
                </div>
              ))}
          </div>
        );
      })}
    </aside>
  );
}
