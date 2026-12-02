import {
  ArrowUp,
  Brain,
  ChevronDown,
  Cloud,
  Code2,
  Cpu,
  ListChecks,
  Mic,
  MicOff,
  Plus,
  Shield,
  Square,
  Wand2,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { resolveEffectiveThinking } from '../../shared/thinking';
import type {
  ImageGenSize,
  InferenceProvider,
  OllamaModelInfo,
  TelemetrySnapshot,
  ThreadRecord,
  ToolSystemMode,
  VramStatus,
} from '../../shared/types';
import { Tooltip } from '../Common/Tooltip';
import { EfficiencyPopover } from '../Thread/EfficiencyPopover';
import {
  APPROVAL_OPTIONS,
  AttachActionsPopover,
  IMAGE_SIZE_OPTIONS,
  ImageSizePopover,
  ModelSelectorPopover,
  PROVIDER_LABELS,
  RunControlsPopover,
  shortModelName,
} from './ComposerPopovers';
import { EFFORT_TIERS, EffortSignalIcon } from './EffortSlider';

interface ComposerBarProps {
  thread: ThreadRecord;
  models: OllamaModelInfo[];
  vram: VramStatus;
  latestTelemetry: TelemetrySnapshot | null;
  inferenceProvider?: InferenceProvider;
  providerAccountTier?: 'free' | 'paid' | null;
  toolSystem?: ToolSystemMode;
  modelCatalogError?: string | null;
  showAdvancedDualModel: boolean;
  pinFastToCpu: boolean;
  activeContextTokens: number;
  contextBudget: number;
  isBusy: boolean;
  canSend: boolean;
  followUpMode: 'queue' | 'steer';
  recording: boolean;
  transcribing: boolean;
  statsOpen?: boolean;
  imageGenSize?: ImageGenSize;
  onChangeImageGenSize?: (size: ImageGenSize) => void;
  onOpenModelSettings?: () => void;
  onSetStatsOpen?: (open: boolean) => void;
  onToggleFollowUpMode: () => void;
  onToggleRecording: () => void;
  onAttachFiles: () => void;
  onOpenSkills: () => void;
  onCompactThread: () => void;
  onUpdateThread: (patch: Partial<ThreadRecord>) => void;
  onSend: () => void;
  onStop: () => void;
}

type OpenMenu = 'attach' | 'main' | 'controls' | 'imageSize' | 'stats' | null;

export function ComposerBar({
  thread,
  models,
  vram,
  latestTelemetry,
  inferenceProvider = 'local',
  providerAccountTier,
  toolSystem = 'smolcode',
  modelCatalogError,
  showAdvancedDualModel,
  pinFastToCpu,
  activeContextTokens,
  contextBudget,
  isBusy,
  canSend,
  followUpMode,
  recording,
  transcribing,
  statsOpen,
  imageGenSize = '1024x1024',
  onChangeImageGenSize,
  onOpenModelSettings,
  onSetStatsOpen,
  onToggleFollowUpMode,
  onToggleRecording,
  onAttachFiles,
  onOpenSkills,
  onCompactThread,
  onUpdateThread,
  onSend,
  onStop,
}: ComposerBarProps) {
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const isStatsOpen = statsOpen ?? openMenu === 'stats';
  const hasImageGenChip = (thread.draftChips ?? []).some(
    (c) => c.kind === 'skill' && (c.skillName ?? c.label).replace(/^\/+/, '') === 'image-gen',
  );
  const imageSizeMeta =
    IMAGE_SIZE_OPTIONS.find((s) => s.value === imageGenSize) ?? IMAGE_SIZE_OPTIONS[0];

  const toggleImageGenSkill = () => {
    const existing = thread.draftChips ?? [];
    if (hasImageGenChip) {
      onUpdateThread({
        draftChips: existing.filter(
          (c) =>
            !(c.kind === 'skill' && (c.skillName ?? c.label).replace(/^\/+/, '') === 'image-gen'),
        ),
      });
    } else {
      onUpdateThread({
        ...(thread.interactionMode === 'plan' ? { interactionMode: 'build' } : {}),
        draftChips: [
          ...existing,
          {
            id: 'skill:image-gen',
            kind: 'skill',
            label: '/image-gen',
            skillName: 'image-gen',
          },
        ],
      });
    }
    setOpenMenu(null);
  };

  useEffect(() => {
    if (!openMenu && !statsOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
        onSetStatsOpen?.(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        onSetStatsOpen?.(false);
      }
    };
    window.addEventListener('mousedown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu, statsOpen, onSetStatsOpen]);

  const toggleMenu = (menu: OpenMenu) => {
    if (menu === 'stats' && onSetStatsOpen) {
      onSetStatsOpen(!isStatsOpen);
      setOpenMenu(null);
      return;
    }
    onSetStatsOpen?.(false);
    setOpenMenu((prev) => (prev === menu ? null : menu));
  };

  const ctxRatio = Math.min(1, activeContextTokens / Math.max(1, contextBudget));
  const effortMeta = EFFORT_TIERS.find((e) => e.value === thread.effort) ?? EFFORT_TIERS[1];
  const approvalMeta =
    APPROVAL_OPTIONS.find((a) => a.value === thread.approvalPolicy) ?? APPROVAL_OPTIONS[1];
  const selectedModelInfo = models.find((m) => m.name === thread.mainModel);
  const thinkingState = resolveEffectiveThinking({
    threadThinkingEnabled: thread.thinkingEnabled,
    effort: thread.effort,
    modelName: thread.mainModel,
    provider: selectedModelInfo?.provider ?? inferenceProvider,
    modelInfo: selectedModelInfo,
  });
  const dualLocalActive =
    showAdvancedDualModel &&
    inferenceProvider === 'local' &&
    Boolean(thread.fastModel) &&
    thread.fastModel !== thread.mainModel;

  return (
    <div ref={barRef} className="ag-composer-bar">
      <div className="ag-composer-left">
        {/* + Attach & Actions */}
        <div style={{ position: 'relative' }}>
          <Tooltip label="Attach, create image, or skills" placement="top">
            <button
              type="button"
              className="ag-icon-btn pressable"
              data-open={openMenu === 'attach'}
              onClick={() => toggleMenu('attach')}
              aria-expanded={openMenu === 'attach'}
              aria-label="Attach files, images, or skills"
            >
              <Plus size={15} aria-hidden="true" />
            </button>
          </Tooltip>

          {openMenu === 'attach' && (
            <AttachActionsPopover
              hasImageGenChip={hasImageGenChip}
              onAttachFiles={onAttachFiles}
              onToggleImageGen={toggleImageGenSkill}
              onOpenSkills={onOpenSkills}
              onCompactThread={onCompactThread}
              onClose={() => setOpenMenu(null)}
            />
          )}
        </div>

        {/* Build / Plan Quiet Toggle */}
        <button
          type="button"
          className="ag-ghost-btn pressable"
          data-active={thread.interactionMode === 'plan'}
          onClick={() =>
            onUpdateThread({
              interactionMode: thread.interactionMode === 'plan' ? 'build' : 'plan',
            })
          }
          title="Toggle Build / Plan mode (Shift+Tab)"
          style={
            thread.interactionMode === 'plan'
              ? { color: 'var(--accent-blue)' }
              : undefined
          }
        >
          <ListChecks size={13} aria-hidden="true" />
          <span className="codex-pill-label">
            {thread.interactionMode === 'plan' ? 'Plan' : 'Build'}
          </span>
        </button>

        {/* Unified Model Selector (Main + Fast Scout inside one popover) */}
        <div style={{ position: 'relative' }}>
          <button
            type="button"
            className="ag-ghost-btn pressable"
            data-open={openMenu === 'main'}
            onClick={() => toggleMenu('main')}
            aria-expanded={openMenu === 'main'}
            title={`Model: ${thread.mainModel || 'Not selected'} (${PROVIDER_LABELS[inferenceProvider]} · ${toolSystem === 'codemode' ? 'Codemode' : 'SmolCode JSON'})`}
          >
            {inferenceProvider === 'local' ? (
              <Cpu size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
            ) : (
              <Cloud size={13} style={{ color: 'var(--accent-brand)', flexShrink: 0 }} aria-hidden="true" />
            )}
            <span className="codex-pill-label">{shortModelName(thread.mainModel)}</span>
            {dualLocalActive && (
              <Zap
                size={11}
                style={{ color: 'var(--accent-amber)', flexShrink: 0 }}
                aria-label={`Fast Scout: ${thread.fastModel}`}
              />
            )}
            {toolSystem === 'codemode' && (
              <Code2
                size={11}
                style={{ color: 'var(--accent-green)', flexShrink: 0 }}
                aria-label="Codemode active"
              />
            )}
            <ChevronDown size={11} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
          </button>

          {openMenu === 'main' && (
            <ModelSelectorPopover
              thread={thread}
              models={models}
              inferenceProvider={inferenceProvider}
              providerAccountTier={providerAccountTier}
              toolSystem={toolSystem}
              modelCatalogError={modelCatalogError}
              showAdvancedDualModel={showAdvancedDualModel}
              pinFastToCpu={pinFastToCpu}
              onOpenModelSettings={onOpenModelSettings}
              onUpdateThread={onUpdateThread}
              onClose={() => setOpenMenu(null)}
            />
          )}
        </div>

        {/* Unified Run Controls (Effort + Thinking + Permissions) */}
        <div style={{ position: 'relative' }}>
          <button
            type="button"
            className="ag-ghost-btn pressable"
            data-open={openMenu === 'controls'}
            data-active={thread.effort === 'xhigh' || thinkingState.enabled}
            onClick={() => toggleMenu('controls')}
            aria-expanded={openMenu === 'controls'}
            title={`Reasoning Effort: ${effortMeta.label} · Thinking ${thinkingState.enabled ? 'On' : 'Off'} · Permissions: ${approvalMeta.label}`}
          >
            <EffortSignalIcon level={thread.effort} size={12.5} />
            <span
              className="codex-pill-label"
              style={
                thread.effort === 'xhigh'
                  ? { color: 'var(--effort-xhigh)', fontWeight: 600 }
                  : undefined
              }
            >
              {effortMeta.label}
            </span>
            {thinkingState.enabled && (
              <Brain
                size={11.5}
                style={{ color: 'var(--accent-brand)', flexShrink: 0 }}
                aria-label="Thinking enabled"
              />
            )}
            {thread.approvalPolicy !== 'auto' && (
              <Shield
                size={11.5}
                style={{
                  color:
                    thread.approvalPolicy === 'full-access'
                      ? 'var(--accent-amber)'
                      : 'var(--accent-blue)',
                  flexShrink: 0,
                }}
                aria-label={`Permissions: ${approvalMeta.label}`}
              />
            )}
            <ChevronDown size={11} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
          </button>

          {openMenu === 'controls' && (
            <RunControlsPopover
              effort={thread.effort}
              approvalPolicy={thread.approvalPolicy}
              thinkingEnabled={thinkingState.enabled}
              thinkingSupported={thinkingState.supported}
              onChangeEffort={(nextEffort) => onUpdateThread({ effort: nextEffort })}
              onToggleThinking={() =>
                onUpdateThread({ thinkingEnabled: !thinkingState.enabled })
              }
              onChangeApproval={(nextPolicy) => onUpdateThread({ approvalPolicy: nextPolicy })}
            />
          )}
        </div>

        {/* Conditional Image Aspect Ratio (only when Create image is active) */}
        {hasImageGenChip && (
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="ag-ghost-btn pressable"
              data-active="true"
              data-open={openMenu === 'imageSize'}
              onClick={() => toggleMenu('imageSize')}
              aria-expanded={openMenu === 'imageSize'}
              title={`Image size: ${imageSizeMeta.label}`}
            >
              <Wand2 size={12} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
              <span className="codex-pill-label">{imageSizeMeta.shortLabel}</span>
              <ChevronDown size={11} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            </button>

            {openMenu === 'imageSize' && (
              <ImageSizePopover
                imageGenSize={imageGenSize}
                onChangeImageGenSize={onChangeImageGenSize}
                onClose={() => setOpenMenu(null)}
              />
            )}
          </div>
        )}
      </div>

      {/* Right Cluster: Context Ring + Mic + Queue/Steer + Stop/Send */}
      <div className="ag-composer-right">
        <Tooltip label={`Context: ${activeContextTokens} / ${contextBudget} tokens`} placement="top">
          <button
            type="button"
            className="ag-icon-btn pressable"
            data-open={isStatsOpen}
            onClick={() => toggleMenu('stats')}
            aria-label="Inspect context window usage"
          >
            <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
              <circle cx="9" cy="9" r="6.8" fill="none" stroke="var(--border-default)" strokeWidth="2" />
              <circle
                cx="9"
                cy="9"
                r="6.8"
                fill="none"
                stroke={ctxRatio > 0.85 ? 'var(--accent-amber)' : 'var(--text-secondary)'}
                strokeWidth="2"
                strokeDasharray={`${Math.round(ctxRatio * 42.7)} 43`}
                transform="rotate(-90 9 9)"
              />
            </svg>
          </button>
        </Tooltip>

        {isStatsOpen && (
          <EfficiencyPopover
            telemetry={latestTelemetry}
            vram={vram}
            onCompactThread={onCompactThread}
            onClose={() => {
              setOpenMenu(null);
              onSetStatsOpen?.(false);
            }}
          />
        )}

        <Tooltip
          label={
            transcribing
              ? 'Transcribing...'
              : recording
                ? 'Stop recording'
                : 'Dictate prompt'
          }
          placement="top"
        >
          <button
            type="button"
            className="ag-icon-btn pressable codex-mic-btn"
            data-recording={recording}
            onClick={onToggleRecording}
            disabled={transcribing}
            aria-label={recording ? 'Stop dictation' : 'Voice dictation'}
            style={
              recording
                ? {
                    borderColor: 'var(--accent-red)',
                    background: 'var(--accent-red-soft)',
                    color: 'var(--accent-red)',
                  }
                : undefined
            }
          >
            {recording ? <MicOff size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
          </button>
        </Tooltip>

        {isBusy && (
          <button
            type="button"
            className="ag-ghost-btn pressable"
            data-active="true"
            onClick={onToggleFollowUpMode}
            title="Choose whether Enter queues next turn or steers active run"
            style={{ height: 26, padding: '0 8px', fontSize: 'calc(11px * var(--text-scale, 1))' }}
          >
            {followUpMode === 'queue' ? 'Queue' : 'Steer'}
          </button>
        )}

        {isBusy && !canSend ? (
          <button
            type="button"
            className="pressable blur-swap codex-primary-btn"
            onClick={onStop}
            aria-label="Stop current turn"
            title="Stop"
            style={{
              width: 30,
              height: 30,
              borderRadius: '50%',
              border: 'none',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Square size={12} fill="currentColor" aria-hidden="true" />
          </button>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            {isBusy && (
              <button
                type="button"
                className="pressable hover-surface"
                onClick={onStop}
                aria-label="Stop agent"
                title="Stop"
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Square size={11} fill="currentColor" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="pressable blur-swap codex-primary-btn"
              disabled={!canSend}
              onClick={onSend}
              aria-label={
                isBusy
                  ? followUpMode === 'queue'
                    ? 'Queue follow-up prompt'
                    : 'Steer running thread'
                  : 'Send message'
              }
              title={
                isBusy
                  ? followUpMode === 'queue'
                    ? 'Add to queue (Enter)'
                    : 'Steer next step (Enter)'
                  : 'Send (Enter)'
              }
              style={{
                width: 30,
                height: 30,
                borderRadius: '50%',
                border: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ArrowUp size={15} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
