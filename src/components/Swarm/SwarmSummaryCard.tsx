import { ArrowUpRight, CheckCircle2, GitBranch, XCircle } from 'lucide-react';
import type { SwarmSession } from '../../shared/types';
import { SwarmBeeIcon } from './SwarmBeeIcon';

interface SwarmSummaryCardProps {
  swarm: SwarmSession;
  onOpenMissionControl: (turnId: string) => void;
}

export function SwarmSummaryCard({ swarm, onOpenMissionControl }: SwarmSummaryCardProps) {
  const workingCount = swarm.workers.filter(
    (w) => w.status === 'working' || w.status === 'queued' || w.status === 'waiting',
  ).length;
  const doneCount = swarm.workers.filter((w) => w.status === 'done').length;
  const errCount = swarm.workers.filter(
    (w) => w.status === 'error' || w.status === 'killed',
  ).length;
  const pendingMerges = swarm.workers.filter(
    (w) => w.mergeStatus === 'pending' && (w.modifiedFiles?.length ?? 0) > 0,
  ).length;
  const lastMsg = swarm.messages[swarm.messages.length - 1];

  return (
    <div className="swarm-summary-card" data-active={workingCount > 0 ? 'true' : 'false'}>
      <div className="swarm-summary-head">
        <div className="swarm-summary-title-wrap">
          <span className="swarm-summary-icon" data-active={workingCount > 0 ? 'true' : 'false'}>
            <SwarmBeeIcon size={14} active={workingCount > 0} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="swarm-summary-title">
              <span>{swarm.plan?.goalTitle || swarm.title}</span>
              <span
                className="ag-panel-count mono tabular-nums"
                style={
                  workingCount > 0
                    ? { color: 'var(--accent-brand)', background: 'var(--accent-brand-soft)' }
                    : undefined
                }
              >
                {workingCount > 0 ? `${workingCount} active` : `${doneCount}/${swarm.workers.length} done`}
              </span>
              {pendingMerges > 0 && (
                <span className="codex-pill mono swarm-diff-ready-pill">
                  <GitBranch size={10} aria-hidden="true" />
                  <span>{pendingMerges} diff ready</span>
                </span>
              )}
            </div>
            {swarm.plan?.goalLine && (
              <div className="swarm-summary-sub">{swarm.plan.goalLine}</div>
            )}
          </div>
        </div>

        <button
          type="button"
          className="codex-pill pressable hover-surface swarm-open-btn"
          onClick={() => onOpenMissionControl(swarm.turnId)}
        >
          <span>Mission Control</span>
          <ArrowUpRight size={12} aria-hidden="true" />
        </button>
      </div>

      {swarm.workers.length > 0 && (
        <div className="swarm-summary-roster">
          {swarm.workers.map((w) => {
            const isActive =
              w.status === 'working' || w.status === 'queued' || w.status === 'waiting';
            const isBad = w.status === 'error' || w.status === 'killed';
            return (
              <button
                key={w.id}
                type="button"
                className="swarm-worker-chip pressable hover-surface"
                onClick={() => onOpenMissionControl(swarm.turnId)}
                title={w.currentAction || w.summary || w.role}
              >
                {isActive ? (
                  <span className="status-orb" aria-hidden="true" />
                ) : isBad ? (
                  <XCircle size={11} style={{ color: 'var(--accent-red)' }} aria-hidden="true" />
                ) : (
                  <CheckCircle2 size={11} style={{ color: 'var(--accent-green)' }} aria-hidden="true" />
                )}
                <SwarmBeeIcon size={11} active={w.status === 'working'} />
                <span className="mono">@{w.name}</span>
                <span className="ag-panel-muted-tag">{w.role}</span>
              </button>
            );
          })}
        </div>
      )}

      {lastMsg && (
        <div className="swarm-summary-feed">
          <span className="mono" style={{ color: 'var(--accent-brand)', fontWeight: 600 }}>
            {lastMsg.from} → {lastMsg.to}:
          </span>{' '}
          <span style={{ color: 'var(--text-secondary)' }}>
            {lastMsg.content.slice(0, 140)}
            {lastMsg.content.length > 140 ? '…' : ''}
          </span>
        </div>
      )}

      {errCount > 0 && (
        <div style={{ fontSize: 'calc(11px * var(--text-scale, 1))', color: 'var(--accent-red)' }}>
          {errCount} worker{errCount === 1 ? '' : 's'} reported an issue — inspect in Mission Control.
        </div>
      )}
    </div>
  );
}
