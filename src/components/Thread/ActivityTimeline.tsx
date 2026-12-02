import {
  CheckCircle2,
  ChevronRight,
  Code2,
  Eye,
  FileCode2,
  FileEdit,
  Globe,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wand2,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';
import type { ToolCallLog } from '../../shared/types';
import { formatElapsedDuration } from '../../utils/format-duration';
import { SubagentLaneCard } from './SubagentLaneCard';

interface ActivityTimelineProps {
  toolCalls: ToolCallLog[];
  isStreaming?: boolean;
  onPreviewFile?: (filePath: string, startLine?: number, endLine?: number) => void;
  onOpenFileInEditor?: (filePath: string) => void;
  onRetryToolError?: (tool: ToolCallLog) => void;
  onLayoutChange?: () => void;
}

type TimelineGroup =
  | { kind: 'explore-group'; id: string; items: ToolCallLog[] }
  | { kind: 'single'; id: string; item: ToolCallLog };

const EXPLORE_TOOLS = new Set([
  'repo_search',
  'read_symbol',
  'read_range',
  'fast_scout',
  'list_dir',
  'find_files',
  'web_lookup',
  'read_skill',
]);

function extractBasename(filePath: string): string {
  const clean = filePath.replace(/\\/g, '/');
  return clean.split('/').pop() || clean;
}

function extractLineRange(summary: string): string | null {
  const lineMatch = summary.match(/\bL(\d+-\d+)\b/);
  if (lineMatch) return `#L${lineMatch[1]}`;
  const symMatch = summary.match(/::([A-Za-z0-9_$.]+)/);
  if (symMatch) return `::${symMatch[1]}`;
  return null;
}

function parseNumericRange(rangeLabel?: string | null): { startLine?: number; endLine?: number } {
  if (!rangeLabel) return {};
  const m = rangeLabel.match(/^#L(\d+)-(\d+)$/);
  if (!m) return {};
  return { startLine: Number(m[1]), endLine: Number(m[2]) };
}

function groupTools(tools: ToolCallLog[], isStreaming: boolean): TimelineGroup[] {
  const out: TimelineGroup[] = [];
  let runBuffer: ToolCallLog[] = [];

  const flushRun = () => {
    if (runBuffer.length === 0) return;
    if (isStreaming) {
      const overflow = runBuffer.length - 4;
      if (overflow >= 2 && runBuffer.slice(0, overflow).every((t) => t.status !== 'running')) {
        out.push({
          kind: 'explore-group',
          id: `grp-${runBuffer[0].id}`,
          items: runBuffer.slice(0, overflow),
        });
        for (const t of runBuffer.slice(overflow)) {
          out.push({ kind: 'single', id: t.id, item: t });
        }
      } else {
        for (const t of runBuffer) {
          out.push({ kind: 'single', id: t.id, item: t });
        }
      }
    } else if (runBuffer.length >= 2) {
      out.push({
        kind: 'explore-group',
        id: `grp-${runBuffer[0].id}`,
        items: [...runBuffer],
      });
    } else {
      out.push({ kind: 'single', id: runBuffer[0].id, item: runBuffer[0] });
    }
    runBuffer = [];
  };

  for (const t of tools) {
    if (EXPLORE_TOOLS.has(t.toolName) && t.status !== 'error' && t.status !== 'denied') {
      runBuffer.push(t);
    } else {
      flushRun();
      out.push({ kind: 'single', id: t.id, item: t });
    }
  }
  flushRun();
  return out;
}

function FilePill({
  filePath,
  rangeLabel,
  active,
  onPreviewFile,
  onOpenFileInEditor,
}: {
  filePath: string;
  rangeLabel?: string | null;
  active?: boolean;
  onPreviewFile?: (filePath: string, startLine?: number, endLine?: number) => void;
  onOpenFileInEditor?: (filePath: string) => void;
}) {
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && onOpenFileInEditor) {
      onOpenFileInEditor(filePath);
      return;
    }
    if (onPreviewFile) {
      const { startLine, endLine } = parseNumericRange(rangeLabel);
      onPreviewFile(filePath, startLine, endLine);
      return;
    }
    onOpenFileInEditor?.(filePath);
  };

  return (
    <button
      type="button"
      className="ag-file-pill mono pressable"
      data-active={active ? 'true' : 'false'}
      onClick={handleClick}
      title={`${filePath} (Click to preview, Ctrl+Click to open in editor)`}
      aria-label={`Preview ${filePath}`}
    >
      <FileCode2 size={11} style={{ color: 'var(--accent-blue)', flexShrink: 0 }} aria-hidden="true" />
      <span className="ag-file-pill-name">{extractBasename(filePath)}</span>
      {rangeLabel && <span className="ag-file-pill-range">{rangeLabel}</span>}
    </button>
  );
}

function renderSingleAction(tool: ToolCallLog) {
  const isEdit =
    tool.toolName === 'patch_file' ||
    tool.toolName === 'patch_hashline' ||
    tool.toolName === 'create_file' ||
    tool.toolName === 'delete_file' ||
    tool.toolName === 'move_file' ||
    tool.toolName === 'copy_file';
  const isRead = tool.toolName === 'read_range' || tool.toolName === 'read_symbol';
  const isSkill = tool.toolName === 'read_skill' || tool.toolName === 'save_skill';
  const isImageGen = tool.toolName === 'generate_image';
  const isWeb = tool.toolName === 'web_lookup';
  const isSearch =
    tool.toolName === 'repo_search' ||
    tool.toolName === 'fast_scout' ||
    tool.toolName === 'list_dir' ||
    tool.toolName === 'find_files';
  const isCmd = tool.toolName === 'run_command';
  const isCode = tool.toolName === 'execute_code';
  const isVerify = tool.toolName === 'verify_gate';
  const isRunning = tool.status === 'running';

  const verb = isSkill
    ? tool.toolName === 'save_skill'
      ? isRunning
        ? 'Saving skill'
        : 'Saved skill'
      : isRunning
        ? 'Loading skill'
        : 'Loaded skill'
    : isCode
      ? isRunning
        ? 'Running code'
        : 'Ran code'
      : isEdit
    ? tool.toolName === 'create_file'
      ? isRunning
        ? 'Creating'
        : 'Created'
      : tool.toolName === 'delete_file'
        ? isRunning
          ? 'Deleting'
          : 'Deleted'
        : tool.toolName === 'move_file'
          ? isRunning
            ? 'Moving'
            : 'Moved'
          : tool.toolName === 'copy_file'
            ? isRunning
              ? 'Copying'
              : 'Copied'
            : isRunning
              ? 'Editing'
              : 'Edited'
    : isRead
      ? isRunning
        ? 'Analyzing'
        : 'Analyzed'
      : isWeb
        ? isRunning
          ? 'Looking up'
          : 'Looked up'
        : isSearch
          ? tool.toolName === 'fast_scout'
            ? isRunning
              ? 'Scanning'
              : 'Scanned'
            : tool.toolName === 'list_dir'
              ? isRunning
                ? 'Listing'
                : 'Listed'
              : tool.toolName === 'find_files'
                ? isRunning
                  ? 'Finding'
                  : 'Found'
                : isRunning
                  ? 'Searching'
                  : 'Searched'
          : isVerify
            ? isRunning
              ? 'Verifying'
              : 'Verified'
            : isCmd
              ? isRunning
                ? 'Running'
                : 'Ran'
              : tool.toolName === 'update_plan_step'
                ? 'Updated plan'
                : isImageGen
                  ? isRunning
                    ? 'Creating image'
                    : 'Created image'
                  : tool.toolName;

  const targetFile =
    tool.filePath ||
    (isEdit || isRead ? tool.summary.split(/\s|::/)[0] : undefined);
  const rangeLabel = isRead ? extractLineRange(tool.summary) : null;

  return {
    isEdit,
    isRead,
    isSkill,
    isImageGen,
    isWeb,
    isSearch,
    isCmd,
    isCode,
    isVerify,
    isRunning,
    verb,
    targetFile,
    rangeLabel,
  };
}

export function ActivityTimeline({
  toolCalls,
  isStreaming = false,
  onPreviewFile,
  onOpenFileInEditor,
  onLayoutChange,
}: ActivityTimelineProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const visibleTools = toolCalls.filter(
    (t) => t.status !== 'error' && t.status !== 'denied',
  );
  if (visibleTools.length === 0) return null;

  const toggle = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (onLayoutChange) {
      requestAnimationFrame(() => onLayoutChange());
    }
  };

  const groups = groupTools(visibleTools, isStreaming);

  return (
    <div className="codex-timeline" aria-label="Agent activity timeline">
      {groups.map((grp, idx) => {
        if (grp.kind === 'explore-group') {
          const isRunning = grp.items.some((i) => i.status === 'running');
          const expanded = expandedIds.has(grp.id);
          const uniqueFiles = [...new Set(grp.items.map((i) => i.filePath).filter(Boolean))] as string[];
          const visiblePills = uniqueFiles.slice(0, 3);
          const extraCount = Math.max(0, uniqueFiles.length - visiblePills.length);

          return (
            <div
              key={grp.id}
              className="stagger-item"
              style={{ '--stagger-index': Math.min(idx, 6) } as React.CSSProperties}
            >
              <div
                role="button"
                tabIndex={0}
                className="ag-row-pressable hover-surface ag-step-row"
                data-running={isRunning ? 'true' : 'false'}
                onClick={() => toggle(grp.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggle(grp.id);
                  }
                }}
                aria-expanded={expanded}
              >
                <Eye
                  size={13}
                  className="ag-tool-icon"
                  data-running={isRunning ? 'true' : 'false'}
                  style={{ color: isRunning ? 'var(--text-muted)' : 'var(--accent-blue)', flexShrink: 0 }}
                  aria-hidden="true"
                />
                <span className={isRunning ? 'shimmer-text' : undefined} style={{ fontWeight: 500, flexShrink: 0 }}>
                  {isRunning
                    ? 'Analyzing files...'
                    : uniqueFiles.length > 0
                      ? `Analyzed ${uniqueFiles.length} ${uniqueFiles.length === 1 ? 'file' : 'files'}`
                      : `Explored ${grp.items.length} ${grp.items.length === 1 ? 'target' : 'targets'}`}
                </span>

                {visiblePills.length > 0 && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, overflow: 'hidden' }}>
                    {visiblePills.map((fp) => (
                      <FilePill
                        key={fp}
                        filePath={fp}
                        onPreviewFile={onPreviewFile}
                        onOpenFileInEditor={onOpenFileInEditor}
                      />
                    ))}
                    {extraCount > 0 && (
                      <span className="mono" style={{ fontSize: 'calc(10.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
                        +{extraCount}
                      </span>
                    )}
                  </span>
                )}

                <ChevronRight
                  size={12}
                  className="chevron-rotator ag-step-chevron"
                  data-open={expanded}
                  aria-hidden="true"
                />
              </div>

              {expanded && (
                <div className="ag-step-details">
                  {grp.items.map((sub) => {
                    const meta = renderSingleAction(sub);
                    return (
                      <div
                        key={sub.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          fontSize: 'calc(11.5px * var(--text-scale, 1))',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <span style={{ color: 'var(--text-muted)', minWidth: 72, fontWeight: 500 }}>
                          {meta.verb}
                        </span>
                        {meta.targetFile ? (
                          <FilePill
                            filePath={meta.targetFile}
                            rangeLabel={meta.rangeLabel}
                            onPreviewFile={onPreviewFile}
                            onOpenFileInEditor={onOpenFileInEditor}
                          />
                        ) : (
                          <span
                            className="mono"
                            style={{
                              flex: 1,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {sub.summary}
                          </span>
                        )}
                        {sub.durationMs !== undefined && (
                          <span className="mono tabular-nums" style={{ marginLeft: 'auto', color: 'var(--text-muted)' }}>
                            {formatElapsedDuration(sub.durationMs, true)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        }

        const tool = grp.item;
        const expanded = expandedIds.has(tool.id);
        const meta = renderSingleAction(tool);
        const showLiveTail =
          meta.isRunning && (meta.isCmd || meta.isVerify) && Boolean(tool.liveOutput);

        return (
          <div
            key={tool.id}
            className="stagger-item"
            style={{ '--stagger-index': Math.min(idx, 6) } as React.CSSProperties}
          >
            <div
              role="button"
              tabIndex={0}
              className="ag-row-pressable hover-surface ag-step-row"
              data-running={meta.isRunning ? 'true' : 'false'}
              onClick={() => toggle(tool.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggle(tool.id);
                }
              }}
              aria-expanded={expanded}
            >
              {meta.isSkill ? (
                <Sparkles size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ color: meta.isRunning ? 'var(--text-muted)' : 'var(--accent-brand)', flexShrink: 0 }} aria-hidden="true" />
              ) : meta.isImageGen ? (
                <Wand2 size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ color: meta.isRunning ? 'var(--text-muted)' : 'var(--accent-brand)', flexShrink: 0 }} aria-hidden="true" />
              ) : meta.isEdit ? (
                <FileEdit size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ color: meta.isRunning ? 'var(--text-muted)' : 'var(--accent-green)', flexShrink: 0 }} aria-hidden="true" />
              ) : meta.isRead ? (
                <Eye size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ color: meta.isRunning ? 'var(--text-muted)' : 'var(--accent-blue)', flexShrink: 0 }} aria-hidden="true" />
              ) : meta.isWeb ? (
                <Globe size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ color: meta.isRunning ? 'var(--text-muted)' : 'var(--accent-blue)', flexShrink: 0 }} aria-hidden="true" />
              ) : meta.isSearch ? (
                <Search size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
              ) : meta.isVerify ? (
                <ShieldCheck size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ color: meta.isRunning ? 'var(--text-muted)' : 'var(--accent-green)', flexShrink: 0 }} aria-hidden="true" />
              ) : meta.isCode ? (
                <Code2 size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ color: meta.isRunning ? 'var(--text-muted)' : 'var(--accent-brand)', flexShrink: 0 }} aria-hidden="true" />
              ) : meta.isCmd ? (
                <Terminal size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ color: meta.isRunning ? 'var(--text-muted)' : 'var(--text-secondary)', flexShrink: 0 }} aria-hidden="true" />
              ) : tool.status === 'ok' ? (
                <CheckCircle2 size={13} className="ag-tool-icon" style={{ color: 'var(--accent-green)', flexShrink: 0 }} aria-hidden="true" />
              ) : (
                <Wrench size={13} className="ag-tool-icon" data-running={meta.isRunning ? 'true' : 'false'} style={{ flexShrink: 0 }} aria-hidden="true" />
              )}

              <span
                className={meta.isRunning ? 'shimmer-text' : undefined}
                style={{ fontWeight: 500, color: 'var(--text-secondary)', flexShrink: 0 }}
              >
                {meta.verb}
              </span>

              {meta.targetFile ? (
                <FilePill
                  filePath={meta.targetFile}
                  rangeLabel={meta.rangeLabel}
                  active={meta.isRunning}
                  onPreviewFile={onPreviewFile}
                  onOpenFileInEditor={onOpenFileInEditor}
                />
              ) : (
                <span
                  className={meta.isRunning ? (meta.isCmd ? 'mono shimmer-text' : 'shimmer-text') : meta.isCmd ? 'mono' : undefined}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontSize: 'calc(12px * var(--text-scale, 1))',
                    color: meta.isRunning ? undefined : 'var(--text-primary)',
                  }}
                >
                  {tool.summary}
                </span>
              )}

              <span className="ag-step-meta">
                {(tool.linesAdded !== undefined || tool.linesRemoved !== undefined) && (
                  <span className="mono tabular-nums" style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))' }}>
                    <span style={{ color: 'var(--accent-green)' }}>+{tool.linesAdded ?? 0}</span>{' '}
                    <span style={{ color: 'var(--accent-red)' }}>-{tool.linesRemoved ?? 0}</span>
                  </span>
                )}

                {tool.durationMs !== undefined && (
                  <span
                    className="tabular-nums ag-step-duration"
                    data-running={meta.isRunning ? 'true' : 'false'}
                  >
                    {formatElapsedDuration(tool.durationMs, true)}
                  </span>
                )}

                <ChevronRight
                  size={12}
                  className="chevron-rotator ag-step-chevron"
                  data-open={expanded}
                  aria-hidden="true"
                />
              </span>
            </div>

            {showLiveTail && (
              <pre className="mono ag-step-details ag-live-output" aria-live="polite">
                {tool.liveOutput}
              </pre>
            )}

            {tool.subagentRun && <SubagentLaneCard run={tool.subagentRun} />}

            {tool.diagnostics && tool.diagnostics.length > 0 && (
              <div
                className="mono ag-step-details"
                style={{
                  color: 'var(--accent-amber)',
                  fontSize: 'calc(11px * var(--text-scale, 1))',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                {tool.diagnostics.slice(0, 4).map((d, i) => (
                  <span key={`${d.filePath}:${d.line}:${i}`}>
                    L{d.line}:{d.column} [{d.source}] {d.message}
                  </span>
                ))}
              </div>
            )}

            {expanded && !showLiveTail && (
              <div className="mono ag-step-details" style={{ maxHeight: 200, overflowY: 'auto', whiteSpace: 'pre-wrap' }}>
                {tool.liveOutput || tool.resultPreview || tool.argsPreview}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
