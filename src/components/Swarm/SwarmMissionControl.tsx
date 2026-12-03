import {
  Activity,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  GitBranch,
  GitMerge,
  Layers,
  MessageSquare,
  Send,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  SwarmSession,
  SwarmWorkerRecord,
  SwarmWorktreeDiffResult,
} from '../../shared/types';
import { Tooltip } from '../Common/Tooltip';
import { SwarmBeeIcon } from './SwarmBeeIcon';
import { SwarmHiveGraph } from './SwarmHiveGraph';

export type SwarmTab = 'overview' | 'board' | 'workers' | 'timeline';

interface SwarmMissionControlProps {
  swarm: SwarmSession;
  width?: number;
  embedded?: boolean;
  onClose: () => void;
  onRefreshTurns: () => Promise<void>;
  onToast: (msg: string) => void;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const s = (ms / 1000).toFixed(1);
  return `${s}s`;
}

function formatClock(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function SwarmMissionControl({
  swarm,
  width = 390,
  embedded = false,
  onClose,
  onRefreshTurns,
  onToast,
}: SwarmMissionControlProps) {
  const [tab, setTab] = useState<SwarmTab>('overview');
  const [boardTarget, setBoardTarget] = useState('@all');
  const [boardFilter, setBoardFilter] = useState<string>('all');
  const [boardInput, setBoardInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [expandedWorkers, setExpandedWorkers] = useState<Record<string, boolean>>({});
  const [diffByWorker, setDiffByWorker] = useState<Record<string, SwarmWorktreeDiffResult>>({});
  const [busyWorkerId, setBusyWorkerId] = useState<string | null>(null);

  const counts = useMemo(() => {
    let active = 0;
    let done = 0;
    let failed = 0;
    let totalTokens = 0;
    for (const w of swarm.workers) {
      totalTokens += w.tokensUsed || 0;
      if (w.status === 'working' || w.status === 'queued' || w.status === 'waiting') {
        active += 1;
      } else if (w.status === 'done') {
        done += 1;
      } else {
        failed += 1;
      }
    }
    return { active, done, failed, totalTokens };
  }, [swarm.workers]);

  const filteredMessages = useMemo(() => {
    if (boardFilter === 'all') return swarm.messages;
    return swarm.messages.filter(
      (m) =>
        m.from.toLowerCase() === boardFilter.toLowerCase() ||
        m.to.toLowerCase() === `@${boardFilter.toLowerCase()}`,
    );
  }, [swarm.messages, boardFilter]);

  const handleSendBoardMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = boardInput.trim();
    if (!text || sendingMsg || !window.smolcode?.postSwarmMessage) return;
    setSendingMsg(true);
    try {
      await window.smolcode.postSwarmMessage({
        threadId: swarm.threadId,
        turnId: swarm.turnId,
        to: boardTarget,
        content: text,
      });
      setBoardInput('');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleViewDiff = async (worker: SwarmWorkerRecord) => {
    if (!window.smolcode?.getSwarmWorktreeDiff) return;
    if (diffByWorker[worker.id]) {
      setDiffByWorker((prev) => {
        const next = { ...prev };
        delete next[worker.id];
        return next;
      });
      return;
    }
    setBusyWorkerId(worker.id);
    try {
      const diff = await window.smolcode.getSwarmWorktreeDiff(
        swarm.threadId,
        swarm.turnId,
        worker.id,
      );
      setDiffByWorker((prev) => ({ ...prev, [worker.id]: diff }));
    } finally {
      setBusyWorkerId(null);
    }
  };

  const handleMergeWorktree = async (worker: SwarmWorkerRecord) => {
    if (!window.smolcode?.mergeSwarmWorktree) return;
    setBusyWorkerId(worker.id);
    try {
      const res = await window.smolcode.mergeSwarmWorktree(
        swarm.threadId,
        swarm.turnId,
        worker.id,
      );
      if (res.ok) {
        onToast(
          `Merged @${worker.name} (${res.mergedFiles.length} file${res.mergedFiles.length === 1 ? '' : 's'})`,
        );
        await onRefreshTurns();
      } else {
        onToast(`Merge conflict on @${worker.name}: ${res.error || 'failed'}`);
      }
    } finally {
      setBusyWorkerId(null);
    }
  };

  const handleDiscardWorktree = async (worker: SwarmWorkerRecord) => {
    if (!window.smolcode?.discardSwarmWorktree) return;
    setBusyWorkerId(worker.id);
    try {
      await window.smolcode.discardSwarmWorktree(swarm.threadId, swarm.turnId, worker.id);
      onToast(`Discarded worktree for @${worker.name}`);
      await onRefreshTurns();
    } finally {
      setBusyWorkerId(null);
    }
  };

  const handleKillWorker = async (worker: SwarmWorkerRecord) => {
    if (!window.smolcode?.killSwarmWorker) return;
    setBusyWorkerId(worker.id);
    try {
      await window.smolcode.killSwarmWorker(swarm.threadId, swarm.turnId, worker.id);
      onToast(`Stopped @${worker.name}`);
      await onRefreshTurns();
    } finally {
      setBusyWorkerId(null);
    }
  };

  const renderStatusIcon = (status: SwarmWorkerRecord['status']) => {
    if (status === 'working' || status === 'queued' || status === 'waiting') {
      return <span className="status-orb" aria-hidden="true" />;
    }
    if (status === 'done') {
      return <CheckCircle2 size={12} style={{ color: 'var(--accent-green)', flexShrink: 0 }} aria-hidden="true" />;
    }
    return <XCircle size={12} style={{ color: 'var(--accent-red)', flexShrink: 0 }} aria-hidden="true" />;
  };

  const tabs: Array<{ id: SwarmTab; label: string; icon: typeof Layers; badge?: number }> = [
    { id: 'overview', label: 'Overview', icon: Layers },
    { id: 'board', label: 'Board', icon: MessageSquare, badge: swarm.messages.length },
    { id: 'workers', label: 'Workers', icon: Layers, badge: swarm.workers.length },
    { id: 'timeline', label: 'Timeline', icon: Activity },
  ];

  const WrapperTag = embedded ? 'div' : 'aside';

  return (
    <WrapperTag
      className={embedded ? 'swarm-embedded-shell' : 'swarm-pane'}
      style={embedded ? undefined : { width }}
      aria-label="Swarm Mission Control"
    >
      {/* Header (omitted when embedded inside RightWorkbenchPanel to prevent double chrome) */}
      {!embedded ? (
        <div className="swarm-pane-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span className="swarm-summary-icon" data-active={counts.active > 0 ? 'true' : 'false'}>
              <SwarmBeeIcon size={14} active={counts.active > 0} />
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="swarm-header-title">{swarm.title}</div>
              <div className="swarm-header-meta mono tabular-nums">
                <span>{counts.active > 0 ? `${counts.active} active` : swarm.status}</span>
                <span>·</span>
                <span>{counts.done}/{swarm.workers.length} done</span>
                {counts.totalTokens > 0 && (
                  <>
                    <span>·</span>
                    <span>{counts.totalTokens.toLocaleString()} tok</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <Tooltip label="Close Swarm pane">
            <button
              type="button"
              className="titlebar-icon-btn pressable hover-surface"
              onClick={onClose}
              aria-label="Close Swarm pane"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      ) : (
        <div className="swarm-embedded-meta">
          <span className="swarm-embedded-title">{swarm.title}</span>
          <span className="swarm-header-meta mono tabular-nums">
            {counts.active > 0 ? `${counts.active} active` : `${counts.done}/${swarm.workers.length} done`}
            {counts.totalTokens > 0 ? ` · ${counts.totalTokens.toLocaleString()} tok` : ''}
          </span>
        </div>
      )}

      {/* Clean Antigravity Segmented Tab Bar */}
      <div className="swarm-tab-bar" role="tablist" aria-label="Swarm sections">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              className="swarm-tab-btn pressable"
              data-active={active}
              onClick={() => setTab(t.id)}
            >
              {t.id === 'workers' ? (
                <SwarmBeeIcon size={12} active={counts.active > 0} />
              ) : (
                <Icon size={12} aria-hidden="true" />
              )}
              <span>{t.label}</span>
              {t.badge !== undefined && t.badge > 0 && (
                <span className="swarm-tab-badge tabular-nums">{t.badge}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className={tab === 'board' ? 'swarm-board-shell' : 'ag-clean-scroll'}>
        {tab === 'overview' && (
          <>
            {/* Antigravity Radial Bee & Nodes Topology */}
            <section className="ag-clean-section" style={{ paddingTop: 2 }}>
              <SwarmHiveGraph
                swarm={swarm}
                selectedWorkerId={selectedWorkerId}
                busyWorkerId={busyWorkerId}
                onSelectWorker={setSelectedWorkerId}
                onFilterBoardByWorker={(workerName) => {
                  setBoardFilter(workerName);
                  setBoardTarget(`@${workerName}`);
                  setTab('board');
                }}
                onMergeWorktree={(w) => void handleMergeWorktree(w)}
                onKillWorker={(w) => void handleKillWorker(w)}
              />
            </section>

            {/* Goal */}
            <section className="ag-clean-section">
              <div className="ag-clean-section-hdr">
                <span>Goal</span>
                <span className="ag-panel-muted-tag mono">{swarm.status}</span>
              </div>
              <div className="ag-clean-goal">{swarm.plan?.goalTitle || swarm.title}</div>
              {swarm.plan?.goalLine && (
                <div className="swarm-muted-copy">{swarm.plan.goalLine}</div>
              )}
            </section>

            {/* Outcome Threads */}
            <section className="ag-clean-section">
              <div className="ag-clean-section-hdr">
                <span>Outcome Threads</span>
                <span className="ag-panel-count">{swarm.plan?.threads.length ?? 0}</span>
              </div>

              {(!swarm.plan?.threads || swarm.plan.threads.length === 0) ? (
                <div className="ag-panel-muted-row">
                  Workers will appear here as tasks are dispatched.
                </div>
              ) : (
                <div className="swarm-thread-list">
                  {swarm.plan.threads.map((grp) => {
                    const groupWorkers = swarm.workers.filter(
                      (w) => grp.workerNames.includes(w.name) || w.threadGroupId === grp.id,
                    );
                    const grpDone = groupWorkers.filter((w) => w.status === 'done').length;
                    return (
                      <div key={grp.id} className="swarm-thread-group">
                        <div className="ag-clean-kv-row">
                          <span style={{ fontWeight: 550, color: 'var(--text-primary)' }}>
                            {grp.title}
                          </span>
                          <span className="ag-panel-count mono tabular-nums">
                            {grpDone}/{Math.max(groupWorkers.length, grp.workerNames.length)}
                          </span>
                        </div>
                        <div className="swarm-muted-copy">{grp.goal}</div>
                        <div className="ag-panel-list">
                          {groupWorkers.map((w) => (
                            <button
                              key={w.id}
                              type="button"
                              className="ag-panel-row ag-row-pressable hover-surface"
                              data-active={selectedWorkerId === w.id}
                              onClick={() =>
                                setSelectedWorkerId((prev) => (prev === w.id ? null : w.id))
                              }
                            >
                              {renderStatusIcon(w.status)}
                              <span className="mono" style={{ fontWeight: 600, fontSize: 'calc(11.5px * var(--text-scale, 1))' }}>
                                @{w.name}
                              </span>
                              <span className="ag-panel-row-label swarm-row-sub">
                                {swarm.plan?.tasks[w.name] || w.currentAction || w.role}
                              </span>
                              {w.mergeStatus === 'pending' && (w.modifiedFiles?.length ?? 0) > 0 && (
                                <span
                                  className="ag-panel-count mono"
                                  style={{ color: 'var(--accent-green)' }}
                                >
                                  diff
                                </span>
                              )}
                              {w.mergeStatus === 'merged' && (
                                <span className="ag-panel-muted-tag" style={{ color: 'var(--accent-green)' }}>
                                  Merged
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'board' && (
          <div className="swarm-board-inner">
            <div className="swarm-filter-row">
              {['all', 'coordinator', ...swarm.workers.map((w) => w.name)].map((actor) => {
                const active = boardFilter === actor;
                return (
                  <button
                    key={actor}
                    type="button"
                    className="codex-pill pressable hover-surface swarm-filter-pill"
                    data-active={active ? 'true' : 'false'}
                    onClick={() => setBoardFilter(actor)}
                  >
                    {actor === 'all' ? 'All' : actor === 'coordinator' ? 'Coordinator' : `@${actor}`}
                  </button>
                );
              })}
            </div>

            <div className="swarm-board-feed">
              {filteredMessages.length === 0 ? (
                <div className="ag-panel-muted-row">No board messages yet.</div>
              ) : (
                filteredMessages.map((m) => (
                  <div key={m.id} className="swarm-board-msg" data-kind={m.kind}>
                    <div className="swarm-board-msg-head">
                      <span className="mono" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        {m.from}
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>→</span>
                      <span className="mono" style={{ color: 'var(--accent-brand)' }}>
                        {m.to}
                      </span>
                      <span className="swarm-kind-badge">{m.kind}</span>
                      <span className="mono swarm-clock">
                        {formatClock(m.timestamp)}
                      </span>
                    </div>
                    <div className="swarm-board-msg-body">{m.content}</div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendBoardMessage} className="swarm-board-composer">
              <div className="swarm-composer-row">
                <select
                  value={boardTarget}
                  onChange={(e) => setBoardTarget(e.target.value)}
                  aria-label="Swarm message recipient"
                  className="swarm-target-select"
                >
                  <option value="@all">@all</option>
                  {swarm.workers.map((w) => (
                    <option key={w.id} value={`@${w.name}`}>
                      @{w.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={boardInput}
                  onChange={(e) => setBoardInput(e.target.value)}
                  placeholder="Steer or wake @worker..."
                  className="swarm-board-input"
                />
                <button
                  type="submit"
                  className="pressable swarm-send-btn"
                  disabled={!boardInput.trim() || sendingMsg}
                  aria-label="Post message to Swarm Board"
                >
                  <Send size={12} aria-hidden="true" />
                </button>
              </div>
            </form>
          </div>
        )}

        {tab === 'workers' && (
          <>
            {swarm.workers.length === 0 ? (
              <div className="ag-panel-muted-row" style={{ paddingTop: 12 }}>
                No workers spawned yet.
              </div>
            ) : (
              swarm.workers.map((w) => {
                const isRunning =
                  w.status === 'working' || w.status === 'queued' || w.status === 'waiting';
                const expanded = Boolean(expandedWorkers[w.id]);
                const diff = diffByWorker[w.id];
                const hasWorktreeChanges =
                  Boolean(w.worktreeBranch) && (w.modifiedFiles?.length ?? 0) > 0;
                return (
                  <section
                    key={w.id}
                    className="ag-clean-section swarm-worker-section"
                    data-running={isRunning ? 'true' : 'false'}
                  >
                    <div className="swarm-worker-head">
                      {renderStatusIcon(w.status)}
                      <SwarmBeeIcon size={13} active={w.status === 'working'} />
                      <span className="mono" style={{ fontWeight: 600, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
                        @{w.name}
                      </span>
                      <span className="ag-panel-count">{w.role}</span>
                      <span className="mono tabular-nums swarm-clock">
                        {w.stepsCompleted > 0 ? `${w.stepsCompleted}${w.maxSteps ? `/${w.maxSteps}` : ''} st · ` : ''}
                        {w.tokensUsed > 0 ? `${w.tokensUsed.toLocaleString()} tok · ` : ''}
                        {formatDuration(w.durationMs)}
                      </span>
                    </div>

                    <div className="swarm-worker-meta mono">
                      <span>{w.provider} · {w.model || 'default'}</span>
                      {w.worktreeBranch && (
                        <span className="swarm-branch-tag">
                          <GitBranch size={10} aria-hidden="true" />
                          <span>{w.worktreeBranch}</span>
                        </span>
                      )}
                      {w.mergeStatus === 'merged' && (
                        <span style={{ color: 'var(--accent-green)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                          <Check size={11} aria-hidden="true" /> Merged
                        </span>
                      )}
                      {w.mergeStatus === 'discarded' && <span>Discarded</span>}
                    </div>

                    <div className="swarm-muted-copy">
                      {w.currentAction && isRunning ? w.currentAction : w.summary || w.brief.slice(0, 140)}
                    </div>

                    <div className="swarm-worker-actions">
                      <button
                        type="button"
                        className="codex-pill pressable hover-surface swarm-action-pill"
                        onClick={() =>
                          setExpandedWorkers((prev) => ({ ...prev, [w.id]: !prev[w.id] }))
                        }
                      >
                        {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        <span>Tools ({w.toolCalls.length})</span>
                      </button>

                      {isRunning && (
                        <button
                          type="button"
                          className="codex-pill pressable hover-surface swarm-action-pill swarm-kill-pill"
                          onClick={() => void handleKillWorker(w)}
                          disabled={busyWorkerId === w.id}
                        >
                          <Square size={10} aria-hidden="true" />
                          <span>Kill</span>
                        </button>
                      )}

                      {hasWorktreeChanges && w.mergeStatus === 'pending' && (
                        <>
                          <button
                            type="button"
                            className="codex-pill pressable hover-surface swarm-action-pill"
                            onClick={() => void handleViewDiff(w)}
                            disabled={busyWorkerId === w.id}
                          >
                            <span>{diff ? 'Hide Diff' : 'View Diff'}</span>
                          </button>
                          <button
                            type="button"
                            className="codex-pill pressable hover-surface swarm-action-pill swarm-merge-pill"
                            onClick={() => void handleMergeWorktree(w)}
                            disabled={busyWorkerId === w.id}
                          >
                            <GitMerge size={10} aria-hidden="true" />
                            <span>Merge</span>
                          </button>
                          <button
                            type="button"
                            className="codex-pill pressable hover-surface swarm-action-pill swarm-kill-pill"
                            onClick={() => void handleDiscardWorktree(w)}
                            disabled={busyWorkerId === w.id}
                          >
                            <Trash2 size={10} aria-hidden="true" />
                            <span>Discard</span>
                          </button>
                        </>
                      )}
                    </div>

                    {expanded && (
                      <div className="swarm-worker-tools ag-step-details">
                        {w.toolCalls.length === 0 ? (
                          <div className="ag-panel-muted-row">No tool calls yet.</div>
                        ) : (
                          w.toolCalls.map((tc) => (
                            <div key={tc.id} className="swarm-worker-tool-row">
                              <span
                                className="swarm-tool-dot"
                                data-status={tc.status}
                                aria-hidden="true"
                              />
                              <span className="mono" style={{ fontWeight: 550 }}>
                                {tc.toolName}
                              </span>
                              <span className="swarm-tool-summary">{tc.summary}</span>
                              {tc.durationMs !== undefined && (
                                <span className="mono tabular-nums ag-panel-muted-tag">
                                  {tc.durationMs}ms
                                </span>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    )}

                    {diff && (
                      <pre className="swarm-diff-box mono">
                        {diff.patchText || `Changed files:\n${diff.changedFiles.join('\n') || '(none)'}`}
                      </pre>
                    )}
                  </section>
                );
              })
            )}
          </>
        )}

        {tab === 'timeline' && (
          <div className="swarm-timeline-list">
            {swarm.timeline.length === 0 ? (
              <div className="ag-panel-muted-row" style={{ paddingTop: 12 }}>
                No timeline events recorded yet.
              </div>
            ) : (
              swarm.timeline.map((ev) => (
                <div key={ev.id} className="swarm-timeline-row">
                  <div className="swarm-timeline-dot" data-kind={ev.kind} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="swarm-timeline-head">
                      <span className="mono" style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', fontWeight: 600, color: 'var(--text-primary)' }}>
                        {ev.actor}
                      </span>
                      <span className="swarm-kind-badge">{ev.kind}</span>
                      <span className="mono swarm-clock">
                        <Clock size={9} aria-hidden="true" />
                        {formatClock(ev.timestamp)}
                      </span>
                    </div>
                    <div className="swarm-muted-copy" style={{ marginTop: 2 }}>
                      {ev.summary}
                    </div>
                    {ev.detail && (
                      <div className="ag-panel-muted-tag" style={{ marginTop: 2 }}>
                        {ev.detail}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </WrapperTag>
  );
}
