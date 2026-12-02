import { X } from 'lucide-react';
import type { TelemetrySnapshot, VramStatus } from '../../shared/types';
import { FrostedSurface } from '../Common/FrostedSurface';

interface EfficiencyPopoverProps {
  telemetry: TelemetrySnapshot | null;
  vram: VramStatus;
  onCompactThread?: () => void;
  onClose: () => void;
}

export function EfficiencyPopover({
  telemetry,
  vram,
  onCompactThread,
  onClose,
}: EfficiencyPopoverProps) {
  const totalSaved = telemetry
    ? telemetry.tokensSavedByAst +
      telemetry.tokensSavedByHashline +
      telemetry.tokensSavedByFolding +
      (telemetry.tokensSavedByTrigram ?? 0)
    : 0;

  const totalStageMs = telemetry
    ? Math.max(
        1,
        telemetry.stageTimingsMs.prefetch +
          telemetry.stageTimingsMs.scout +
          telemetry.stageTimingsMs.think +
          telemetry.stageTimingsMs.verify,
      )
    : 1;

  const costLabel =
    telemetry?.cacheStats && telemetry.cacheStats.estimatedCostUsd > 0
      ? `$${telemetry.cacheStats.estimatedCostUsd.toFixed(4)}`
      : '$0.00 (Local)';

  return (
    <FrostedSurface
      variant="popover"
      cornerRadius={14}
      className="codex-popover"
      role="dialog"
      aria-label="Context and Inference Telemetry"
      style={{
        position: 'absolute',
        bottom: 36,
        right: 0,
        width: 340,
        padding: 14,
        zIndex: 'var(--z-popover)',
        '--transform-origin': 'bottom right',
      } as React.CSSProperties}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 10,
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 'calc(12.5px * var(--text-scale, 1))' }}>
          Efficiency, Cache &amp; VRAM HUD
        </span>
        <button
          type="button"
          className="pressable hover-surface"
          onClick={onClose}
          aria-label="Close context stats"
          style={{
            width: 22,
            height: 22,
            border: 'none',
            borderRadius: 6,
            background: 'transparent',
            color: 'var(--text-muted)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>

      {telemetry ? (
        <div
          className="tabular-nums"
          style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 'calc(12px * var(--text-scale, 1))' }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-secondary)' }}>
              Active Context {telemetry.adaptiveNumCtx ? '(Adaptive)' : ''}
            </span>
            <span className="mono">
              {telemetry.activeContextTokens} / {telemetry.contextBudget}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-secondary)' }}>
              KV / Prompt Cache{' '}
              {telemetry.cacheStats?.cacheSource === 'provider-reported' ? '(Verified)' : ''}
            </span>
            <span className="mono" style={{ color: 'var(--accent-green)' }}>
              {Math.round(telemetry.kvCacheHitRate * 100)}% (
              {telemetry.cacheStats?.cachedInputTokens
                ? `${telemetry.cacheStats.cachedInputTokens} hit`
                : `${telemetry.kvPrefixTokens} tok`}
              )
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Tokens Saved (AST/Hash/Fold)</span>
            <span className="mono">-{totalSaved}</span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Throughput / TTFT</span>
            <span className="mono">
              {telemetry.evalTokensPerSec} tok/s · {telemetry.promptEvalMs}ms
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Estimated Turn Cost</span>
            <span className="mono">{costLabel}</span>
          </div>

          {/* Stage timing bar */}
          <div style={{ marginTop: 4 }}>
            <div
              style={{
                display: 'flex',
                height: 5,
                borderRadius: 999,
                overflow: 'hidden',
                background: 'var(--bg-surface)',
              }}
              aria-hidden="true"
            >
              <div
                style={{
                  width: `${(telemetry.stageTimingsMs.prefetch / totalStageMs) * 100}%`,
                  background: 'var(--accent-green)',
                }}
              />
              <div
                style={{
                  width: `${(telemetry.stageTimingsMs.scout / totalStageMs) * 100}%`,
                  background: 'var(--accent-blue)',
                }}
              />
              <div
                style={{
                  width: `${(telemetry.stageTimingsMs.think / totalStageMs) * 100}%`,
                  background: 'var(--accent-brand)',
                }}
              />
              <div
                style={{
                  width: `${(telemetry.stageTimingsMs.verify / totalStageMs) * 100}%`,
                  background: 'var(--accent-amber)',
                }}
              />
            </div>
            <div
              className="mono"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 'calc(10px * var(--text-scale, 1))',
                color: 'var(--text-muted)',
                marginTop: 4,
              }}
            >
              <span>Prefetch {telemetry.stageTimingsMs.prefetch}ms</span>
              <span>Scout {telemetry.stageTimingsMs.scout}ms</span>
              <span>Think {telemetry.stageTimingsMs.think}ms</span>
              <span>Verify {telemetry.stageTimingsMs.verify}ms</span>
            </div>
          </div>

          {telemetry.vramSpillDetected && (
            <div
              style={{
                marginTop: 2,
                padding: '5px 8px',
                borderRadius: 7,
                background: 'var(--accent-amber-soft)',
                color: 'var(--accent-amber)',
                fontSize: 'calc(11px * var(--text-scale, 1))',
              }}
            >
              CPU layer spill detected — Adaptive num_ctx will tighten next turn.
            </div>
          )}
        </div>
      ) : (
        <p style={{ margin: '0 0 8px 0', fontSize: 'calc(12px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
          Send a prompt to inspect active context usage, verified cache hit rate, and speed.
        </p>
      )}

      <div
        style={{
          marginTop: 10,
          paddingTop: 8,
          borderTop: '1px solid var(--border-subtle)',
          fontSize: 'calc(11.5px * var(--text-scale, 1))',
          color: 'var(--text-secondary)',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>GPU VRAM</span>
          <span className="mono tabular-nums">
            {vram.totalMb > 0
              ? `${vram.freeMb} / ${vram.totalMb} MiB free`
              : 'Probe unavailable'}
          </span>
        </div>
        {onCompactThread && (
          <button
            type="button"
            className="pressable hover-surface"
            onClick={() => {
              onCompactThread();
              onClose();
            }}
            style={{
              height: 28,
              borderRadius: 7,
              border: '1px solid var(--border-default)',
              background: 'var(--bg-surface)',
              fontSize: 'calc(12px * var(--text-scale, 1))',
              fontWeight: 500,
              color: 'var(--text-primary)',
            }}
          >
            Compact thread context (/compact)
          </button>
        )}
      </div>
    </FrostedSurface>
  );
}
