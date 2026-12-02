import { Bot, GitBranch, CheckCircle2, XCircle } from 'lucide-react';
import type { SubagentRunRecord } from '../../shared/types';

interface SubagentLaneCardProps {
  run: SubagentRunRecord;
}

export function SubagentLaneCard({ run }: SubagentLaneCardProps) {
  const isRunning = run.status === 'running';
  const isErr = run.status === 'error' || run.status === 'discarded';

  return (
    <div
      className="ag-subagent-card"
      data-running={isRunning ? 'true' : 'false'}
      style={{
        marginTop: 5,
        marginLeft: 20,
        padding: '8px 10px',
        borderRadius: 9,
        border: '1px solid var(--border-subtle)',
        background: 'var(--bg-surface)',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        fontSize: 'calc(11.5px * var(--text-scale, 1))',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
        {isRunning ? (
          <Bot size={12} style={{ color: 'var(--accent-brand)', flexShrink: 0 }} aria-hidden="true" />
        ) : isErr ? (
          <XCircle size={12} style={{ color: 'var(--accent-red)', flexShrink: 0 }} aria-hidden="true" />
        ) : (
          <CheckCircle2 size={12} style={{ color: 'var(--accent-green)', flexShrink: 0 }} aria-hidden="true" />
        )}
        {!isRunning && <Bot size={12} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />}
        <span
          className={isRunning ? 'shimmer-text' : undefined}
          style={{ fontWeight: 600, textTransform: 'capitalize' }}
        >
          {run.role}
        </span>
        <span className="codex-pill mono" style={{ height: 19, fontSize: 'calc(10px * var(--text-scale, 1))', padding: '0 6px' }}>
          {run.provider} · {run.model || 'default'}
        </span>
        {run.worktreeBranch && (
          <span className="codex-pill mono" style={{ height: 19, fontSize: 'calc(10px * var(--text-scale, 1))', padding: '0 6px' }}>
            <GitBranch size={10} aria-hidden="true" />
            <span>{run.worktreeBranch}</span>
          </span>
        )}
        <span className="mono tabular-nums" style={{ marginLeft: 'auto', color: 'var(--text-muted)', fontSize: 'calc(10.5px * var(--text-scale, 1))' }}>
          {run.tokensUsed > 0 ? `${run.tokensUsed} tok · ` : ''}
          {run.durationMs}ms
        </span>
      </div>
      {run.summary && (
        <div style={{ color: 'var(--text-secondary)', lineHeight: 1.4 }}>{run.summary}</div>
      )}
    </div>
  );
}
