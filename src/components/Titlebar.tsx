import {
  Check,
  ChevronDown,
  Code2,
  ExternalLink,
  FolderOpen,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Network,
  PanelLeft,
  SquarePen,
  SquareTerminal,
  Sun,
  Terminal,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  CenterView,
  PreferredEditor,
  ProjectRecord,
  ThreadRecord,
} from '../shared/types';
import { isDraftThreadId } from '../state/useWorkspaceStore';
import { FrostedSurface } from './Common/FrostedSurface';
import { Tooltip } from './Common/Tooltip';

interface TitlebarProps {
  project: ProjectRecord | null;
  thread: ThreadRecord | null;
  centerView: CenterView;
  theme: 'light' | 'dark';
  sidebarOpen: boolean;
  terminalOpen: boolean;
  swarmOpen?: boolean;
  swarmActiveCount?: number;
  hasSwarm?: boolean;
  miniWindow: boolean;
  preferredEditor: PreferredEditor;
  onToggleSidebar: () => void;
  onToggleTerminal: () => void;
  onToggleSwarm?: () => void;
  onToggleTheme: () => void;
  onToggleMiniWindow: () => void;
  onNewThread: () => void;
  onRenameThread: (title: string) => void;
  onOpenInEditor: (editor: PreferredEditor, persistPreference?: boolean) => void;
}

const EDITORS: Array<{ id: PreferredEditor; label: string; icon: typeof Code2 }> = [
  { id: 'vscode', label: 'VS Code', icon: Code2 },
  { id: 'cursor', label: 'Cursor', icon: Code2 },
  { id: 'windsurf', label: 'Windsurf', icon: Code2 },
  { id: 'explorer', label: 'File Explorer', icon: FolderOpen },
  { id: 'terminal', label: 'External Terminal', icon: Terminal },
];

export function Titlebar({
  project,
  thread,
  centerView,
  theme,
  sidebarOpen,
  terminalOpen,
  swarmOpen = false,
  swarmActiveCount = 0,
  hasSwarm = false,
  miniWindow,
  preferredEditor,
  onToggleSidebar,
  onToggleTerminal,
  onToggleSwarm,
  onToggleTheme,
  onToggleMiniWindow,
  onNewThread,
  onRenameThread,
  onOpenInEditor,
}: TitlebarProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [openMenuOpen, setOpenMenuOpen] = useState(false);
  const openMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (openMenuRef.current && !openMenuRef.current.contains(e.target as Node)) {
        setOpenMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenuOpen]);

  const activeEditorLabel =
    EDITORS.find((ed) => ed.id === preferredEditor)?.label ?? 'Auto-detect';

  const isDraft = !thread || isDraftThreadId(thread.id);

  const startRename = () => {
    if (!thread || isDraft) return;
    setTitleDraft(thread.title);
    setEditingTitle(true);
  };

  const commitRename = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && thread && !isDraft && trimmed !== thread.title) {
      onRenameThread(trimmed);
    }
    setEditingTitle(false);
  };

  const viewLabel =
    centerView === 'skills'
      ? 'Skills'
      : centerView === 'mcp'
        ? 'MCP Servers'
        : centerView === 'automations'
          ? 'Automations'
          : centerView === 'settings'
            ? 'Settings'
            : centerView === 'archived'
              ? 'Archived Threads'
              : null;

  return (
    <header
      className="titlebar"
      role="banner"
      style={openMenuOpen ? { zIndex: 'var(--z-popover)' } : undefined}
    >
      <div className="titlebar-group" style={{ flex: 1, minWidth: 0 }}>
        <Tooltip label="Toggle sidebar" shortcut="Ctrl+B">
          <button
            type="button"
            className="titlebar-icon-btn pressable"
            aria-pressed={sidebarOpen}
            onClick={onToggleSidebar}
            aria-label="Toggle sidebar (Ctrl+B)"
          >
            <PanelLeft size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </Tooltip>

        {!sidebarOpen && (
          <Tooltip label="New thread" shortcut="Ctrl+N">
            <button
              type="button"
              className="titlebar-icon-btn pressable ag-inline-reveal"
              onClick={onNewThread}
              aria-label="New thread (Ctrl+N)"
            >
              <SquarePen size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </Tooltip>
        )}

        <div
          key={
            viewLabel
              ? `view:${viewLabel}`
              : `crumb:${thread?.id ?? 'none'}:${project?.id ?? 'none'}`
          }
          className="ag-titlebar-crumb ag-crumb-fade"
        >
          {viewLabel ? (
            <span className="ag-titlebar-title" style={{ cursor: 'default' }}>
              {viewLabel}
            </span>
          ) : (
            <>
              {project && (
                <>
                  <span className="ag-titlebar-workspace codex-hide-mini" title={project.rootPath}>
                    {project.name}
                  </span>
                  <span className="ag-titlebar-sep codex-hide-mini" aria-hidden="true">
                    /
                  </span>
                </>
              )}

              {thread && !isDraft && editingTitle ? (
                <input
                  autoFocus
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') setEditingTitle(false);
                  }}
                  aria-label="Rename active thread"
                  style={{
                    height: 24,
                    padding: '0 8px',
                    borderRadius: 6,
                    border: '1px solid var(--border-strong)',
                    background: 'var(--bg-canvas)',
                    fontSize: 'calc(12.5px * var(--text-scale, 1))',
                    fontWeight: 500,
                    maxWidth: 280,
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="ag-titlebar-title"
                  onClick={startRename}
                  disabled={isDraft}
                  title={isDraft ? undefined : 'Click to rename thread'}
                  style={{ cursor: isDraft ? 'default' : 'text' }}
                >
                  {thread ? thread.title : project ? 'New thread' : 'SmolCode'}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="titlebar-group" style={{ position: 'relative', flexShrink: 0 }}>
        {project && (
          <div ref={openMenuRef} className="codex-hide-mini" style={{ position: 'relative', display: 'flex' }}>
            <div className="ag-split-pill">
              <button
                type="button"
                className="ag-split-pill-main pressable"
                onClick={() => onOpenInEditor(preferredEditor, false)}
                title={`Open active workspace in ${activeEditorLabel}`}
              >
                <ExternalLink size={12} strokeWidth={1.85} aria-hidden="true" />
                <span>Open</span>
              </button>
              <span className="ag-split-pill-divider" aria-hidden="true" />
              <button
                type="button"
                className="ag-split-pill-caret pressable"
                onClick={() => setOpenMenuOpen((v) => !v)}
                aria-expanded={openMenuOpen}
                aria-label="Choose external editor"
              >
                <ChevronDown size={11.5} strokeWidth={1.85} aria-hidden="true" />
              </button>
            </div>

            {openMenuOpen && (
              <FrostedSurface
                variant="popover"
                cornerRadius={10}
                className="codex-popover"
                role="menu"
                aria-label="Open workspace in"
                style={{
                  position: 'absolute',
                  top: 32,
                  right: 0,
                  width: 196,
                  padding: 4,
                  zIndex: 'var(--z-popover)',
                  '--transform-origin': 'top right',
                } as React.CSSProperties}
              >
                {EDITORS.map((ed) => {
                  const Icon = ed.icon;
                  const isPreferred = ed.id === preferredEditor;
                  return (
                    <button
                      key={ed.id}
                      type="button"
                      role="menuitem"
                      className="pressable hover-surface"
                      onClick={() => {
                        onOpenInEditor(ed.id, true);
                        setOpenMenuOpen(false);
                      }}
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 8px',
                        border: 'none',
                        borderRadius: 6,
                        background: isPreferred ? 'var(--bg-surface-active)' : 'transparent',
                        color: 'var(--text-primary)',
                        fontSize: 'calc(12.5px * var(--text-scale, 1))',
                        textAlign: 'left',
                      }}
                    >
                      <Icon size={13} style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
                      <span style={{ flex: 1 }}>{ed.label}</span>
                      {isPreferred && <Check size={12} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />}
                    </button>
                  );
                })}
              </FrostedSurface>
            )}
          </div>
        )}

        {project && <span className="titlebar-divider codex-hide-mini" aria-hidden="true" />}

        <Tooltip
          label={miniWindow ? 'Expand window' : 'Pop-out mini mode'}
          shortcut="Ctrl+Shift+M"
        >
          <button
            type="button"
            className="titlebar-icon-btn pressable"
            data-active={miniWindow}
            onClick={onToggleMiniWindow}
            aria-label={miniWindow ? 'Expand to full window (Ctrl+Shift+M)' : 'Compact mini window (Ctrl+Shift+M)'}
          >
            {miniWindow ? (
              <Maximize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Minimize2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </Tooltip>

        <Tooltip label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
          <button
            type="button"
            className="titlebar-icon-btn pressable codex-hide-mini"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? (
              <Sun size={15} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Moon size={15} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </Tooltip>

        {hasSwarm && onToggleSwarm && (
          <Tooltip label="Toggle Swarm Mission Control">
            <button
              type="button"
              className="ag-ghost-btn pressable"
              data-active={swarmOpen}
              onClick={onToggleSwarm}
              aria-label="Toggle Swarm Mission Control"
              style={{
                height: 26,
                padding: '0 8px',
                borderRadius: 7,
                fontSize: 'calc(11.5px * var(--text-scale, 1))',
              }}
            >
              <Network size={12.5} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
              <span>Swarm</span>
              {swarmActiveCount > 0 && (
                <Loader2 size={11} className="spin-subtle" style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
              )}
            </button>
          </Tooltip>
        )}

        <Tooltip label="Toggle terminal" shortcut="Ctrl+J">
          <button
            type="button"
            className="titlebar-icon-btn pressable"
            data-active={terminalOpen}
            onClick={onToggleTerminal}
            aria-label="Toggle terminal (Ctrl+J)"
          >
            <SquareTerminal size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
    </header>
  );
}
