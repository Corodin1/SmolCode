import {
  ChevronRight,
  Clock,
  Code2,
  FileCode2,
  Image as ImageIcon,
  MessageSquare,
  Sparkles,
  Terminal,
  Wand2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVoiceDictation } from '../../hooks/useVoiceDictation';
import type {
  ComposerChip,
  ImageGenSize,
  InferenceProvider,
  OllamaModelInfo,
  SearchSuggestion,
  SkillEntry,
  TelemetrySnapshot,
  ThreadRecord,
  ToolSystemMode,
  TurnRecord,
  VramStatus,
} from '../../shared/types';
import { deriveActiveStatusLabel } from '../../utils/active-status';
import { formatElapsedDuration } from '../../utils/format-duration';
import { FrostedSurface } from '../Common/FrostedSurface';
import { ComposerBar } from './ComposerBar';
import { BUILTIN_SLASH_COMMANDS, SlashMenu, type SlashItem } from './SlashMenu';

interface ComposerProps {
  dockRef?: React.RefObject<HTMLDivElement | null>;
  centered?: boolean;
  dockSettling?: boolean;
  thread: ThreadRecord;
  activeTurn?: TurnRecord | null;
  models: OllamaModelInfo[];
  skills: SkillEntry[];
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
  imageGenSize?: ImageGenSize;
  onChangeImageGenSize?: (size: ImageGenSize) => void;
  onOpenModelSettings?: () => void;
  onUpdateThread: (patch: Partial<ThreadRecord>) => void;
  onSendPrompt: (content: string, chips: ComposerChip[]) => void;
  onSteerThread: (content: string, chips: ComposerChip[]) => void;
  onEnqueuePrompt: (content: string, chips: ComposerChip[]) => void;
  onRemoveQueuedPrompt: (queueId: string) => void;
  onStopThread: () => void;
  onSlashAction: (cmdName: string) => void;
  onAttachFiles: () => void;
  onOpenSkills: () => void;
}

interface TriggerRange {
  query: string;
  start: number;
  end: number;
  atPromptStart: boolean;
}

function resolveComposerCursor(el: HTMLTextAreaElement | null, value: string): number {
  if (!el || typeof el.selectionStart !== 'number') return value.length;
  if (document.activeElement === el || el.selectionStart > 0) {
    return Math.min(el.selectionStart, value.length);
  }
  return value.length;
}

function detectTriggerAtCursor(
  value: string,
  cursorPos: number,
  tokenPattern: RegExp,
): TriggerRange | null {
  const pos = Math.max(0, Math.min(cursorPos, value.length));
  const before = value.slice(0, pos);
  const after = value.slice(pos);
  if (after.length > 0 && /[A-Za-z0-9_-]/.test(after[0])) return null;
  const match = before.match(tokenPattern);
  if (!match) return null;
  const fullToken = match[1];
  const query = match[2] ?? '';
  const start = pos - fullToken.length;
  const atPromptStart = before.slice(0, start).trim() === '' && after.trim() === '';
  return { query, start, end: pos, atPromptStart };
}

function spliceOutTriggerToken(
  value: string,
  start: number,
  end: number,
): { nextText: string; nextCursor: number } {
  const left = value.slice(0, start);
  let right = value.slice(end);
  if ((left === '' || left.endsWith(' ')) && right.startsWith(' ')) {
    right = right.slice(1);
  }
  return { nextText: left + right, nextCursor: left.length };
}

export function Composer({
  dockRef,
  centered = false,
  dockSettling = false,
  thread,
  activeTurn,
  models,
  skills,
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
  imageGenSize,
  onChangeImageGenSize,
  onOpenModelSettings,
  onUpdateThread,
  onSendPrompt,
  onSteerThread,
  onEnqueuePrompt,
  onRemoveQueuedPrompt,
  onStopThread,
  onSlashAction,
  onAttachFiles,
  onOpenSkills,
}: ComposerProps) {
  const [text, setText] = useState(thread.draftText ?? '');
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [atMatch, setAtMatch] = useState<TriggerRange | null>(null);
  const [slashMatch, setSlashMatch] = useState<TriggerRange | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [followUpMode, setFollowUpMode] = useState<'queue' | 'steer'>('queue');
  const [statsOpen, setStatsOpen] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chips = thread.draftChips ?? [];
  const queued = thread.queuedPrompts ?? [];

  const clearDraftSyncTimer = () => {
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
  };

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(200, Math.max(40, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [text]);

  useEffect(() => {
    clearDraftSyncTimer();
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      if (text !== thread.draftText) {
        onUpdateThread({ draftText: text });
      }
    }, 280);
    return clearDraftSyncTimer;
  }, [text, thread.draftText, onUpdateThread]);

  const voice = useVoiceDictation((transcript) => {
    setText((prev) => (prev ? `${prev.trimEnd()} ${transcript}` : transcript));
    textareaRef.current?.focus();
  });

  const isBusy =
    thread.status === 'scouting' ||
    thread.status === 'thinking' ||
    thread.status === 'verifying' ||
    thread.status === 'queued' ||
    thread.status === 'awaiting_input';

  useEffect(() => {
    if (!isBusy) return;
    const start = activeTurn?.createdAt || Date.now();
    const tick = () => setElapsedMs(Math.max(0, Date.now() - start));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [isBusy, activeTurn?.createdAt]);

  const slashItems: SlashItem[] = useMemo(() => {
    if (!slashMatch) return [];
    const q = slashMatch.query.toLowerCase();
    const cmds: SlashItem[] = slashMatch.atPromptStart
      ? BUILTIN_SLASH_COMMANDS.filter(
          (c) => c.name.includes(q) || c.description.toLowerCase().includes(q),
        ).map((cmd) => ({ kind: 'command', cmd }))
      : [];
    const matchingSkills = skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (q.length >= 2 && s.description.toLowerCase().includes(q)),
    );
    matchingSkills.sort((a, b) => {
      const aName = a.name.toLowerCase();
      const bName = b.name.toLowerCase();
      const aRank = aName.startsWith(q) ? 0 : aName.includes(q) ? 1 : 2;
      const bRank = bName.startsWith(q) ? 0 : bName.includes(q) ? 1 : 2;
      if (aRank !== bRank) return aRank - bRank;
      return aName.localeCompare(bName);
    });
    const skillItems: SlashItem[] = matchingSkills
      .slice(0, 24)
      .map((skill) => ({ kind: 'skill', skill }));
    return [...cmds, ...skillItems];
  }, [slashMatch, skills]);

  const handleTextChange = async (next: string, el: HTMLTextAreaElement | null) => {
    setText(next);
    const cursorPos = resolveComposerCursor(el, next);

    const detectedAt = detectTriggerAtCursor(next, cursorPos, /(?:^|\s)(@([A-Za-z0-9_./\\-]*))$/);
    if (detectedAt && window.smolcode) {
      setSlashMatch(null);
      setAtMatch(detectedAt);
      const res = await window.smolcode.searchSymbolsAndFiles(
        thread.projectId,
        detectedAt.query,
      );
      setSuggestions(res);
      setSelectedIdx(0);
      return;
    }

    const detectedSlash = detectTriggerAtCursor(next, cursorPos, /(?:^|\s)(\/([A-Za-z0-9_-]*))$/);
    if (detectedSlash) {
      setSuggestions([]);
      setAtMatch(null);
      setSlashMatch(detectedSlash);
      setSelectedIdx(0);
      return;
    }

    setSuggestions([]);
    setAtMatch(null);
    setSlashMatch(null);
  };

  const focusAtCursor = (nextCursor: number) => {
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      try {
        el.setSelectionRange(nextCursor, nextCursor);
      } catch {
        // Ignore in environments that reject selection updates on hidden nodes
      }
    });
  };

  const applySuggestion = (s: SearchSuggestion) => {
    const chip: ComposerChip = {
      id: `${s.kind}:${s.filePath}:${s.symbolName ?? ''}`,
      kind: s.kind,
      label: s.symbolName ? `${s.filePath}::${s.symbolName}` : s.filePath,
      filePath: s.filePath,
      symbolName: s.symbolName,
      startLine: s.startLine,
      endLine: s.endLine,
    };
    const nextChips = chips.some((c) => c.id === chip.id) ? chips : [...chips, chip];
    const { nextText, nextCursor } = atMatch
      ? spliceOutTriggerToken(text, atMatch.start, atMatch.end)
      : {
          nextText: text.replace(/(?:^|\s)@[A-Za-z0-9_./\\-]*$/, ' ').trimStart(),
          nextCursor: text.length,
        };
    setText(nextText);
    onUpdateThread({ draftChips: nextChips, draftText: nextText });
    setSuggestions([]);
    setAtMatch(null);
    focusAtCursor(nextCursor);
  };

  const applySlashItem = (item: SlashItem) => {
    const activeMatch = slashMatch;
    setSlashMatch(null);
    if (item.kind === 'skill') {
      const chip: ComposerChip = {
        id: `skill:${item.skill.name}`,
        kind: 'skill',
        label: `/${item.skill.name}`,
        skillName: item.skill.name,
      };
      const nextChips = chips.some((c) => c.id === chip.id) ? chips : [...chips, chip];
      const { nextText, nextCursor } = activeMatch
        ? spliceOutTriggerToken(text, activeMatch.start, activeMatch.end)
        : { nextText: '', nextCursor: 0 };
      setText(nextText);
      onUpdateThread({ draftChips: nextChips, draftText: nextText });
      focusAtCursor(nextCursor);
      return;
    }
    setText('');
    onUpdateThread({ draftText: '' });
    if (item.cmd.name === 'status') {
      setStatsOpen(true);
      return;
    }
    onSlashAction(item.cmd.name);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (!file) continue;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result ?? '');
          const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          onUpdateThread({
            draftChips: [
              ...chips,
              {
                id: `img:${Date.now()}`,
                kind: 'image',
                label: file.name || 'Screenshot',
                mimeType: item.type,
                dataBase64: base64,
              },
            ],
          });
        };
        reader.readAsDataURL(file);
      }
    }
  };

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed && chips.length === 0) return;

    // Direct typed slash command execution
    if (trimmed.startsWith('/') && !trimmed.includes('\n') && !trimmed.includes(' ')) {
      const cmd = trimmed.slice(1).toLowerCase();
      if (BUILTIN_SLASH_COMMANDS.some((c) => c.name === cmd)) {
        clearDraftSyncTimer();
        setText('');
        setAtMatch(null);
        setSlashMatch(null);
        onUpdateThread({ draftText: '' });
        if (cmd === 'status') setStatsOpen(true);
        else onSlashAction(cmd);
        return;
      }
    }

    clearDraftSyncTimer();
    const submittedChips = chips;
    setText('');
    setSuggestions([]);
    setAtMatch(null);
    setSlashMatch(null);
    onUpdateThread({ draftText: '', draftChips: [] });

    if (isBusy) {
      if (followUpMode === 'queue') {
        onEnqueuePrompt(trimmed, submittedChips);
      } else {
        onSteerThread(trimmed, submittedChips);
      }
    } else {
      onSendPrompt(trimmed, submittedChips);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.shiftKey && e.key === 'Tab') {
      e.preventDefault();
      onUpdateThread({
        interactionMode: thread.interactionMode === 'plan' ? 'build' : 'plan',
      });
      return;
    }

    const activeListLen = suggestions.length || slashItems.length;
    if (activeListLen > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => (i + 1) % activeListLen);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) => (i - 1 + activeListLen) % activeListLen);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        if (suggestions.length > 0) {
          applySuggestion(suggestions[selectedIdx] ?? suggestions[0]);
        } else if (slashItems.length > 0) {
          applySlashItem(slashItems[selectedIdx] ?? slashItems[0]);
        }
        return;
      }
      if (e.key === 'Escape') {
        setSuggestions([]);
        setAtMatch(null);
        setSlashMatch(null);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div
      ref={dockRef}
      className={`floating-composer-dock${dockSettling && !centered ? ' ag-dock-settle' : ''}`}
      data-centered={centered ? 'true' : undefined}
    >
      <div className="floating-composer-inner">
        {suggestions.length > 0 && (
          <FrostedSurface
            variant="popover"
            cornerRadius={14}
            className="codex-popover"
            role="listbox"
            aria-label="File and symbol suggestions"
            style={{
              position: 'absolute',
              bottom: '100%',
              left: 0,
              right: 0,
              marginBottom: 8,
              zIndex: 'var(--z-popover)',
              '--transform-origin': 'bottom left',
            } as React.CSSProperties}
          >
            <div style={{ maxHeight: 240, overflowY: 'auto', padding: 6 }}>
              {suggestions.map((s, idx) => (
                <button
                  key={`${s.kind}-${s.label}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={idx === selectedIdx}
                  className="pressable hover-surface"
                  onClick={() => applySuggestion(s)}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 8px',
                    border: 'none',
                    borderRadius: 7,
                    background: idx === selectedIdx ? 'var(--bg-surface-active)' : 'transparent',
                    textAlign: 'left',
                    fontSize: 'calc(12.5px * var(--text-scale, 1))',
                  }}
                >
                  {s.kind === 'symbol' ? (
                    <Code2 size={13} style={{ color: 'var(--accent-blue)' }} aria-hidden="true" />
                  ) : (
                    <FileCode2 size={13} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                  )}
                  <span className="mono">{s.label}</span>
                </button>
              ))}
            </div>
          </FrostedSurface>
        )}

        <SlashMenu items={slashItems} selectedIdx={selectedIdx} onSelect={applySlashItem} />

        {/* Queued Follow-ups Banner */}
        {queued.length > 0 && (
          <div
            style={{
              marginBottom: 8,
              padding: '6px 10px',
              borderRadius: 12,
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-surface)',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            }}
          >
            <div style={{ fontSize: 'calc(11px * var(--text-scale, 1))', fontWeight: 600, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
              <Clock size={11} aria-hidden="true" />
              <span>Queued follow-ups ({queued.length})</span>
            </div>
            {queued.map((q) => (
              <div
                key={q.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 'calc(12px * var(--text-scale, 1))',
                  color: 'var(--text-secondary)',
                }}
              >
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {q.content}
                </span>
                <button
                  type="button"
                  className="pressable hover-surface"
                  onClick={() => onRemoveQueuedPrompt(q.id)}
                  aria-label="Remove queued message"
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-muted)',
                    padding: 2,
                    display: 'inline-flex',
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}

        {voice.error && (
          <div
            role="status"
            style={{
              marginBottom: 6,
              padding: '6px 10px',
              borderRadius: 9,
              border: '1px solid var(--border-default)',
              background: 'var(--bg-elevated)',
              fontSize: 'calc(12px * var(--text-scale, 1))',
              color: 'var(--accent-amber)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <span>{voice.error}</span>
            <button
              type="button"
              onClick={voice.clearError}
              style={{ border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' }}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        )}

        <FrostedSurface
          variant="composer"
          cornerRadius={22}
          className="codex-composer-shell"
        >
          {isBusy && (
            <div className="ag-composer-working" role="status" aria-atomic="true">
              <span className="shimmer-text ag-working-label">
                {deriveActiveStatusLabel(activeTurn, thread.status)}
              </span>
              <span className="ag-composer-working-right">
                <span className="ag-composer-working-hint">
                  {thread.status === 'awaiting_input'
                    ? 'Answer above'
                    : followUpMode === 'queue'
                      ? 'Type to queue'
                      : 'Type to steer'}
                </span>
                <span className="tabular-nums ag-working-timer">
                  {formatElapsedDuration(elapsedMs)}
                </span>
                <ChevronRight
                  size={12}
                  className="ag-working-chevron"
                  aria-hidden="true"
                />
              </span>
            </div>
          )}

          {chips.length > 0 && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 6,
                padding: '11px 16px 0',
              }}
            >
              {chips.map((c) => {
                const isImageGen =
                  c.kind === 'skill' && (c.skillName ?? c.label).replace(/^\/+/, '') === 'image-gen';
                return (
                  <span
                    key={c.id}
                    className="codex-pill"
                    data-highlighted={isImageGen ? 'true' : undefined}
                    style={{ height: 24, padding: '0 6px 0 8px', maxWidth: 260 }}
                  >
                    {c.kind === 'comment' ? (
                      <MessageSquare size={11} style={{ color: 'var(--accent-blue)' }} aria-hidden="true" />
                    ) : isImageGen ? (
                      <Wand2 size={11} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
                    ) : c.kind === 'skill' ? (
                      <Sparkles size={11} style={{ color: 'var(--accent-brand)' }} aria-hidden="true" />
                    ) : c.kind === 'image' ? (
                      <ImageIcon size={11} aria-hidden="true" />
                    ) : c.kind === 'terminal' ? (
                      <Terminal size={11} aria-hidden="true" />
                    ) : (
                      <FileCode2 size={11} aria-hidden="true" />
                    )}
                    <span className="codex-pill-label mono" style={{ fontSize: 'calc(11px * var(--text-scale, 1))' }}>
                      {isImageGen ? 'Create image' : c.label}
                    </span>
                    <button
                      type="button"
                      className="pressable"
                      onClick={() =>
                        onUpdateThread({ draftChips: chips.filter((x) => x.id !== c.id) })
                      }
                      aria-label={`Remove attachment ${c.label}`}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        padding: 2,
                        display: 'inline-flex',
                        color: 'var(--text-muted)',
                      }}
                    >
                      <X size={11} aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => void handleTextChange(e.target.value, e.currentTarget)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              chips.some(
                (c) => c.kind === 'skill' && (c.skillName ?? c.label).replace(/^\/+/, '') === 'image-gen',
              )
                ? 'Describe an image to generate locally...'
                : thread.interactionMode === 'plan'
                  ? 'Describe what to plan... (@ for files, / for skills or commands, Shift+Tab for Build)'
                  : 'Ask SmolCode anything, @ to add files, / for skills or commands'
            }
            aria-label="Prompt composer"
            rows={1}
            style={{
              width: '100%',
              resize: 'none',
              border: 'none',
              background: 'transparent',
              padding: '13px 18px 6px',
              fontSize: 'calc(14px * var(--text-scale, 1))',
              lineHeight: 1.5,
              minHeight: 40,
              maxHeight: 200,
              outline: 'none',
            }}
          />

          <ComposerBar
            thread={thread}
            models={models}
            vram={vram}
            latestTelemetry={latestTelemetry}
            inferenceProvider={inferenceProvider}
            providerAccountTier={providerAccountTier}
            toolSystem={toolSystem}
            modelCatalogError={modelCatalogError}
            showAdvancedDualModel={showAdvancedDualModel}
            pinFastToCpu={pinFastToCpu}
            activeContextTokens={activeContextTokens}
            contextBudget={contextBudget}
            isBusy={isBusy}
            canSend={text.trim().length > 0 || chips.length > 0}
            followUpMode={followUpMode}
            recording={voice.recording}
            transcribing={voice.transcribing}
            statsOpen={statsOpen}
            imageGenSize={imageGenSize}
            onChangeImageGenSize={onChangeImageGenSize}
            onOpenModelSettings={onOpenModelSettings}
            onSetStatsOpen={setStatsOpen}
            onToggleFollowUpMode={() =>
              setFollowUpMode((m) => (m === 'queue' ? 'steer' : 'queue'))
            }
            onToggleRecording={() => void voice.toggleRecording()}
            onAttachFiles={onAttachFiles}
            onOpenSkills={onOpenSkills}
            onCompactThread={() => onSlashAction('compact')}
            onUpdateThread={onUpdateThread}
            onSend={submit}
            onStop={onStopThread}
          />
        </FrostedSurface>
      </div>
    </div>
  );
}
