import { ArrowUpRight, Bot, CheckCircle2, GitBranch, Network, XCircle } from 'lucide-react';
import type { SwarmSession } from '../../shared/types';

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
    <div className="swarm-summary-card">
      <div className="swarm-summary-head">
        <div className="swarm-summary-title-wrap">
          <span className="swarm-summary-icon">
            <Network size={14} aria-hidden="true" />
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="swarm-summary-title">
              <span>{swarm.plan?.goalTitle || swarm.title}</span>
              <span
                className="codex-pill mono"
                style={{
                  height: 19,
                  fontSize: 'calc(10px * var(--text-scale, 1))',
                  padding: '0 6px',
                  borderColor:
                    workingCount > 0
                      ? 'color-mix(in srgb, var(--accent-brand) 42%, var(--border-subtle))'
                      : 'var(--border-subtle)',
                  color: workingCount > 0 ? 'var(--accent-brand)' : 'var(--text-secondary)',
                }}
              >
                {workingCount > 0 ? `${workingCount} active` : `${doneCount}/${swarm.workers.length} done`}
              </span>
              {pendingMerges > 0 && (
                <span
                  className="codex-pill mono"
                  style={{
                    height: 19,
                    fontSize: 'calc(10px * var(--text-scale, 1))',
                    padding: '0 6px',
                    borderColor: 'color-mix(in srgb, var(--accent-amber) 45%, var(--border-subtle))',
                    color: 'var(--accent-amber)',
                  }}
                >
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
          className="codex-pill pressable hover-surface"
          onClick={() => onOpenMissionControl(swarm.turnId)}
          style={{
            height: 27,
            padding: '0 10px',
            fontSize: 'calc(11.5px * var(--text-scale, 1))',
            fontWeight: 550,
            color: 'var(--text-primary)',
            borderColor: 'color-mix(in srgb, var(--accent-brand) 38%, var(--border-default))',
            background: 'var(--accent-brand-soft)',
          }}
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
                <Bot size={11} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                <span className="mono">@{w.name}</span>
                <span style={{ color: 'var(--text-muted)', fontSize: 'calc(10px * var(--text-scale, 1))' }}>{w.role}</span>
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
