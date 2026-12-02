import {
  Brain,
  Check,
  FilePlus2,
  ImagePlus,
  Minimize2,
  Settings,
  Shield,
  Sparkles,
  Wand2,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import type {
  ApprovalPolicy,
  EffortLevel,
  ImageGenSize,
  InferenceProvider,
  OllamaModelInfo,
  ThreadRecord,
  ToolSystemMode,
} from '../../shared/types';
import { FrostedSurface } from '../Common/FrostedSurface';
import { EffortSlider } from './EffortSlider';

export const IMAGE_SIZE_OPTIONS: Array<{
  value: ImageGenSize;
  shortLabel: string;
  label: string;
}> = [
  { value: '1024x1024', shortLabel: '1:1', label: 'Square (1024×1024)' },
  { value: '1024x576', shortLabel: '16:9', label: 'Landscape (1024×576)' },
  { value: '576x1024', shortLabel: '9:16', label: 'Portrait (576×1024)' },
  { value: '768x768', shortLabel: '768px', label: 'Balanced (768×768)' },
  { value: '512x512', shortLabel: '512px', label: 'Fast draft (512×512)' },
];

export const APPROVAL_OPTIONS: Array<{
  value: ApprovalPolicy;
  label: string;
  hint: string;
}> = [
  { value: 'read-only', label: 'Read-only', hint: 'No edits or shell mutations' },
  { value: 'auto', label: 'Auto', hint: 'Edits & safe checks auto, ask shell' },
  { value: 'full-access', label: 'Full Access', hint: 'Run commands without prompts' },
];

export const PROVIDER_LABELS: Record<InferenceProvider, string> = {
  local: 'Local Ollama',
  llamacpp: 'llama.cpp',
  lmstudio: 'LM Studio',
  vllm: 'vLLM',
  'custom-local': 'Local OpenAI API',
  anthropic: 'Anthropic',
  deepseek: 'DeepSeek',
  gemini: 'Gemini',
  mistral: 'Mistral AI',
  nvidia: 'NVIDIA NIM',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
};

export function shortModelName(name: string): string {
  if (!name) return 'Select model';
  const noRepo = name.includes('/') ? (name.split('/').pop() ?? name) : name;
  return noRepo.replace(/:latest$/, '');
}

export function AttachActionsPopover({
  hasImageGenChip,
  onAttachFiles,
  onToggleImageGen,
  onOpenSkills,
  onCompactThread,
  onClose,
}: {
  hasImageGenChip: boolean;
  onAttachFiles: () => void;
  onToggleImageGen: () => void;
  onOpenSkills: () => void;
  onCompactThread: () => void;
  onClose: () => void;
}) {
  return (
    <FrostedSurface
      variant="popover"
      cornerRadius={14}
      className="codex-popover"
      role="menu"
      aria-label="Add context and actions"
      style={{
        position: 'absolute',
        bottom: 36,
        left: 0,
        width: 224,
        padding: 5,
        zIndex: 'var(--z-popover)',
        '--transform-origin': 'bottom left',
      } as React.CSSProperties}
    >
      <button
        type="button"
        role="menuitem"
        className="pressable hover-surface"
        onClick={() => {
          onClose();
          onAttachFiles();
        }}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '7px 9px',
          border: 'none',
          borderRadius: 8,
          background: 'transparent',
          fontSize: 'calc(12.5px * var(--text-scale, 1))',
          textAlign: 'left',
        }}
      >
        <FilePlus2 size={13.5} aria-hidden="true" />
        <span>Attach files or images</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="pressable hover-surface"
        onClick={onToggleImageGen}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '7px 9px',
          border: 'none',
          borderRadius: 8,
          background: hasImageGenChip ? 'var(--accent-brand-soft)' : 'transparent',
          color: hasImageGenChip ? 'var(--accent-brand)' : 'inherit',
          fontSize: 'calc(12.5px * var(--text-scale, 1))',
          textAlign: 'left',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <Wand2 size={13.5} aria-hidden="true" />
          <span>Create image</span>
        </span>
        {hasImageGenChip && <Check size={12} aria-hidden="true" />}
      </button>
      <button
        type="button"
        role="menuitem"
        className="pressable hover-surface"
        onClick={() => {
          onClose();
          onOpenSkills();
        }}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '7px 9px',
          border: 'none',
          borderRadius: 8,
          background: 'transparent',
          fontSize: 'calc(12.5px * var(--text-scale, 1))',
          textAlign: 'left',
        }}
      >
        <Sparkles size={13.5} aria-hidden="true" />
        <span>Browse skills</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="pressable hover-surface"
        onClick={() => {
          onClose();
          onCompactThread();
        }}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '7px 9px',
          border: 'none',
          borderRadius: 8,
          background: 'transparent',
          fontSize: 'calc(12.5px * var(--text-scale, 1))',
          textAlign: 'left',
        }}
      >
        <Minimize2 size={13.5} aria-hidden="true" />
        <span>Compact context</span>
      </button>
      <div
        style={{
          marginTop: 2,
          padding: '5px 9px 3px',
          borderTop: '1px solid var(--border-subtle)',
          fontSize: 'calc(11px * var(--text-scale, 1))',
          color: 'var(--text-muted)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <ImagePlus size={11} aria-hidden="true" />
        <span>Paste screenshots directly</span>
      </div>
    </FrostedSurface>
  );
}

export function ModelSelectorPopover({
  thread,
  models,
  inferenceProvider,
  providerAccountTier,
  toolSystem,
  modelCatalogError,
  showAdvancedDualModel,
  pinFastToCpu,
  onOpenModelSettings,
  onUpdateThread,
  onClose,
}: {
  thread: ThreadRecord;
  models: OllamaModelInfo[];
  inferenceProvider: InferenceProvider;
  providerAccountTier?: 'free' | 'paid' | null;
  toolSystem: ToolSystemMode;
  modelCatalogError?: string | null;
  showAdvancedDualModel: boolean;
  pinFastToCpu: boolean;
  onOpenModelSettings?: () => void;
  onUpdateThread: (patch: Partial<ThreadRecord>) => void;
  onClose: () => void;
}) {
  const dualEnabled = showAdvancedDualModel && inferenceProvider === 'local';
  const [roleTab, setRoleTab] = useState<'main' | 'fast'>('main');
  const [searchQuery, setSearchQuery] = useState('');
  const [freeFilterOverride, setFreeFilterOverride] = useState<boolean | null>(null);
  const activeRole = dualEnabled ? roleTab : 'main';
  const selectedName = activeRole === 'fast' ? thread.fastModel : thread.mainModel;

  const hasFreeModels = models.some((m) => m.isFree);
  const freeOnly = hasFreeModels && (freeFilterOverride ?? providerAccountTier === 'free');
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredModels = models.filter((m) => {
    if (freeOnly && !m.isFree) return false;
    if (normalizedQuery) {
      return (
        m.name.toLowerCase().includes(normalizedQuery) ||
        (m.displayName?.toLowerCase().includes(normalizedQuery) ?? false)
      );
    }
    return true;
  });

  return (
    <FrostedSurface
      variant="popover"
      cornerRadius={14}
      className="codex-popover"
      role="menu"
      aria-label="Select Model"
      style={{
        position: 'absolute',
        bottom: 36,
        left: 0,
        width: 316,
        zIndex: 'var(--z-popover)',
        '--transform-origin': 'bottom left',
      } as React.CSSProperties}
    >
      <div style={{ maxHeight: 300, overflowY: 'auto', padding: 7 }}>
        <div
          style={{
            padding: '4px 7px 6px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 'calc(11px * var(--text-scale, 1))', fontWeight: 600, color: 'var(--text-muted)' }}>
            {PROVIDER_LABELS[inferenceProvider]} Models
          </span>
          <span
            className="codex-pill"
            style={{
              height: 20,
              padding: '0 7px',
              fontSize: 'calc(10.5px * var(--text-scale, 1))',
              borderColor:
                toolSystem === 'codemode'
                  ? 'color-mix(in srgb, var(--accent-green) 40%, var(--border-subtle))'
                  : 'var(--border-subtle)',
              color: toolSystem === 'codemode' ? 'var(--accent-green)' : 'var(--text-muted)',
            }}
          >
            {toolSystem === 'codemode' ? 'Codemode' : 'SmolCode JSON'}
          </span>
        </div>

        {dualEnabled && (
          <div className="ag-segmented" style={{ margin: '0 4px 6px' }} role="tablist" aria-label="Model role">
            <button
              type="button"
              role="tab"
              aria-selected={activeRole === 'main'}
              className="ag-segmented-item pressable"
              data-active={activeRole === 'main'}
              onClick={() => setRoleTab('main')}
            >
              <span>Main</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeRole === 'fast'}
              className="ag-segmented-item pressable"
              data-active={activeRole === 'fast'}
              onClick={() => setRoleTab('fast')}
              title={`Fast Scout Model: ${thread.fastModel}${pinFastToCpu ? ' [CPU]' : ''}`}
            >
              <Zap size={11} style={{ color: 'var(--accent-amber)' }} aria-hidden="true" />
              <span>Fast Scout</span>
              {pinFastToCpu && (
                <span className="mono" style={{ fontSize: 'calc(9.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
                  CPU
                </span>
              )}
            </button>
          </div>
        )}

        {models.length > 0 && (models.length > 8 || hasFreeModels) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 4px 6px' }}>
            {models.length > 8 && (
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter models (e.g. nemotron, free)"
                aria-label="Filter models"
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: 26,
                  padding: '0 8px',
                  borderRadius: 7,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-canvas)',
                  fontSize: 'calc(11.5px * var(--text-scale, 1))',
                  color: 'var(--text-primary)',
                }}
              />
            )}
            {hasFreeModels && (
              <button
                type="button"
                className="pressable codex-pill"
                aria-pressed={freeOnly}
                onClick={() => setFreeFilterOverride(!freeOnly)}
                title={
                  providerAccountTier === 'free'
                    ? 'Free OpenRouter API detected — showing free models you can run'
                    : 'Toggle free models only'
                }
                style={{
                  height: 26,
                  padding: '0 8px',
                  fontSize: 'calc(10.5px * var(--text-scale, 1))',
                  flexShrink: 0,
                  borderColor: freeOnly ? 'var(--accent-green)' : 'var(--border-subtle)',
                  background: freeOnly
                    ? 'color-mix(in srgb, var(--accent-green) 14%, transparent)'
                    : 'transparent',
                  color: freeOnly ? 'var(--accent-green)' : 'var(--text-muted)',
                }}
              >
                {providerAccountTier === 'free' && freeOnly ? 'Free API' : 'Free only'}
              </button>
            )}
          </div>
        )}

        {models.length === 0 ? (
          <div style={{ padding: '8px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 'calc(12px * var(--text-scale, 1))', color: 'var(--text-muted)', lineHeight: 1.4 }}>
              {inferenceProvider === 'local'
                ? modelCatalogError || 'No local models detected. Check Settings → Models.'
                : modelCatalogError ||
                  `Add a ${PROVIDER_LABELS[inferenceProvider]} API key in Settings → Models to load available models.`}
            </div>
            {onOpenModelSettings && (
              <button
                type="button"
                className="pressable hover-surface"
                onClick={() => {
                  onClose();
                  onOpenModelSettings();
                }}
                style={{
                  height: 28,
                  padding: '0 10px',
                  borderRadius: 7,
                  border: '1px solid var(--border-default)',
                  background: 'var(--bg-elevated)',
                  fontSize: 'calc(12px * var(--text-scale, 1))',
                  fontWeight: 500,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  alignSelf: 'flex-start',
                }}
              >
                <Settings size={12} aria-hidden="true" />
                <span>Open Model Settings</span>
              </button>
            )}
          </div>
        ) : filteredModels.length === 0 ? (
          <div style={{ padding: '10px 8px', fontSize: 'calc(11.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
            No matching models.
          </div>
        ) : (
          filteredModels.map((m) => (
            <button
              key={`${activeRole}-${m.name}`}
              type="button"
              role="menuitemradio"
              aria-checked={m.name === selectedName}
              className="pressable hover-surface"
              onClick={() => {
                if (activeRole === 'fast') {
                  onUpdateThread({ fastModel: m.name });
                } else {
                  onUpdateThread({
                    mainModel: m.name,
                    ...(dualEnabled ? {} : { fastModel: m.name }),
                  });
                }
                onClose();
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 8px',
                border: 'none',
                borderRadius: 8,
                background: m.name === selectedName ? 'var(--bg-surface-active)' : 'transparent',
                textAlign: 'left',
                fontSize: 'calc(12px * var(--text-scale, 1))',
              }}
            >
              <Check
                size={12}
                style={{ opacity: m.name === selectedName ? 1 : 0, flexShrink: 0 }}
                aria-hidden="true"
              />
              <span
                title={m.name}
                style={{
                  flex: 1,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {shortModelName(m.name)}
              </span>
              <span
                className="mono"
                style={{
                  fontSize: 'calc(10.5px * var(--text-scale, 1))',
                  color: m.isFree ? 'var(--accent-green)' : 'var(--text-muted)',
                  flexShrink: 0,
                }}
              >
                {m.parameterSize}
              </span>
            </button>
          ))
        )}
      </div>
    </FrostedSurface>
  );
}

export function RunControlsPopover({
  effort,
  approvalPolicy,
  thinkingEnabled,
  thinkingSupported,
  onChangeEffort,
  onToggleThinking,
  onChangeApproval,
}: {
  effort: EffortLevel;
  approvalPolicy: ApprovalPolicy;
  thinkingEnabled: boolean;
  thinkingSupported: boolean;
  onChangeEffort: (effort: EffortLevel) => void;
  onToggleThinking: () => void;
  onChangeApproval: (policy: ApprovalPolicy) => void;
}) {
  const activeApproval =
    APPROVAL_OPTIONS.find((a) => a.value === approvalPolicy) ?? APPROVAL_OPTIONS[1];

  return (
    <FrostedSurface
      variant="popover"
      cornerRadius={18}
      className="codex-popover"
      role="dialog"
      aria-label="Run controls"
      style={{
        position: 'absolute',
        bottom: 36,
        left: 0,
        width: 304,
        padding: '12px 14px 14px',
        zIndex: 'var(--z-popover)',
        '--transform-origin': 'bottom left',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      } as React.CSSProperties}
    >
      <EffortSlider variant="popover" value={effort} onChange={onChangeEffort} />

      <div style={{ height: 1, background: 'var(--border-subtle)' }} />

      {/* Extended Thinking Switch */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <Brain
            size={14}
            style={{
              color: thinkingEnabled ? 'var(--accent-brand)' : 'var(--text-muted)',
              flexShrink: 0,
            }}
            aria-hidden="true"
          />
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <span style={{ fontSize: 'calc(12.5px * var(--text-scale, 1))', fontWeight: 500, color: 'var(--text-primary)' }}>
              Thinking
            </span>
            <span style={{ fontSize: 'calc(10.5px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>
              {!thinkingSupported
                ? 'Unsupported by selected model'
                : thinkingEnabled
                  ? 'Reasoning tokens enabled'
                  : 'Off for faster direct replies'}
            </span>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={thinkingEnabled}
          aria-label="Toggle Thinking mode"
          disabled={!thinkingSupported}
          className="ag-switch pressable"
          onClick={onToggleThinking}
        >
          <span className="ag-switch-thumb" />
        </button>
      </div>

      <div style={{ height: 1, background: 'var(--border-subtle)' }} />

      {/* Permissions Policy Segmented Control */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'calc(12px * var(--text-scale, 1))', fontWeight: 500, color: 'var(--text-secondary)' }}>
            <Shield size={12.5} aria-hidden="true" />
            <span>Permissions</span>
          </span>
          <span style={{ fontSize: 'calc(11px * var(--text-scale, 1))', color: 'var(--text-muted)' }}>{activeApproval.label}</span>
        </div>
        <div className="ag-segmented" role="radiogroup" aria-label="Permissions Policy">
          {APPROVAL_OPTIONS.map((opt) => {
            const active = approvalPolicy === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                className="ag-segmented-item pressable"
                data-active={active}
                onClick={() => onChangeApproval(opt.value)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <span style={{ fontSize: 'calc(10.5px * var(--text-scale, 1))', color: 'var(--text-muted)', paddingLeft: 2 }}>
          {activeApproval.hint}
        </span>
      </div>
    </FrostedSurface>
  );
}

export function ImageSizePopover({
  imageGenSize,
  onChangeImageGenSize,
  onClose,
}: {
  imageGenSize: ImageGenSize;
  onChangeImageGenSize?: (size: ImageGenSize) => void;
  onClose: () => void;
}) {
  return (
    <FrostedSurface
      variant="popover"
      cornerRadius={14}
      className="codex-popover"
      role="menu"
      aria-label="Select Image Size"
      style={{
        position: 'absolute',
        bottom: 36,
        left: 0,
        width: 215,
        padding: 5,
        zIndex: 'var(--z-popover)',
        '--transform-origin': 'bottom left',
      } as React.CSSProperties}
    >
      <div style={{ padding: '4px 8px', fontSize: 'calc(11px * var(--text-scale, 1))', fontWeight: 600, color: 'var(--text-muted)' }}>
        Image Aspect Ratio
      </div>
      {IMAGE_SIZE_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="menuitemradio"
          aria-checked={opt.value === imageGenSize}
          className="pressable hover-surface"
          onClick={() => {
            onChangeImageGenSize?.(opt.value);
            onClose();
          }}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 8px',
            border: 'none',
            borderRadius: 7,
            background: 'transparent',
            textAlign: 'left',
            fontSize: 'calc(12px * var(--text-scale, 1))',
          }}
        >
          <Check
            size={12}
            style={{ opacity: opt.value === imageGenSize ? 1 : 0, flexShrink: 0 }}
            aria-hidden="true"
          />
          <span>{opt.label}</span>
        </button>
      ))}
    </FrostedSurface>
  );
}
