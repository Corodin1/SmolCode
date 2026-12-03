import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  Folder,
  FolderOpen,
  MessageSquarePlus,
  RefreshCw,
  Save,
  Search,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type {
  ComposerChip,
  InspectFileTarget,
  PreferredEditor,
  ProjectRecord,
  SearchSuggestion,
  WorkspaceFileContent,
  WorkspaceTreeEntry,
} from '../../shared/types';
import { Tooltip } from '../Common/Tooltip';
import { MonacoCodeSurface } from './MonacoCodeSurface';

interface FilesInspectorTabProps {
  project: ProjectRecord | null;
  theme: 'light' | 'dark';
  preferredEditor: PreferredEditor;
  inspectTarget: InspectFileTarget | null;
  fileOnlyPath?: string;
  highlightStartLine?: number;
  highlightEndLine?: number;
  onOpenFileTab?: (target: {
    filePath: string;
    startLine?: number;
    endLine?: number;
  }) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onAttachChip: (chip: ComposerChip) => void;
  onOpenInEditor: (absPath: string) => void;
  onToast: (msg: string) => void;
}

export function FilesInspectorTab({
  project,
  theme,
  preferredEditor,
  inspectTarget,
  fileOnlyPath,
  highlightStartLine,
  highlightEndLine,
  onOpenFileTab,
  onDirtyChange,
  onAttachChip,
  onOpenInEditor,
  onToast,
}: FilesInspectorTabProps) {
  const [entriesByDir, setEntriesByDir] = useState<
    Record<string, WorkspaceTreeEntry[]>
  >({});
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [loadingDirs, setLoadingDirs] = useState<Record<string, boolean>>({});
  const [filterQuery, setFilterQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchSuggestion[]>([]);
  const [searching, setSearching] = useState(false);

  const [openFile, setOpenFile] = useState<WorkspaceFileContent | null>(null);
  const [draftContent, setDraftContent] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [selectionLines, setSelectionLines] = useState<{
    start: number;
    end: number;
  } | null>(null);
  const [treeCollapsed, setTreeCollapsed] = useState(false);

  const loadDir = useCallback(
    async (relDir = '') => {
      if (!project || !window.smolcode?.listWorkspaceEntries) return;
      setLoadingDirs((prev) => ({ ...prev, [relDir]: true }));
      try {
        const items = await window.smolcode.listWorkspaceEntries(
          project.id,
          relDir,
          false,
        );
        setEntriesByDir((prev) => ({ ...prev, [relDir]: items }));
      } catch {
        // Ignore directory read failure
      } finally {
        setLoadingDirs((prev) => ({ ...prev, [relDir]: false }));
      }
    },
    [project],
  );

  useEffect(() => {
    if (fileOnlyPath || !project || !window.smolcode?.listWorkspaceEntries) {
      return;
    }
    let cancelled = false;
    void window.smolcode
      .listWorkspaceEntries(project.id, '', false)
      .then((items) => {
        if (!cancelled) {
          setEntriesByDir({ '': items });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [fileOnlyPath, project]);

  const openFileInInspector = useCallback(
    async (filePath: string) => {
      if (!project || !window.smolcode?.readWorkspaceFile) return;
      setLoadingFile(true);
      setFileError(null);
      try {
        const res = await window.smolcode.readWorkspaceFile(
          project.id,
          filePath,
        );
        setOpenFile(res);
        setDraftContent(res.content);
        setSelectionLines(null);
      } catch (err) {
        setFileError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingFile(false);
      }
    },
    [project],
  );

  // Dedicated single-file tab loader
  useEffect(() => {
    if (!fileOnlyPath || !project || !window.smolcode?.readWorkspaceFile) {
      return;
    }
    let cancelled = false;
    void window.smolcode
      .readWorkspaceFile(project.id, fileOnlyPath)
      .then((res) => {
        if (cancelled) return;
        setOpenFile(res);
        setDraftContent(res.content);
        setSelectionLines(null);
        setFileError(null);
        setLoadingFile(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setFileError(err instanceof Error ? err.message : String(err));
          setLoadingFile(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [fileOnlyPath, project]);

  useEffect(() => {
    if (fileOnlyPath || !inspectTarget || !project) return;
    if (inspectTarget.projectId !== project.id) return;
    let cancelled = false;
    void window.smolcode
      ?.readWorkspaceFile?.(project.id, inspectTarget.filePath)
      .then((res) => {
        if (cancelled || !res) return;
        setOpenFile(res);
        setDraftContent(res.content);
        setSelectionLines(null);
        setFileError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setFileError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [fileOnlyPath, inspectTarget, project]);

  useEffect(() => {
    if (fileOnlyPath) return;
    const q = filterQuery.trim();
    if (!q || !project || !window.smolcode?.searchSymbolsAndFiles) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setSearching(true);
      void window.smolcode
        .searchSymbolsAndFiles(project.id, q)
        .then((hits) => {
          if (!cancelled) setSearchHits(hits.slice(0, 24));
        })
        .catch(() => {
          if (!cancelled) setSearchHits([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [fileOnlyPath, filterQuery, project]);

  const toggleDir = (relDir: string) => {
    const next = !expandedDirs[relDir];
    setExpandedDirs((prev) => ({ ...prev, [relDir]: next }));
    if (next && !entriesByDir[relDir]) {
      void loadDir(relDir);
    }
  };

  const isDirty = Boolean(
    openFile &&
      !openFile.binary &&
      !openFile.truncated &&
      draftContent !== openFile.content,
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleSave = async () => {
    if (
      !project ||
      !openFile ||
      !isDirty ||
      saving ||
      !window.smolcode?.writeWorkspaceFile
    ) {
      return;
    }
    setSaving(true);
    try {
      await window.smolcode.writeWorkspaceFile(
        project.id,
        openFile.relPath,
        draftContent,
      );
      setOpenFile((prev) => (prev ? { ...prev, content: draftContent } : prev));
      onToast(`Saved ${openFile.relPath}`);
      if (!fileOnlyPath) {
        void loadDir('');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAttachFile = () => {
    if (!openFile) return;
    const hasMultiLine =
      selectionLines && selectionLines.end > selectionLines.start;
    const label = hasMultiLine
      ? `${openFile.relPath}:${selectionLines.start}-${selectionLines.end}`
      : openFile.relPath;
    onAttachChip({
      id: `file:${label}`,
      kind: 'file',
      label,
      filePath: openFile.relPath,
      ...(hasMultiLine
        ? { startLine: selectionLines.start, endLine: selectionLines.end }
        : {}),
    });
    onToast(`Attached ${label} to prompt`);
  };

  const handleCopyPath = () => {
    if (!openFile) return;
    void navigator.clipboard?.writeText(openFile.relPath);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1400);
  };

  const handleFileSelect = (filePath: string) => {
    if (onOpenFileTab && !fileOnlyPath) {
      onOpenFileTab({ filePath });
      return;
    }
    void openFileInInspector(filePath);
  };

  if (!project) {
    return (
      <div className="ag-panel-empty">
        <Folder
          size={22}
          style={{ color: 'var(--text-muted)' }}
          aria-hidden="true"
        />
        <div className="ag-panel-empty-title">No workspace open</div>
        <div className="ag-panel-empty-sub">
          Open a project folder to browse files and inspect code in Monaco.
        </div>
      </div>
    );
  }

  const renderTree = (relDir: string, depth: number) => {
    const items = entriesByDir[relDir] ?? [];
    if (loadingDirs[relDir] && items.length === 0) {
      return (
        <div className="ag-tree-hint" style={{ paddingLeft: 12 + depth * 14 }}>
          Loading...
        </div>
      );
    }
    return items.map((entry) => {
      const isDir = entry.kind === 'dir';
      const expanded = Boolean(expandedDirs[entry.relPath]);
      const isSelected = openFile?.relPath === entry.relPath;
      return (
        <div key={entry.relPath}>
          <button
            type="button"
            className="ag-tree-row pressable hover-surface"
            data-selected={isSelected}
            onClick={() => {
              if (isDir) toggleDir(entry.relPath);
              else handleFileSelect(entry.relPath);
            }}
            style={{ paddingLeft: 8 + depth * 14 }}
          >
            <span className="ag-tree-caret" aria-hidden="true">
              {isDir ? (
                expanded ? (
                  <ChevronDown size={12} />
                ) : (
                  <ChevronRight size={12} />
                )
              ) : null}
            </span>
            {isDir ? (
              expanded ? (
                <FolderOpen
                  size={13.5}
                  style={{ color: 'var(--accent-brand)', flexShrink: 0 }}
                  aria-hidden="true"
                />
              ) : (
                <Folder
                  size={13.5}
                  style={{ color: 'var(--text-secondary)', flexShrink: 0 }}
                  aria-hidden="true"
                />
              )
            ) : (
              <FileCode2
                size={13.5}
                style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                aria-hidden="true"
              />
            )}
            <span className="ag-tree-name">{entry.name}</span>
            {entry.gitStatus && (
              <span className="ag-git-badge" data-status={entry.gitStatus}>
                {entry.gitStatus}
              </span>
            )}
          </button>
          {isDir && expanded && renderTree(entry.relPath, depth + 1)}
        </div>
      );
    });
  };

  const resolvedStartLine =
    highlightStartLine ??
    (inspectTarget?.filePath === openFile?.relPath
      ? inspectTarget?.startLine
      : undefined);
  const resolvedEndLine =
    highlightEndLine ??
    (inspectTarget?.filePath === openFile?.relPath
      ? inspectTarget?.endLine
      : undefined);

  const showInspector = Boolean(fileOnlyPath || openFile || loadingFile || fileError);

  return (
    <div className="ag-files-tab">
      {!fileOnlyPath && (
        <>
          {/* Search & Tree Toolbar */}
          <div className="ag-panel-toolbar">
            <div className="ag-search-input-wrap">
              <Search
                size={12.5}
                style={{ color: 'var(--text-muted)', flexShrink: 0 }}
                aria-hidden="true"
              />
              <input
                type="text"
                value={filterQuery}
                onChange={(e) => {
                  const next = e.target.value;
                  setFilterQuery(next);
                  if (!next.trim()) {
                    setSearchHits([]);
                    setSearching(false);
                  }
                }}
                placeholder="Filter files or symbols..."
                aria-label="Filter workspace files or symbols"
                className="ag-search-input"
              />
              {filterQuery && (
                <button
                  type="button"
                  className="ag-mini-icon-btn"
                  onClick={() => {
                    setFilterQuery('');
                    setSearchHits([]);
                    setSearching(false);
                  }}
                  aria-label="Clear filter"
                >
                  <X size={11.5} aria-hidden="true" />
                </button>
              )}
            </div>

            <Tooltip label="Refresh workspace tree">
              <button
                type="button"
                className="titlebar-icon-btn pressable"
                onClick={() => void loadDir('')}
                aria-label="Refresh workspace tree"
              >
                <RefreshCw size={13} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>

          {/* File Tree or Search Results */}
          {!treeCollapsed && (
            <div
              className="ag-file-tree"
              data-has-editor={Boolean(openFile || loadingFile || fileError)}
              role="tree"
              aria-label="Workspace files"
            >
              {filterQuery.trim() ? (
                searching ? (
                  <div className="ag-tree-hint">Searching workspace...</div>
                ) : searchHits.length === 0 ? (
                  <div className="ag-tree-hint">No matching files or symbols</div>
                ) : (
                  searchHits.map((hit, idx) => (
                    <button
                      key={`${hit.filePath}:${hit.symbolName ?? idx}`}
                      type="button"
                      className="ag-tree-row pressable hover-surface"
                      onClick={() => handleFileSelect(hit.filePath)}
                    >
                      <FileCode2
                        size={13}
                        style={{ color: 'var(--accent-brand)', flexShrink: 0 }}
                        aria-hidden="true"
                      />
                      <span className="ag-tree-name">
                        {hit.symbolName
                          ? `${hit.symbolName} · ${hit.filePath}`
                          : hit.filePath}
                      </span>
                    </button>
                  ))
                )
              ) : (
                renderTree('', 0)
              )}
            </div>
          )}
        </>
      )}

      {/* Inspector Section */}
      {showInspector && (
        <div
          className="ag-inspector-pane"
          style={fileOnlyPath ? { borderTop: 'none', flex: 1 } : undefined}
        >
          <div className="ag-inspector-bar">
            {!fileOnlyPath && (
              <button
                type="button"
                className="ag-mini-icon-btn pressable"
                onClick={() => setTreeCollapsed((v) => !v)}
                aria-label={
                  treeCollapsed ? 'Show file tree' : 'Expand code inspector'
                }
                title={
                  treeCollapsed ? 'Show file tree' : 'Expand code inspector'
                }
              >
                {treeCollapsed ? (
                  <ChevronDown size={13} />
                ) : (
                  <ChevronRight size={13} />
                )}
              </button>
            )}

            <span
              className="ag-inspector-path mono"
              title={openFile?.relPath ?? fileOnlyPath ?? inspectTarget?.filePath}
            >
              {openFile?.relPath ??
                fileOnlyPath ??
                inspectTarget?.filePath ??
                'Loading...'}
            </span>

            {isDirty && (
              <span
                className="ag-dirty-dot"
                title="Unsaved changes"
                aria-label="Unsaved changes"
              />
            )}

            <div className="ag-inspector-actions">
              {isDirty && (
                <Tooltip label="Save file" shortcut="Ctrl+S">
                  <button
                    type="button"
                    className="ag-pill-action primary pressable"
                    onClick={() => void handleSave()}
                    disabled={saving}
                  >
                    <Save size={11.5} aria-hidden="true" />
                    <span>Save</span>
                  </button>
                </Tooltip>
              )}

              {openFile && (
                <>
                  <Tooltip label="Attach file to prompt">
                    <button
                      type="button"
                      className="ag-mini-icon-btn pressable"
                      onClick={handleAttachFile}
                      aria-label="Attach file to prompt"
                    >
                      <MessageSquarePlus size={13} aria-hidden="true" />
                    </button>
                  </Tooltip>

                  <Tooltip
                    label={copiedPath ? 'Copied path' : 'Copy relative path'}
                  >
                    <button
                      type="button"
                      className="ag-mini-icon-btn pressable"
                      onClick={handleCopyPath}
                      aria-label="Copy relative path"
                    >
                      {copiedPath ? (
                        <Check
                          size={13}
                          style={{ color: 'var(--accent-green)' }}
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy size={13} aria-hidden="true" />
                      )}
                    </button>
                  </Tooltip>

                  <Tooltip
                    label={`Open in ${preferredEditor === 'auto' ? 'external editor' : preferredEditor}`}
                  >
                    <button
                      type="button"
                      className="ag-mini-icon-btn pressable"
                      onClick={() => onOpenInEditor(openFile.absPath)}
                      aria-label="Open file in external editor"
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                    </button>
                  </Tooltip>
                </>
              )}

              {!fileOnlyPath && (
                <Tooltip label="Close inspector">
                  <button
                    type="button"
                    className="ag-mini-icon-btn pressable"
                    onClick={() => {
                      setOpenFile(null);
                      setFileError(null);
                      setTreeCollapsed(false);
                    }}
                    aria-label="Close code inspector"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </Tooltip>
              )}
            </div>
          </div>

          <div className="ag-inspector-body">
            {loadingFile || (fileOnlyPath && !openFile && !fileError) ? (
              <div className="ag-panel-empty">Loading file...</div>
            ) : fileError ? (
              <div
                className="ag-panel-empty"
                style={{ color: 'var(--accent-red)' }}
              >
                {fileError}
              </div>
            ) : openFile?.binary ? (
              <div className="ag-panel-empty">
                <div className="ag-panel-empty-title">Binary file</div>
                <div className="ag-panel-empty-sub">
                  {openFile.relPath} ({openFile.sizeBytes.toLocaleString()}{' '}
                  bytes)
                </div>
              </div>
            ) : openFile ? (
              <MonacoCodeSurface
                mode="code"
                value={draftContent}
                language={openFile.language}
                theme={theme}
                readOnly={openFile.truncated}
                highlightStartLine={resolvedStartLine}
                highlightEndLine={resolvedEndLine}
                onChange={setDraftContent}
                onSave={() => void handleSave()}
                onSelectionChange={(start, end) =>
                  setSelectionLines({ start, end })
                }
              />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
