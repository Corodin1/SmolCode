import { Check, GitMerge, MessageSquare, Square, XCircle } from 'lucide-react';
import { useMemo } from 'react';
import type { SwarmSession, SwarmWorkerRecord } from '../../shared/types';
import { SwarmBeeIcon } from './SwarmBeeIcon';

interface SwarmHiveGraphProps {
  swarm: SwarmSession;
  selectedWorkerId: string | null;
  busyWorkerId: string | null;
  onSelectWorker: (workerId: string | null) => void;
  onFilterBoardByWorker: (workerName: string) => void;
  onMergeWorktree: (worker: SwarmWorkerRecord) => void;
  onKillWorker: (worker: SwarmWorkerRecord) => void;
}

const VB_W = 320;
const VB_H = 204;
const CX = VB_W / 2;
const CY = VB_H / 2;

interface NodePoint {
  worker: SwarmWorkerRecord;
  x: number;
  y: number;
  pathD: string;
  hasPulse: boolean;
  pulseReverse: boolean;
}

function computeRadialNodes(swarm: SwarmSession): NodePoint[] {
  const workers = swarm.workers;
  const count = workers.length;
  if (count === 0) return [];

  const rx = count <= 2 ? 96 : count <= 4 ? 106 : 112;
  const ry = count <= 2 ? 42 : count <= 4 ? 64 : 68;
  const recentMsgs = swarm.messages.slice(-6);

  return workers.map((w, idx) => {
    const angle =
      count === 1
        ? -Math.PI / 2
        : count === 2
          ? idx === 0
            ? Math.PI
            : 0
          : -Math.PI / 2 + (idx * 2 * Math.PI) / count;
    const x = Math.round(CX + Math.cos(angle) * rx);
    const y = Math.round(CY + Math.sin(angle) * ry);

    // Subtle orthogonal curve offset for Antigravity constellation arc
    const dx = x - CX;
    const dy = y - CY;
    const len = Math.max(1, Math.hypot(dx, dy));
    const curveSign = idx % 2 === 0 ? 1 : -1;
    const bend = 14 * curveSign;
    const mx = Math.round((CX + x) / 2 + (-dy / len) * bend);
    const my = Math.round((CY + y) / 2 + (dx / len) * bend);

    const isWorking = w.status === 'working' || w.status === 'queued' || w.status === 'waiting';
    const matchingMsg = [...recentMsgs]
      .reverse()
      .find(
        (m) =>
          m.from.toLowerCase() === w.name.toLowerCase() ||
          m.to.toLowerCase() === `@${w.name.toLowerCase()}`,
      );
    const hasPulse = isWorking || Boolean(matchingMsg && swarm.status === 'running');
    const pulseReverse = Boolean(matchingMsg && matchingMsg.from.toLowerCase() === w.name.toLowerCase());
    const pathD = pulseReverse ? `M ${x} ${y} Q ${mx} ${my} ${CX} ${CY}` : `M ${CX} ${CY} Q ${mx} ${my} ${x} ${y}`;

    return {
      worker: w,
      x,
      y,
      pathD,
      hasPulse,
      pulseReverse,
    };
  });
}

export function SwarmHiveGraph({
  swarm,
  selectedWorkerId,
  busyWorkerId,
  onSelectWorker,
  onFilterBoardByWorker,
  onMergeWorktree,
  onKillWorker,
}: SwarmHiveGraphProps) {
  const nodes = useMemo(() => computeRadialNodes(swarm), [swarm]);
  const activeCount = swarm.workers.filter(
    (w) => w.status === 'working' || w.status === 'queued' || w.status === 'waiting',
  ).length;
  const doneCount = swarm.workers.filter((w) => w.status === 'done').length;
  const selectedWorker =
    swarm.workers.find((w) => w.id === selectedWorkerId) ?? null;

  return (
    <div className="swarm-hive-wrap" aria-label="Swarm Bee & Nodes Topology">
      <div className="swarm-hive-canvas" data-active={activeCount > 0 ? 'true' : 'false'}>
        <svg
          className="swarm-hive-svg"
          viewBox={`0 0 ${VB_W} ${VB_H}`}
          preserveAspectRatio="xMidYMid meet"
          aria-hidden="true"
        >
          {/* Subtle Concentric Hive Orbit Rings */}
          <ellipse
            cx={CX}
            cy={CY}
            rx={62}
            ry={40}
            className="swarm-hive-orbit"
          />
          <ellipse
            cx={CX}
            cy={CY}
            rx={110}
            ry={68}
            className="swarm-hive-orbit"
          />

          {/* Curved Bezier Links & Animated Signal Packets */}
          {nodes.map((node) => {
            const isWorking =
              node.worker.status === 'working' ||
              node.worker.status === 'queued' ||
              node.worker.status === 'waiting';
            const isSelected = selectedWorker?.id === node.worker.id;
            return (
              <g key={node.worker.id}>
                <path
                  d={node.pathD}
                  className="swarm-hive-link"
                  data-status={node.worker.status}
                  data-selected={isSelected ? 'true' : 'false'}
                />
                {(isWorking || node.hasPulse) && (
                  <circle r={2.8} className="swarm-link-packet">
                    <animateMotion
                      dur={isWorking ? '1.5s' : '2.2s'}
                      repeatCount="indefinite"
                      path={node.pathD}
                    />
                  </circle>
                )}
              </g>
            );
          })}
        </svg>

        {/* Central Coordinator Bee Hub */}
        <div
          className="swarm-hive-hub"
          data-active={activeCount > 0 ? 'true' : 'false'}
          style={{ left: `${(CX / VB_W) * 100}%`, top: `${(CY / VB_H) * 100}%` }}
        >
          {activeCount > 0 && <span className="swarm-hive-pulse-ring" aria-hidden="true" />}
          <button
            type="button"
            className="swarm-hive-hub-btn pressable"
            onClick={() => onSelectWorker(null)}
            title="Coordinator Hub"
            aria-label={`Coordinator Hub (${activeCount} active, ${doneCount} done)`}
          >
            <SwarmBeeIcon size={17} active={activeCount > 0} />
          </button>
          <span className="swarm-hive-node-label">coordinator</span>
        </div>

        {/* Radial Worker Bee Nodes */}
        {nodes.map((node, idx) => {
          const w = node.worker;
          const isRunning =
            w.status === 'working' || w.status === 'queued' || w.status === 'waiting';
          const isSelected = selectedWorker?.id === w.id;
          return (
            <div
              key={w.id}
              className="swarm-hive-node-anchor"
              style={{
                left: `${(node.x / VB_W) * 100}%`,
                top: `${(node.y / VB_H) * 100}%`,
              }}
            >
              <div
                className="swarm-hive-node-bob"
                data-floating={isRunning ? 'true' : 'false'}
                style={{ '--node-delay': `${(idx % 5) * 280}ms` } as React.CSSProperties}
              >
                {isRunning && <span className="swarm-hive-pulse-ring" aria-hidden="true" />}
                <button
                  type="button"
                  className="swarm-hive-node-btn pressable"
                  data-status={w.status}
                  data-selected={isSelected ? 'true' : 'false'}
                  onClick={() => onSelectWorker(isSelected ? null : w.id)}
                  aria-pressed={isSelected}
                  aria-label={`Inspect worker @${w.name} (${w.status})`}
                  title={`@${w.name} (${w.role}) — ${w.currentAction || w.status}`}
                >
                  <SwarmBeeIcon size={12.5} active={w.status === 'working'} />
                  {w.status === 'done' && (
                    <span className="swarm-hive-state-dot" data-state="done" aria-hidden="true">
                      <Check size={7.5} strokeWidth={3} />
                    </span>
                  )}
                  {(w.status === 'error' || w.status === 'killed') && (
                    <span className="swarm-hive-state-dot" data-state="error" aria-hidden="true">
                      <XCircle size={8} />
                    </span>
                  )}
                </button>
              </div>
              <span className="swarm-hive-node-label mono" data-selected={isSelected ? 'true' : 'false'}>
                @{w.name}
              </span>
            </div>
          );
        })}

        {nodes.length === 0 && (
          <div className="swarm-hive-empty-hint">
            Awaiting worker dispatch...
          </div>
        )}
      </div>

      {/* Inline Selected Worker Inspector */}
      {selectedWorker && (
        <div className="swarm-node-inspector ag-step-details">
          <div className="swarm-node-inspector-head">
            <span className="mono" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
              @{selectedWorker.name}
            </span>
            <span className="ag-panel-count">{selectedWorker.role}</span>
            <span className="ag-panel-muted-tag mono tabular-nums" style={{ marginLeft: 'auto' }}>
              {selectedWorker.stepsCompleted}
              {selectedWorker.maxSteps ? `/${selectedWorker.maxSteps}` : ''} steps ·{' '}
              {selectedWorker.tokensUsed.toLocaleString()} tok
            </span>
          </div>
          <div className="swarm-node-inspector-body">
            {selectedWorker.status === 'working' || selectedWorker.status === 'queued'
              ? selectedWorker.currentAction || 'Working...'
              : selectedWorker.summary || selectedWorker.brief}
          </div>
          <div className="swarm-node-inspector-actions">
            <button
              type="button"
              className="codex-pill pressable hover-surface"
              onClick={() => onFilterBoardByWorker(selectedWorker.name)}
            >
              <MessageSquare size={10.5} aria-hidden="true" />
              <span>Board</span>
            </button>
            {selectedWorker.mergeStatus === 'pending' &&
              (selectedWorker.modifiedFiles?.length ?? 0) > 0 && (
                <button
                  type="button"
                  className="codex-pill pressable hover-surface swarm-merge-pill"
                  onClick={() => onMergeWorktree(selectedWorker)}
                  disabled={busyWorkerId === selectedWorker.id}
                >
                  <GitMerge size={10.5} aria-hidden="true" />
                  <span>Merge ({selectedWorker.modifiedFiles?.length})</span>
                </button>
              )}
            {(selectedWorker.status === 'working' ||
              selectedWorker.status === 'queued' ||
              selectedWorker.status === 'waiting') && (
              <button
                type="button"
                className="codex-pill pressable hover-surface swarm-kill-pill"
                onClick={() => onKillWorker(selectedWorker)}
                disabled={busyWorkerId === selectedWorker.id}
              >
                <Square size={9.5} aria-hidden="true" />
                <span>Stop</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
