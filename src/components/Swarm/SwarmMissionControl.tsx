import {
  Activity,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  GitBranch,
  GitMerge,
  Layers,
  MessageSquare,
  Network,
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

export type SwarmTab = 'overview' | 'board' | 'workers' | 'timeline';

interface SwarmMissionControlProps {
  swarm: SwarmSession;
  width: number;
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
  width,
  onClose,
  onRefreshTurns,
  onToast,
}: SwarmMissionControlProps) {
  const [tab, setTab] = useState<SwarmTab>('overview');
  const [boardTarget, setBoardTarget] = useState('@all');
  const [boardFilter, setBoardFilter] = useState<string>('all');
  const [boardInput, setBoardInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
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
    { id: 'workers', label: 'Workers', icon: Bot, badge: swarm.workers.length },
    { id: 'timeline', label: 'Timeline', icon: Activity },
  ];

  return (
    <aside
      className="swarm-pane"
      style={{ width }}
      aria-label="Swarm Mission Control"
    >
      {/* Header */}
      <div className="swarm-pane-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span className="swarm-summary-icon">
            <Network size={14} aria-hidden="true" />
          </span>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: 'calc(13px * var(--text-scale, 1))',
                fontWeight: 600,
                color: 'var(--text-primary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {swarm.title}
            </div>
            <div
              className="mono tabular-nums"
              style={{ fontSize: 'calc(10.5px * var(--text-scale, 1))', color: 'var(--text-muted)', display: 'flex', gap: 8 }}
            >
              <span>{counts.active > 0 ? `${counts.active} working` : swarm.status}</span>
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

      {/* Tab Bar */}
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
              <Icon size={12} aria-hidden="true" />
              <span>{t.label}</span>
              {t.badge !== undefined && t.badge > 0 && (
                <span className="swarm-tab-badge tabular-nums">{t.badge}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="swarm-pane-body">
        {tab === 'overview' && (
          <div className="swarm-section-stack">
            <div className="swarm-goal-card">
              <div className="swarm-eyebrow">SWARM GOAL</div>
              <div style={{ fontSize: 'calc(13.5px * var(--text-scale, 1))', fontWeight: 600, color: 'var(--text-primary)' }}>
                {swarm.plan?.goalTitle || swarm.title}
              </div>
              {swarm.plan?.goalLine && (
                <div style={{ fontSize: 'calc(12px * var(--text-scale, 1))', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                  {swarm.plan.goalLine}
                </div>
              )}
            </div>

            <div className="swarm-eyebrow" style={{ marginTop: 4 }}>
              OUTCOME THREADS ({swarm.plan?.threads.length ?? 0})
            </div>

            {(!swarm.plan?.threads || swarm.plan.threads.length === 0) && (
              <div className="swarm-empty">
                No outcome threads defined yet. Workers will appear here as the coordinator dispatches tasks.
              </div>
            )}

            {(swarm.plan?.threads ?? []).map((grp) => {
              const groupWorkers = swarm.workers.filter((w) =>
                grp.workerNames.includes(w.name) || w.threadGroupId === grp.id,
              );
              const grpDone = groupWorkers.filter((w) => w.status === 'done').length;
              return (
                <div key={grp.id} className="swarm-thread-card">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <span style={{ fontSize: 'calc(12.5px * var(--text-scale, 1))', fontWeight: 600, color: 'var(--text-primary)' }}>
                      {grp.title}
                    </span>
                    <span className="codex-pill mono" style={{ height: 18, fontSize: 'calc(10px * var(--text-scale, 1))', padding: '0 6px' }}>
                      {grpDone}/{Math.max(groupWorkers.length, grp.workerNames.length)}
                    </span>
                  </div>
                  <div style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                    {grp.goal}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 4 }}>
                    {groupWorkers.map((w) => (
                      <div key={w.id} className="swarm-mini-worker-row">
                        {renderStatusIcon(w.status)}
                        <span className="mono" style={{ fontWeight: 600, fontSize: 'calc(11.5px * var(--text-scale, 1))' }}>
                          @{w.name}
                        </span>
                        <span
                          style={{
                            color: 'var(--text-muted)',
                            fontSize: 'calc(11px * var(--text-scale, 1))',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            flex: 1,
                          }}
                        >
                          {swarm.plan?.tasks[w.name] || w.currentAction || w.role}
                        </span>
                        {w.mergeStatus === 'pending' && (w.modifiedFiles?.length ?? 0) > 0 && (
                          <button
                            type="button"
                            className="codex-pill pressable"
                            style={{
                              height: 20,
                              fontSize: 'calc(10px * var(--text-scale, 1))',
                              padding: '0 6px',
                              borderColor: 'var(--accent-green)',
                              color: 'var(--accent-green)',
                            }}
                            onClick={() => void handleMergeWorktree(w)}
                            disabled={busyWorkerId === w.id}
                          >
                            <GitMerge size={10} aria-hidden="true" />
                            <span>Merge</span>
                          </button>
                        )}
                        {w.mergeStatus === 'merged' && (
                          <span style={{ fontSize: 'calc(10.5px * var(--text-scale, 1))', color: 'var(--accent-green)' }}>Merged</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'board' && (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, gap: 10 }}>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {['all', 'coordinator', ...swarm.workers.map((w) => w.name)].map((actor) => {
                const active = boardFilter === actor;
                return (
                  <button
                    key={actor}
                    type="button"
                    className="codex-pill pressable hover-surface"
                    onClick={() => setBoardFilter(actor)}
                    style={{
                      height: 22,
                      padding: '0 8px',
                      fontSize: 'calc(10.5px * var(--text-scale, 1))',
                      borderColor: active ? 'var(--accent-brand)' : 'var(--border-subtle)',
                      background: active ? 'var(--accent-brand-soft)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {actor === 'all' ? 'All posts' : actor === 'coordinator' ? 'Coordinator' : `@${actor}`}
                  </button>
                );
              })}
            </div>

            <div className="swarm-board-feed">
              {filteredMessages.length === 0 ? (
                <div className="swarm-empty">No board messages yet.</div>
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
                      <span className="mono" style={{ marginLeft: 'auto', fontSize: 'calc(10px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
                        {formatClock(m.timestamp)}
                      </span>
                    </div>
                    <div className="swarm-board-msg-body">{m.content}</div>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendBoardMessage} className="swarm-board-composer">
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <select
                  value={boardTarget}
                  onChange={(e) => setBoardTarget(e.target.value)}
                  aria-label="Swarm message recipient"
                  style={{
                    height: 28,
                    borderRadius: 7,
                    border: '1px solid var(--border-default)',
                    background: 'var(--bg-elevated)',
                    fontSize: 'calc(11px * var(--text-scale, 1))',
                    padding: '0 6px',
                  }}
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
                  placeholder="Steer or message swarm workers..."
                  style={{
                    flex: 1,
                    height: 28,
                    borderRadius: 7,
                    border: '1px solid var(--border-default)',
                    background: 'var(--bg-elevated)',
                    padding: '0 9px',
                    fontSize: 'calc(12px * var(--text-scale, 1))',
                  }}
                />
                <button
                  type="submit"
                  className="pressable"
                  disabled={!boardInput.trim() || sendingMsg}
                  style={{
                    height: 28,
                    width: 28,
                    borderRadius: 7,
                    border: 'none',
                    background: 'var(--accent-brand)',
                    color: '#fff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                  aria-label="Post message to Swarm Board"
                >
                  <Send size={12} aria-hidden="true" />
                </button>
              </div>
            </form>
          </div>
        )}

        {tab === 'workers' && (
          <div className="swarm-section-stack">
            {swarm.workers.length === 0 ? (
              <div className="swarm-empty">No workers spawned yet.</div>
            ) : (
              swarm.workers.map((w) => {
                const isRunning =
                  w.status === 'working' || w.status === 'queued' || w.status === 'waiting';
                const expanded = Boolean(expandedWorkers[w.id]);
                const diff = diffByWorker[w.id];
                const hasWorktreeChanges =
                  Boolean(w.worktreeBranch) && (w.modifiedFiles?.length ?? 0) > 0;
                return (
                  <div key={w.id} className="swarm-worker-card" data-running={isRunning ? 'true' : 'false'}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      {renderStatusIcon(w.status)}
                      <span className="mono" style={{ fontWeight: 650, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
                        @{w.name}
                      </span>
                      <span className="codex-pill" style={{ height: 18, fontSize: 'calc(10px * var(--text-scale, 1))', padding: '0 6px' }}>
                        {w.role}
                      </span>
                      <span className="codex-pill mono" style={{ height: 18, fontSize: 'calc(10px * var(--text-scale, 1))', padding: '0 6px' }}>
                        {w.provider} · {w.model || 'default'}
                      </span>
                      <span
                        className="mono tabular-nums"
                        style={{ marginLeft: 'auto', fontSize: 'calc(10.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}
                      >
                        {w.tokensUsed > 0 ? `${w.tokensUsed} tok · ` : ''}
                        {formatDuration(w.durationMs)}
                      </span>
                    </div>

                    <div style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
                      {w.currentAction && isRunning ? w.currentAction : w.summary || w.brief.slice(0, 140)}
                    </div>

                    {w.worktreeBranch && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="codex-pill mono" style={{ height: 19, fontSize: 'calc(10px * var(--text-scale, 1))', padding: '0 6px' }}>
                          <GitBranch size={10} aria-hidden="true" />
                          <span>{w.worktreeBranch}</span>
                        </span>
                        {w.modifiedFiles && w.modifiedFiles.length > 0 && (
                          <span className="mono" style={{ fontSize: 'calc(10.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
                            {w.modifiedFiles.length} file{w.modifiedFiles.length === 1 ? '' : 's'} changed
                          </span>
                        )}
                        {w.mergeStatus === 'merged' && (
                          <span style={{ fontSize: 'calc(11px * var(--text-scale, 1))', color: 'var(--accent-green)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <Check size={11} aria-hidden="true" /> Merged
                          </span>
                        )}
                        {w.mergeStatus === 'discarded' && (
                          <span style={{ fontSize: 'calc(11px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>Discarded</span>
                        )}
                      </div>
                    )}

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                      <button
                        type="button"
                        className="codex-pill pressable hover-surface"
                        onClick={() =>
                          setExpandedWorkers((prev) => ({ ...prev, [w.id]: !prev[w.id] }))
                        }
                        style={{ height: 22, padding: '0 8px', fontSize: 'calc(10.5px * var(--text-scale, 1))' }}
                      >
                        {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        <span>Tools ({w.toolCalls.length})</span>
                      </button>

                      {isRunning && (
                        <button
                          type="button"
                          className="codex-pill pressable hover-surface"
                          onClick={() => void handleKillWorker(w)}
                          disabled={busyWorkerId === w.id}
                          style={{
                            height: 22,
                            padding: '0 8px',
                            fontSize: 'calc(10.5px * var(--text-scale, 1))',
                            color: 'var(--accent-red)',
                          }}
                        >
                          <Square size={10} aria-hidden="true" />
                          <span>Kill</span>
                        </button>
                      )}

                      {hasWorktreeChanges && w.mergeStatus === 'pending' && (
                        <>
                          <button
                            type="button"
                            className="codex-pill pressable hover-surface"
                            onClick={() => void handleViewDiff(w)}
                            disabled={busyWorkerId === w.id}
                            style={{ height: 22, padding: '0 8px', fontSize: 'calc(10.5px * var(--text-scale, 1))' }}
                          >
                            <span>{diff ? 'Hide Diff' : 'View Diff'}</span>
                          </button>
                          <button
                            type="button"
                            className="codex-pill pressable"
                            onClick={() => void handleMergeWorktree(w)}
                            disabled={busyWorkerId === w.id}
                            style={{
                              height: 22,
                              padding: '0 8px',
                              fontSize: 'calc(10.5px * var(--text-scale, 1))',
                              borderColor: 'var(--accent-green)',
                              background: 'var(--accent-green-soft)',
                              color: 'var(--accent-green)',
                            }}
                          >
                            <GitMerge size={10} aria-hidden="true" />
                            <span>Merge</span>
                          </button>
                          <button
                            type="button"
                            className="codex-pill pressable hover-surface"
                            onClick={() => void handleDiscardWorktree(w)}
                            disabled={busyWorkerId === w.id}
                            style={{
                              height: 22,
                              padding: '0 8px',
                              fontSize: 'calc(10.5px * var(--text-scale, 1))',
                              color: 'var(--accent-red)',
                            }}
                          >
                            <Trash2 size={10} aria-hidden="true" />
                            <span>Discard</span>
                          </button>
                        </>
                      )}
                    </div>

                    {expanded && (
                      <div className="swarm-worker-tools">
                        {w.toolCalls.length === 0 ? (
                          <div style={{ fontSize: 'calc(11px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>No tool calls yet.</div>
                        ) : (
                          w.toolCalls.map((tc) => (
                            <div key={tc.id} className="swarm-worker-tool-row">
                              <span
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: '50%',
                                  background:
                                    tc.status === 'ok'
                                      ? 'var(--accent-green)'
                                      : tc.status === 'error'
                                        ? 'var(--accent-red)'
                                        : 'var(--accent-brand)',
                                  flexShrink: 0,
                                }}
                              />
                              <span className="mono" style={{ fontWeight: 550 }}>
                                {tc.toolName}
                              </span>
                              <span
                                style={{
                                  color: 'var(--text-muted)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  flex: 1,
                                }}
                              >
                                {tc.summary}
                              </span>
                              {tc.durationMs !== undefined && (
                                <span className="mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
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
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === 'timeline' && (
          <div className="swarm-section-stack">
            {swarm.timeline.length === 0 ? (
              <div className="swarm-empty">No timeline events recorded yet.</div>
            ) : (
              swarm.timeline.map((ev) => (
                <div key={ev.id} className="swarm-timeline-row">
                  <div className="swarm-timeline-dot" data-kind={ev.kind} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="mono" style={{ fontSize: 'calc(11px * var(--text-scale, 1))', fontWeight: 600, color: 'var(--text-primary)' }}>
                        {ev.actor}
                      </span>
                      <span className="swarm-kind-badge">{ev.kind}</span>
                      <span className="mono" style={{ marginLeft: 'auto', fontSize: 'calc(10px * var(--text-scale, 1))', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Clock size={9} aria-hidden="true" />
                        {formatClock(ev.timestamp)}
                      </span>
                    </div>
                    <div style={{ fontSize: 'calc(11.5px * var(--text-scale, 1))', color: 'var(--text-secondary)', marginTop: 2 }}>
                      {ev.summary}
                    </div>
                    {ev.detail && (
                      <div style={{ fontSize: 'calc(11px * var(--text-scale, 1))', color: 'var(--text-muted)', marginTop: 2 }}>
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
    </aside>
  );
}
