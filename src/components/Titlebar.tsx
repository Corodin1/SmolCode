import {
  PanelLeft,
  PanelRight,
  SquarePen,
} from 'lucide-react';
import { useState } from 'react';
import type {
  CenterView,
  ProjectRecord,
  ThreadRecord,
} from '../shared/types';
import { isDraftThreadId } from '../state/useWorkspaceStore';
import { Tooltip } from './Common/Tooltip';

interface TitlebarProps {
  project: ProjectRecord | null;
  thread: ThreadRecord | null;
  centerView: CenterView;
  sidebarOpen: boolean;
  rightPanelOpen?: boolean;
  miniWindow?: boolean;
  onToggleSidebar: () => void;
  onToggleRightPanel?: () => void;
  onToggleMiniWindow?: () => void;
  onNewThread: () => void;
  onRenameThread: (title: string) => void;
}

export function Titlebar({
  project,
  thread,
  centerView,
  sidebarOpen,
  rightPanelOpen = false,
  onToggleSidebar,
  onToggleRightPanel,
  onNewThread,
  onRenameThread,
}: TitlebarProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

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
    <header className="titlebar" role="banner">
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

      {/* Minimal Antigravity Top-Right Controls */}
      <div className="titlebar-group" style={{ flexShrink: 0 }}>
        {onToggleRightPanel && (
          <Tooltip label="Toggle right panel" shortcut="Ctrl+Shift+B">
            <button
              type="button"
              className="titlebar-icon-btn ag-panel-toggle-btn pressable codex-hide-mini"
              data-active={rightPanelOpen}
              aria-pressed={rightPanelOpen}
              onClick={onToggleRightPanel}
              aria-label="Toggle right panel (Ctrl+Shift+B)"
            >
              <PanelRight size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </Tooltip>
        )}
      </div>
    </header>
  );
}
