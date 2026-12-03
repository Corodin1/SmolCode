import {
  CheckCircle2,
  CircleDot,
  Copy,
  Download,
  FileCode2,
  Image as ImageIcon,
  Sparkles,
} from 'lucide-react';
import { useMemo } from 'react';
import type {
  GeneratedImageRecord,
  TelemetrySnapshot,
  TurnRecord,
  VramStatus,
} from '../../shared/types';
import { Tooltip } from '../Common/Tooltip';

interface ContextArtifactsTabProps {
  turns: TurnRecord[];
  latestTelemetry: TelemetrySnapshot | null;
  vram: VramStatus;
  canCompact: boolean;
  onInspectFile: (filePath: string) => void;
  onCompactThread: () => void;
  onSaveGeneratedImage: (image: GeneratedImageRecord) => void;
  onCopyGeneratedImage: (image: GeneratedImageRecord) => void;
  onReuseImagePrompt: (prompt: string) => void;
}

export function ContextArtifactsTab({
  turns,
  latestTelemetry,
  vram,
  canCompact,
  onInspectFile,
  onCompactThread,
  onSaveGeneratedImage,
  onCopyGeneratedImage,
  onReuseImagePrompt,
}: ContextArtifactsTabProps) {
  const latestLedger = useMemo(
    () => [...turns].reverse().find((t) => t.ledger)?.ledger ?? null,
    [turns],
  );
  const latestPlan = useMemo(
    () => [...turns].reverse().find((t) => t.plan)?.plan ?? null,
    [turns],
  );
  const generatedImages = useMemo(
    () => turns.flatMap((t) => t.generatedImages ?? []),
    [turns],
  );

  const totalSaved = latestTelemetry
    ? latestTelemetry.tokensSavedByAst +
      latestTelemetry.tokensSavedByHashline +
      latestTelemetry.tokensSavedByFolding +
      (latestTelemetry.tokensSavedByTrigram ?? 0)
    : 0;

  const contextPct = latestTelemetry?.contextBudget
    ? Math.min(
        100,
        Math.round((latestTelemetry.activeContextTokens / latestTelemetry.contextBudget) * 100),
      )
    : 0;

  return (
    <div className="ag-clean-scroll">
      {/* Telemetry */}
      <section className="ag-clean-section">
        <div className="ag-clean-section-hdr">
          <span>Context &amp; Cache</span>
          {canCompact && (
            <button type="button" className="ag-inline-link pressable" onClick={onCompactThread}>
              Compact
            </button>
          )}
        </div>

        {latestTelemetry ? (
          <div className="ag-clean-kv-list tabular-nums">
            <div className="ag-meter-track" style={{ marginBottom: 6 }}>
              <div
                className="ag-meter-fill"
                style={{ width: `${contextPct}%` }}
                data-warn={contextPct > 80}
              />
            </div>
            <div className="ag-clean-kv-row">
              <span>Context window</span>
              <span className="mono">
                {latestTelemetry.activeContextTokens.toLocaleString()} /{' '}
                {latestTelemetry.contextBudget.toLocaleString()} ({contextPct}%)
              </span>
            </div>
            <div className="ag-clean-kv-row">
              <span>KV cache hit</span>
              <span className="mono">{Math.round(latestTelemetry.kvCacheHitRate * 100)}%</span>
            </div>
            <div className="ag-clean-kv-row">
              <span>Tokens saved</span>
              <span className="mono">-{totalSaved.toLocaleString()}</span>
            </div>
            <div className="ag-clean-kv-row">
              <span>Throughput</span>
              <span className="mono">{latestTelemetry.evalTokensPerSec.toFixed(1)} tok/s</span>
            </div>
            {vram.totalMb > 0 && (
              <div className="ag-clean-kv-row">
                <span>VRAM free</span>
                <span className="mono">
                  {(vram.freeMb / 1024).toFixed(1)} / {(vram.totalMb / 1024).toFixed(1)} GB
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="ag-panel-muted-row">Send a message to inspect live context telemetry.</div>
        )}
      </section>

      {/* Active Plan */}
      {latestPlan && (
        <section className="ag-clean-section">
          <div className="ag-clean-section-hdr">
            <span>{latestPlan.title}</span>
            <span className="ag-panel-count">
              {latestPlan.steps.filter((s) => s.status === 'done').length}/{latestPlan.steps.length}
            </span>
          </div>
          <div className="ag-panel-list">
            {latestPlan.steps.map((step) => (
              <div key={step.id} className="ag-clean-step-row" data-status={step.status}>
                {step.status === 'done' ? (
                  <CheckCircle2 size={13} style={{ color: 'var(--accent-green)', flexShrink: 0 }} />
                ) : (
                  <CircleDot size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                )}
                <span>{step.title}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Working Memory */}
      {latestLedger && (
        <section className="ag-clean-section">
          <div className="ag-clean-section-hdr">
            <span>Working Memory</span>
          </div>
          {latestLedger.goal && (
            <div className="ag-clean-goal">{latestLedger.goal}</div>
          )}
          {latestLedger.modifiedFiles.length > 0 && (
            <div className="ag-panel-list">
              {latestLedger.modifiedFiles.map((fp) => (
                <button
                  key={fp}
                  type="button"
                  className="ag-panel-row ag-row-pressable hover-surface"
                  onClick={() => onInspectFile(fp)}
                >
                  <FileCode2 size={13.5} className="ag-panel-row-icon" aria-hidden="true" />
                  <span className="ag-panel-row-label mono">{fp}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Generated Images */}
      {generatedImages.length > 0 && (
        <section className="ag-clean-section">
          <div className="ag-clean-section-hdr">
            <span>Generated Images</span>
            <span className="ag-panel-count">{generatedImages.length}</span>
          </div>
          <div className="ag-artifact-grid">
            {generatedImages.map((img) => (
              <div key={img.id} className="ag-artifact-card">
                {img.dataUrl ? (
                  <img src={img.dataUrl} alt={img.prompt} className="ag-artifact-thumb" />
                ) : (
                  <div className="ag-artifact-placeholder">
                    <ImageIcon size={16} aria-hidden="true" />
                  </div>
                )}
                <div className="ag-artifact-actions">
                  <Tooltip label="Save to workspace">
                    <button
                      type="button"
                      className="ag-mini-icon-btn pressable"
                      onClick={() => onSaveGeneratedImage(img)}
                      aria-label="Save generated image to workspace"
                    >
                      <Download size={12} />
                    </button>
                  </Tooltip>
                  <Tooltip label="Copy image">
                    <button
                      type="button"
                      className="ag-mini-icon-btn pressable"
                      onClick={() => onCopyGeneratedImage(img)}
                      aria-label="Copy generated image"
                    >
                      <Copy size={12} />
                    </button>
                  </Tooltip>
                  <Tooltip label="Reuse prompt">
                    <button
                      type="button"
                      className="ag-mini-icon-btn pressable"
                      onClick={() => onReuseImagePrompt(img.prompt)}
                      aria-label="Reuse image prompt"
                    >
                      <Sparkles size={12} />
                    </button>
                  </Tooltip>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
