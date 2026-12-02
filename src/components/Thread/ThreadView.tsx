import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ApprovalDecision,
  ApprovalRequest,
  GeneratedImageRecord,
  HybridRoutingPolicy,
  InferenceProvider,
  ProjectRecord,
  ThreadRecord,
  ToolCallLog,
  ToolSystemMode,
  TurnRecord,
} from '../../shared/types';
import { FrostedSurface } from '../Common/FrostedSurface';
import { ApprovalCard } from './ApprovalCard';
import { NewThreadHero } from './NewThreadHero';
import { TurnItem } from './TurnItem';

interface ThreadViewProps {
  project: ProjectRecord | null;
  thread: ThreadRecord | null;
  turns: TurnRecord[];
  approvals: ApprovalRequest[];
  inferenceProvider?: InferenceProvider;
  toolSystem?: ToolSystemMode;
  hybridRouting?: HybridRoutingPolicy;
  skillsCount?: number;
  mcpCount?: number;
  onQuickPrompt: (prompt: string) => void;
  onOpenProject: () => void;
  onOpenModelSettings?: () => void;
  onToggleInteractionMode?: () => void;
  onResolveApproval: (requestId: string, decision: ApprovalDecision) => void;
  onRestoreSnapshot: (turnId: string) => void;
  onForkTurn: (turnId: string) => void;
  onApprovePlan: (turnId: string) => void;
  onAnswerQuestion: (
    turnId: string,
    promptId: string,
    answers: string[],
    answersByQuestion?: Record<string, string[]>,
  ) => void;
  onEditUserPrompt: (content: string) => void;
  onPreviewFile?: (filePath: string, startLine?: number, endLine?: number) => void;
  onOpenFileInEditor?: (filePath: string) => void;
  onRetryToolError?: (tool: ToolCallLog) => void;
  onSaveGeneratedImage?: (image: GeneratedImageRecord) => Promise<void> | void;
  onCopyGeneratedImage?: (image: GeneratedImageRecord) => Promise<boolean> | boolean | void;
  onReuseImagePrompt?: (prompt: string) => void;
  onOpenSwarm?: (turnId: string) => void;
}

export function ThreadView({
  project,
  thread,
  turns,
  approvals,
  inferenceProvider,
  toolSystem,
  hybridRouting,
  skillsCount,
  mcpCount,
  onQuickPrompt,
  onOpenProject,
  onOpenModelSettings,
  onToggleInteractionMode,
  onResolveApproval,
  onRestoreSnapshot,
  onForkTurn,
  onApprovePlan,
  onAnswerQuestion,
  onEditUserPrompt,
  onPreviewFile,
  onOpenFileInEditor,
  onRetryToolError,
  onSaveGeneratedImage,
  onCopyGeneratedImage,
  onReuseImagePrompt,
  onOpenSwarm,
}: ThreadViewProps) {
  'use no memo';
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isPinnedRef = useRef(true);
  const autoScrollUntilRef = useRef(0);
  const rafScrollRef = useRef<number | null>(null);
  const rafSettleRef = useRef<number | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const getItemKey = useCallback(
    (index: number) => turns[index]?.id ?? index,
    [turns],
  );

  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: turns.length,
    getScrollElement: () => scrollRef.current,
    getItemKey,
    estimateSize: () => 150,
    overscan: 6,
  });

  const remeasureRow = useCallback(
    (index: number) => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      const rowEl = scroller.querySelector<HTMLElement>(`[data-index="${index}"]`);
      if (!rowEl || !rowEl.isConnected) return;
      virtualizer.measureElement(rowEl);
      const nextHeight = Math.ceil(rowEl.getBoundingClientRect().height || rowEl.offsetHeight);
      if (nextHeight > 0) {
        virtualizer.resizeItem(index, nextHeight);
      }
    },
    [virtualizer],
  );

  const scrollToBottom = useCallback(
    (smooth = false) => {
      const el = scrollRef.current;
      if (!el) return;
      if (rafScrollRef.current !== null) {
        cancelAnimationFrame(rafScrollRef.current);
      }
      if (rafSettleRef.current !== null) {
        cancelAnimationFrame(rafSettleRef.current);
      }
      autoScrollUntilRef.current = performance.now() + (smooth ? 480 : 120);
      rafScrollRef.current = requestAnimationFrame(() => {
        rafScrollRef.current = null;
        if (!isPinnedRef.current) return;
        autoScrollUntilRef.current = performance.now() + (smooth ? 480 : 120);
        if (turns.length > 0) {
          const lastIdx = turns.length - 1;
          const vItems = virtualizer.getVirtualItems();
          const lastRendered = vItems.some((item) => item.index === lastIdx);
          if (!lastRendered) {
            virtualizer.scrollToIndex(lastIdx, {
              align: 'end',
              behavior: smooth ? 'smooth' : 'auto',
            });
          }
        }
        if (typeof el.scrollTo === 'function') {
          el.scrollTo({
            top: el.scrollHeight,
            behavior: smooth ? 'smooth' : 'auto',
          });
        } else {
          el.scrollTop = el.scrollHeight;
        }
        if (!smooth) {
          rafSettleRef.current = requestAnimationFrame(() => {
            rafSettleRef.current = null;
            if (!isPinnedRef.current) return;
            const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
            if (dist > 2) {
              el.scrollTop = el.scrollHeight;
            }
          });
        }
      });
    },
    [turns.length, virtualizer],
  );

  useEffect(() => {
    return () => {
      if (rafScrollRef.current !== null) {
        cancelAnimationFrame(rafScrollRef.current);
      }
      if (rafSettleRef.current !== null) {
        cancelAnimationFrame(rafSettleRef.current);
      }
    };
  }, []);

  // Reset scroll pin on thread switch
  useEffect(() => {
    isPinnedRef.current = true;
    setShowScrollBottom(false);
    if (turns.length > 0) {
      scrollToBottom(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread?.id]);

  // Always re-pin when user submits a new prompt
  const lastTurn = turns[turns.length - 1];
  const lastTurnRole = lastTurn?.role;
  const lastTurnId = lastTurn?.id;
  useEffect(() => {
    if (lastTurnRole === 'user') {
      isPinnedRef.current = true;
      setShowScrollBottom(false);
      scrollToBottom(false);
    }
  }, [lastTurnId, lastTurnRole, scrollToBottom]);

  // Follow streaming deltas, tool logs, thinking, and approval cards while pinned
  const lastContentLen = lastTurn?.content.length ?? 0;
  const lastThinkingLen = lastTurn?.thinking?.length ?? 0;
  const lastToolCount = lastTurn?.toolCalls?.length ?? 0;
  const lastToolDigest =
    lastTurn?.toolCalls
      ?.map((t) => `${t.id}:${t.status}:${t.summary}:${t.liveOutput?.length ?? 0}`)
      .join('|') ?? '';
  const planDigest =
    turns
      .map((t) =>
        t.plan ? `${t.plan.id}:${t.plan.steps.map((s) => s.status).join(',')}` : '',
      )
      .filter(Boolean)
      .join('|') ?? '';
  const lastTurnQuestionId = lastTurn?.questionPrompt?.id;
  const lastGeneratedImagesCount = lastTurn?.generatedImages?.length ?? 0;
  const threadApprovalsCount = approvals.filter((a) => a.threadId === thread?.id).length;

  useEffect(() => {
    if (!isPinnedRef.current || turns.length === 0) return;
    scrollToBottom(false);
  }, [
    turns.length,
    lastContentLen,
    lastThinkingLen,
    lastToolCount,
    lastToolDigest,
    lastTurn?.plan?.id,
    planDigest,
    lastTurnQuestionId,
    lastGeneratedImagesCount,
    threadApprovalsCount,
    scrollToBottom,
  ]);

  // Observe dynamic virtualized content height growth while pinned
  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (isPinnedRef.current && turns.length > 0) {
        scrollToBottom(false);
      }
    });
    ro.observe(contentEl);
    return () => ro.disconnect();
  }, [scrollToBottom, turns.length]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0) {
      isPinnedRef.current = false;
      autoScrollUntilRef.current = 0;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // Clicking the vertical scrollbar track/thumb should release auto-scroll lock
    if (e.clientX >= rect.left + el.clientWidth - 14) {
      isPinnedRef.current = false;
      autoScrollUntilRef.current = 0;
    }
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || performance.now() < autoScrollUntilRef.current) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distFromBottom <= 36) {
      isPinnedRef.current = true;
      if (showScrollBottom) setShowScrollBottom(false);
    } else if (!isPinnedRef.current || distFromBottom > 80) {
      isPinnedRef.current = false;
      if (!showScrollBottom && distFromBottom > 80) {
        setShowScrollBottom(true);
      }
    }
  };

  if (!project || !thread || turns.length === 0) {
    return (
      <NewThreadHero
        project={project}
        thread={thread}
        inferenceProvider={inferenceProvider}
        toolSystem={toolSystem}
        hybridRouting={hybridRouting}
        skillsCount={skillsCount}
        mcpCount={mcpCount}
        onQuickPrompt={onQuickPrompt}
        onOpenProject={onOpenProject}
        onOpenModelSettings={onOpenModelSettings}
        onToggleInteractionMode={onToggleInteractionMode}
      />
    );
  }

  const isBusy =
    thread.status === 'scouting' ||
    thread.status === 'thinking' ||
    thread.status === 'verifying' ||
    thread.status === 'queued' ||
    thread.status === 'awaiting_input';

  return (
    <div style={{ flex: 1, position: 'relative', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div className="thread-scroll-fade-top" aria-hidden="true" />

      <div
        ref={scrollRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onTouchStart={() => {
          isPinnedRef.current = false;
          autoScrollUntilRef.current = 0;
        }}
        onScroll={handleScroll}
        style={{
          flex: 1,
          overflowY: 'auto',
          overflowAnchor: 'none',
          padding: '20px 24px 0',
        }}
      >
        <div ref={contentRef} style={{ maxWidth: 'var(--chat-max-width, 860px)', margin: '0 auto' }}>
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const turn = turns[vRow.index];
              if (!turn) return null;
              const isLastAssistant =
                vRow.index === turns.length - 1 && turn.role === 'assistant' && isBusy;
              const isRecentTurn = vRow.index >= Math.max(0, turns.length - 2);
              return (
                <div
                  key={turn.id}
                  data-index={vRow.index}
                  ref={virtualizer.measureElement}
                  className={isRecentTurn ? 'ag-turn-enter' : undefined}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${vRow.start}px)`,
                  }}
                >
                  <TurnItem
                    turn={turn}
                    turnIndex={vRow.index}
                    isStreaming={isLastAssistant}
                    canUndo={!isBusy}
                    threadStatus={isLastAssistant ? thread.status : undefined}
                    onRestoreSnapshot={onRestoreSnapshot}
                    onForkTurn={onForkTurn}
                    onApprovePlan={onApprovePlan}
                    onAnswerQuestion={onAnswerQuestion}
                    onEditUserPrompt={onEditUserPrompt}
                    onPreviewFile={onPreviewFile}
                    onOpenFileInEditor={onOpenFileInEditor}
                    onRetryToolError={onRetryToolError}
                    onSaveGeneratedImage={onSaveGeneratedImage}
                    onCopyGeneratedImage={onCopyGeneratedImage}
                    onReuseImagePrompt={onReuseImagePrompt}
                    onOpenSwarm={onOpenSwarm}
                    onResizeRow={remeasureRow}
                  />
                </div>
              );
            })}
          </div>

          {approvals
            .filter((a) => a.threadId === thread.id)
            .map((req) => (
              <ApprovalCard
                key={req.id}
                request={req}
                onDecision={onResolveApproval}
              />
            ))}

          <div
            className="thread-dock-spacer"
            aria-hidden="true"
            style={{
              height: 'calc(var(--composer-dock-height, 136px) + 28px)',
              flexShrink: 0,
            }}
          />
        </div>
      </div>

      <div className="thread-scroll-fade-bottom" aria-hidden="true" />

      {showScrollBottom && (
        <FrostedSurface
          variant="pill"
          asButton
          cornerRadius={999}
          className="pressable hover-surface liquid-pill-enter thread-latest-pill"
          onClick={() => {
            isPinnedRef.current = true;
            setShowScrollBottom(false);
            const reduce =
              document.documentElement.getAttribute('data-reduce-motion') === 'true' ||
              window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            scrollToBottom(!reduce);
          }}
          aria-label="Scroll to latest message"
          style={{
            position: 'absolute',
          }}
        >
          <ArrowDown size={12} aria-hidden="true" />
          <span>Latest</span>
        </FrostedSurface>
      )}
    </div>
  );
}
