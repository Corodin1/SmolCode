import {
  Check,
  Columns2,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  MessageSquarePlus,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Rows2,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import type {
  ComposerChip,
  GitChangeEntry,
  GitFileDiffPayload,
  GitRepoSummary,
  ProjectRecord,
  TurnRecord,
} from '../../shared/types';
import { Tooltip } from '../Common/Tooltip';
import { MonacoCodeSurface } from './MonacoCodeSurface';

interface ChangesTabProps {
  project: ProjectRecord | null;
  turns: TurnRecord[];
  theme: 'light' | 'dark';
  gitSummary: GitRepoSummary | null;
  onGitSummaryChange: (summary: GitRepoSummary) => void;
  onInspectFile: (filePath: string) => void;
  onAttachChip: (chip: ComposerChip) => void;
  onToast: (msg: string) => void;
}

type ChangeFilter = 'all' | 'unstaged' | 'staged';

function badgeForStatus(status: GitChangeEntry['status']): string {
  switch (status) {
    case 'added':
      return 'A';
    case 'deleted':
      return 'D';
    case 'renamed':
      return 'R';
    case 'untracked':
      return '?';
    default:
      return 'M';
  }
}

export function ChangesTab({
  project,
  turns,
  theme,
  gitSummary,
  onGitSummaryChange,
  onInspectFile,
  onAttachChip,
  onToast,
}: ChangesTabProps) {
  const [filter, setFilter] = useState<ChangeFilter>('all');
  const [selectedChange, setSelectedChange] = useState<GitChangeEntry | null>(null);
  const [diffPayload, setDiffPayload] = useState<GitFileDiffPayload | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [sideBySide, setSideBySide] = useState(false);
  const [confirmRevertPath, setConfirmRevertPath] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refreshGit = useCallback(async () => {
    if (!project || !window.smolcode?.getGitSummary) return;
    setRefreshing(true);
    try {
      const next = await window.smolcode.getGitSummary(project.id);
      onGitSummaryChange(next);
    } finally {
      setRefreshing(false);
    }
  }, [onGitSummaryChange, project]);

  const loadDiff = useCallback(
    async (entry: GitChangeEntry) => {
      if (!project || !window.smolcode?.getGitFileDiff) return;
      setSelectedChange(entry);
      setLoadingDiff(true);
      try {
        const res = await window.smolcode.getGitFileDiff(
          project.id,
          entry.relPath,
          entry.staged,
        );
        setDiffPayload(res);
      } catch {
        setDiffPayload(null);
      } finally {
        setLoadingDiff(false);
      }
    },
    [project],
  );

  const threadTouchedFiles = useMemo(() => {
    const seen = new Set<string>();
    for (const turn of turns) {
      for (const f of turn.ledger?.modifiedFiles ?? []) seen.add(f);
      for (const tc of turn.toolCalls ?? []) {
        if (tc.filePath && (tc.linesAdded || tc.linesRemoved || tc.toolName.includes('edit') || tc.toolName.includes('write'))) {
          seen.add(tc.filePath);
        }
      }
    }
    return [...seen];
  }, [turns]);

  const filteredChanges = useMemo(() => {
    const list = gitSummary?.changes ?? [];
    if (filter === 'staged') return list.filter((c) => c.staged);
    if (filter === 'unstaged') return list.filter((c) => !c.staged);
    return list;
  }, [filter, gitSummary]);

  const handleStageToggle = async (entry: GitChangeEntry) => {
    if (!project || !window.smolcode?.stageGitFile) return;
    const next = await window.smolcode.stageGitFile(project.id, entry.relPath, !entry.staged);
    onGitSummaryChange(next);
    onToast(entry.staged ? `Unstaged ${entry.relPath}` : `Staged ${entry.relPath}`);
  };

  const handleRevert = async (entry: GitChangeEntry) => {
    if (!project || !window.smolcode?.revertGitFile) return;
    if (confirmRevertPath !== entry.relPath) {
      setConfirmRevertPath(entry.relPath);
      return;
    }
    const next = await window.smolcode.revertGitFile(project.id, entry.relPath);
    onGitSummaryChange(next);
    setConfirmRevertPath(null);
    if (selectedChange?.relPath === entry.relPath) {
      setSelectedChange(null);
      setDiffPayload(null);
    }
    onToast(`Reverted changes in ${entry.relPath}`);
  };

  if (!project) {
    return (
      <div className="ag-panel-empty">
        <GitBranch size={22} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
        <div className="ag-panel-empty-title">No workspace open</div>
        <div className="ag-panel-empty-sub">Open a repository to review live diffs and changes.</div>
      </div>
    );
  }

  return (
    <div className="ag-changes-tab">
      {/* Branch & Filter Toolbar */}
      <div className="ag-panel-toolbar" style={{ justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span className="ag-branch-pill mono">
            <GitBranch size={11.5} aria-hidden="true" />
            <span>{gitSummary?.isGitRepo ? gitSummary.branch ?? 'detached' : 'No Git'}</span>
          </span>
          {gitSummary?.isGitRepo && (gitSummary.ahead > 0 || gitSummary.behind > 0) && (
            <span className="ag-sync-pill mono">
              {gitSummary.ahead > 0 ? `↑${gitSummary.ahead}` : ''}
              {gitSummary.behind > 0 ? ` ↓${gitSummary.behind}` : ''}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {gitSummary?.isGitRepo && (
            <div className="ag-mini-segmented" role="group" aria-label="Filter git changes">
              {(['all', 'unstaged', 'staged'] as ChangeFilter[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="ag-mini-seg-btn pressable"
                  data-active={filter === mode}
                  onClick={() => setFilter(mode)}
                >
                  {mode === 'all' ? 'All' : mode === 'unstaged' ? 'Working' : 'Staged'}
                </button>
              ))}
            </div>
          )}

          <Tooltip label="Refresh git status">
            <button
              type="button"
              className="titlebar-icon-btn pressable"
              onClick={() => void refreshGit()}
              aria-label="Refresh git status"
            >
              <RefreshCw
                size={13}
                className={refreshing ? 'spin-subtle' : undefined}
                aria-hidden="true"
              />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Changed Files List */}
      <div className="ag-changes-list" data-has-diff={Boolean(selectedChange)}>
        {gitSummary?.isGitRepo ? (
          filteredChanges.length === 0 ? (
            <div className="ag-panel-empty" style={{ padding: '24px 12px' }}>
              <Check size={18} style={{ color: 'var(--accent-green)' }} aria-hidden="true" />
              <div className="ag-panel-empty-title">Working tree clean</div>
              <div className="ag-panel-empty-sub">
                No {filter === 'all' ? '' : `${filter} `}modifications detected.
              </div>
            </div>
          ) : (
            filteredChanges.map((entry) => {
              const badge = badgeForStatus(entry.status);
              const isSelected =
                selectedChange?.relPath === entry.relPath &&
                selectedChange?.staged === entry.staged;
              const confirming = confirmRevertPath === entry.relPath;
              return (
                <div
                  key={`${entry.staged ? 'S' : 'W'}:${entry.relPath}`}
                  className="ag-change-row hover-reveal-parent"
                  data-selected={isSelected}
                >
                  <button
                    type="button"
                    className="ag-change-main pressable"
                    onClick={() => void loadDiff(entry)}
                  >
                    <span className="ag-git-badge" data-status={badge}>
                      {badge}
                    </span>
                    <span className="ag-tree-name mono" title={entry.relPath}>
                      {entry.relPath}
                    </span>
                    {entry.staged && <span className="ag-staged-tag">staged</span>}
                  </button>

                  <div className="ag-change-actions hover-reveal-actions">
                    <Tooltip label="Open in Inspector">
                      <button
                        type="button"
                        className="ag-mini-icon-btn pressable"
                        onClick={() => onInspectFile(entry.relPath)}
                        aria-label={`Inspect ${entry.relPath}`}
                      >
                        <FileCode2 size={12} aria-hidden="true" />
                      </button>
                    </Tooltip>

                    {entry.status !== 'untracked' && (
                      <Tooltip label={entry.staged ? 'Unstage' : 'Stage'}>
                        <button
                          type="button"
                          className="ag-mini-icon-btn pressable"
                          onClick={() => void handleStageToggle(entry)}
                          aria-label={entry.staged ? `Unstage ${entry.relPath}` : `Stage ${entry.relPath}`}
                        >
                          {entry.staged ? <Minus size={12} /> : <Plus size={12} />}
                        </button>
                      </Tooltip>
                    )}

                    {!entry.staged && entry.status !== 'untracked' && (
                      <Tooltip label={confirming ? 'Click again to confirm revert' : 'Revert file'}>
                        <button
                          type="button"
                          className="ag-mini-icon-btn pressable"
                          data-danger={confirming}
                          onClick={() => void handleRevert(entry)}
                          aria-label={confirming ? `Confirm revert ${entry.relPath}` : `Revert ${entry.relPath}`}
                        >
                          <RotateCcw size={12} aria-hidden="true" />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                </div>
              );
            })
          )
        ) : threadTouchedFiles.length > 0 ? (
          <div style={{ padding: '6px 4px', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div className="ag-section-eyebrow" style={{ padding: '4px 8px' }}>
              Modified In Active Thread
            </div>
            {threadTouchedFiles.map((filePath) => (
              <button
                key={filePath}
                type="button"
                className="ag-tree-row pressable hover-surface"
                onClick={() => onInspectFile(filePath)}
              >
                <GitCommitHorizontal size={13} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
                <span className="ag-tree-name mono">{filePath}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="ag-panel-empty">
            <GitBranch size={20} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            <div className="ag-panel-empty-title">Not a Git repository</div>
            <div className="ag-panel-empty-sub">
              Files modified by agent turns will appear here automatically.
            </div>
          </div>
        )}
      </div>

      {/* Embedded Diff Viewer */}
      {selectedChange && (
        <div className="ag-inspector-pane">
          <div className="ag-inspector-bar">
            <span className="ag-inspector-path mono" title={selectedChange.relPath}>
              {selectedChange.relPath}
            </span>
            <div className="ag-inspector-actions">
              <Tooltip label={sideBySide ? 'Inline diff' : 'Side-by-side diff'}>
                <button
                  type="button"
                  className="ag-mini-icon-btn pressable"
                  data-active={sideBySide}
                  onClick={() => setSideBySide((v) => !v)}
                  aria-label="Toggle side-by-side diff"
                >
                  {sideBySide ? <Rows2 size={12.5} /> : <Columns2 size={12.5} />}
                </button>
              </Tooltip>

              {diffPayload?.patchText && (
                <Tooltip label="Attach diff to prompt">
                  <button
                    type="button"
                    className="ag-mini-icon-btn pressable"
                    onClick={() => {
                      onAttachChip({
                        id: `diff:${selectedChange.relPath}`,
                        kind: 'terminal',
                        label: `Diff ${selectedChange.relPath}`,
                        body: diffPayload.patchText.slice(0, 6000),
                      });
                      onToast(`Attached diff for ${selectedChange.relPath}`);
                    }}
                    aria-label="Attach diff to prompt"
                  >
                    <MessageSquarePlus size={12.5} aria-hidden="true" />
                  </button>
                </Tooltip>
              )}

              <Tooltip label="Open full file in Inspector">
                <button
                  type="button"
                  className="ag-mini-icon-btn pressable"
                  onClick={() => onInspectFile(selectedChange.relPath)}
                  aria-label="Open in file inspector"
                >
                  <FileCode2 size={12.5} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          </div>

          <div className="ag-inspector-body">
            {loadingDiff ? (
              <div className="ag-panel-empty">Loading diff...</div>
            ) : diffPayload ? (
              <MonacoCodeSurface
                mode="diff"
                originalValue={diffPayload.originalContent}
                value={diffPayload.modifiedContent}
                language={diffPayload.language}
                theme={theme}
                renderSideBySide={sideBySide}
              />
            ) : (
              <div className="ag-panel-empty">No diff preview available</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
