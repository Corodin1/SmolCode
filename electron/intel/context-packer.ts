import { createHash } from 'node:crypto';
import type {
  EffortLevel,
  ToolSystemMode,
  TurnRecord,
  WorkingMemoryLedger,
} from '../../src/shared/types';
import type { OllamaChatMessage, OllamaToolDef } from '../ollama/client';
import { formatEffortSystemDirective } from '../ollama/effort-profiles';
import { summarizeFoldedSlice } from '../agent/working-memory';
import { digestCommandOutput } from './error-digest';

export interface StepHistoryItem {
  id: string;
  assistantContent: string;
  assistantThinking?: string;
  reasoningContent?: string;
  followUpUserPrompt?: string;
  toolCalls: Array<{
    callId?: string;
    name: string;
    arguments: Record<string, unknown>;
    result: string;
    thoughtSignature?: string;
    isReadOnlySlice?: boolean;
    isCommandOutput?: boolean;
    exitCode?: number;
  }>;
}

export interface PackedContextResult {
  messages: OllamaChatMessage[];
  kvPrefixHash: string;
  kvPrefixTokens: number;
  activeContextTokens: number;
  tokensSavedByFolding: number;
  foldedReadCalls: Array<{ stepId: string; name: string; arguments: Record<string, unknown> }>;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  // Code/JSON/symbols tokenize denser (~3.1 chars/token) than plain English prose (~4 chars/token)
  return Math.ceil(text.length / 3.2);
}

export function estimateMessageTokens(m: OllamaChatMessage): number {
  let tokens = 10 + estimateTokens(m.content || '');
  if (m.reasoning_content) {
    tokens += estimateTokens(m.reasoning_content);
  }
  if (m.tool_calls && m.tool_calls.length > 0) {
    for (const tc of m.tool_calls) {
      const argsStr =
        typeof tc.function.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function.arguments ?? {});
      tokens += 12 + estimateTokens(tc.function.name) + estimateTokens(argsStr);
    }
  }
  if (m.images && m.images.length > 0) {
    tokens += m.images.length * 768;
  }
  return tokens;
}

export function buildNonToolFallbackGuide(toolDefs: OllamaToolDef[]): string {
  const toolLines = toolDefs.map((t) => {
    const props = (t.function.parameters as { properties?: Record<string, unknown> })?.properties ?? {};
    const keys = Object.keys(props).join(', ');
    return `- ${t.function.name}(${keys}): ${t.function.description}`;
  });
  return [
    `## Tool Calling Format (Text Mode)`,
    `This model does not use native tool schemas. To invoke a tool, emit one or more XML tags containing valid JSON:`,
    `<tool_call>{"name": "tool_name", "arguments": {"arg": "value"}}</tool_call>`,
    `Available tools:`,
    ...toolLines,
  ].join('\n');
}

/**
 * Zone A is constructed at turn start and kept invariant within the turn so Ollama's
 * KV cache hits byte-for-byte on steps 2..N. Refreshed incrementally across turns
 * only when repository structure, mode, or toolset changes.
 */
export function buildImmutableZoneAPrefix(params: {
  agentsPrompt: string;
  repoSkeleton: string;
  toolDefs: OllamaToolDef[];
  interactionMode?: 'build' | 'plan';
  effort?: EffortLevel;
  nonToolFallbackGuide?: string;
  skillCatalog?: string;
  toolSystem?: ToolSystemMode;
  codemodeGuide?: string;
  compactTier?: boolean;
  smallLocalTier?: boolean;
}): { systemPrompt: string; prefixHash: string; prefixTokens: number } {
  const interactionMode = params.interactionMode ?? 'build';
  const isPlan = interactionMode === 'plan';
  const isCodemode = params.toolSystem === 'codemode';
  const isStreamlinedLocal = Boolean(params.compactTier || params.smallLocalTier);
  const effortDirective = formatEffortSystemDirective(
    params.effort ?? 'medium',
    interactionMode,
  );
  const osShellRule =
    process.platform === 'win32'
      ? isCodemode
        ? `- Host OS: Windows (smolcode.shell.run uses cmd.exe, NOT bash — never run sleep, cat, head, tail, grep, ls, or rm; use smolcode.fs.* or Windows/Python commands).`
        : `- Host OS: Windows (run_command uses cmd.exe, NOT bash — never run sleep, cat, head, tail, grep, ls, or rm; use read_range/repo_search/delete_file tools, or Windows/Python commands like timeout /t, type, findstr, dir, python).`
      : `- Host OS: ${process.platform} (${isCodemode ? 'smolcode.shell.run' : 'run_command'} runs a POSIX shell).`;
  const parts = params.compactTier
    ? [
        `You are SmolCode, an autonomous coding agent.`,
        osShellRule,
        `- Act on Prefetched Context Slices and Working State; do not re-read unchanged files.`,
        isPlan
          ? `- PLAN MODE (read-only): Outline project fundamentals at the active Reasoning depth without writing files or running commands. Clarify via request_user_input if needed, then call propose_plan.`
          : isCodemode
            ? `- Batch reads/edits/checks in \`execute_code\` via \`smolcode.*\`. Verify then finish_turn.`
            : `- Edit using patch_file (oldText/newText) or create_file (or <replace_symbol>/<file_write>). Use patch_hashline only with exact line:hash anchors. Verify then finish_turn.`,
        `\n## Mode\n${effortDirective}`,
      ]
    : isStreamlinedLocal && !isCodemode
      ? [
          `You are SmolCode, an autonomous coding agent.`,
          `Rules:`,
          osShellRule,
          `- Act directly on Prefetched Context Slices and Working State; avoid re-reading unchanged files.`,
          `- Read targeted ranges via read_symbol / read_range, then edit using patch_file (exact oldText/newText) or create_file (or <file_write>/<replace_symbol> tags). Reserve patch_hashline for 1-3 line fixes with exact line:hash anchors.`,
          `- If Available Skills lists a matching skill, call read_skill(name) first.`,
          isPlan
            ? `- PLAN MODE (read-only): Outline the fundamentals of what the project should look like at the active Reasoning depth. Do NOT write files, emit <file_write> tags, or run commands before approval. Keep repo reads minimal (only key existing files if needed), call request_user_input for clarifying choices, and call propose_plan({ title, summary, architecture, components, stack, designNotes, steps }) when ready.`
            : `- Update approved plan steps via update_plan_step, verify edits, then call finish_turn.`,
          `\n## Reasoning & Engineering Mode\n${effortDirective}`,
        ]
      : [
          `You are SmolCode, an autonomous coding agent.`,
          `Rules:`,
          osShellRule,
          `- Act directly on Prefetched Context Slices without redundant re-reads.`,
          isCodemode
            ? `- Use \`execute_code\` to compose multiple \`smolcode.fs.*\`, \`smolcode.intel.*\`, \`smolcode.shell.run\`, \`smolcode.skills.read\`, and \`smolcode.mcp.call\` operations in a single script round-trip.`
            : `- Use read_symbol / read_range before editing; use list_dir / find_files for layout or non-code files.`,
          isCodemode
            ? `- If Available Skills lists a matching skill, call \`await smolcode.skills.read(name)\` inside \`execute_code\`.`
            : `- If Available Skills lists a matching skill, call read_skill(name) first.`,
          isPlan
            ? `- PLAN MODE (read-only): Outline the fundamentals of what the project should look like (architecture, core components, stack, design choices, and milestones) scaled to the active Reasoning Mode. Do NOT write files, emit <file_write>/<replace_symbol> tags, scaffold code, or run prep commands before user acceptance. Keep inspection minimal (only key existing files if relevant). When resolving open choices, ALWAYS call request_user_input (never plain text questions). When the outline is ready, ALWAYS call propose_plan({ title, summary, architecture, components, stack, designNotes, steps }).`
            : isCodemode
              ? `- Inside \`execute_code\`, read target ranges/symbols before editing with \`smolcode.fs.patchHashline\` (exact line:hash anchors), \`smolcode.fs.patchFile\`, or \`smolcode.fs.createFile\`. Syntax & diagnostics are auto-checked.`
              : `- Prefer <file_write path="...">...</file_write>, <replace_symbol path="..." symbol="...">...</replace_symbol>, or <replace_range path="..." start="..." end="...">...</replace_range> with complete raw code (no "... existing code ..." placeholders) for new files or multi-line edits. Prefer patch_hashline (exact line:hash anchors) for small 1-3 line fixes; reserve patch_file for short unique blocks. Syntax & diagnostics are auto-checked.`,
          !isPlan && !isCodemode
            ? `- When following an approved plan, update steps via update_plan_step.`
            : !isPlan && isCodemode
              ? `- When following an approved plan, update steps via \`update_plan_step\` or \`smolcode.plan.updateStep\`.`
              : '',
          `- Verify changes when appropriate, then call finish_turn.`,
          `\n## Reasoning & Engineering Mode\n${effortDirective}`,
        ].filter(Boolean);

  if (params.codemodeGuide?.trim()) {
    parts.push(`\n${params.codemodeGuide.trim()}`);
  }

  if (params.agentsPrompt.trim()) {
    parts.push(`\n## Project Instructions (AGENTS.md)\n${params.agentsPrompt.trim()}`);
  }

  if (params.skillCatalog?.trim()) {
    parts.push(
      `\n## Available Skills (call read_skill to load full instructions)\n${params.skillCatalog.trim()}`,
    );
  }

  if (params.repoSkeleton.trim()) {
    parts.push(`\n## Structural Repo Skeleton (PageRank-ordered)\n${params.repoSkeleton.trim()}`);
  }

  if (params.nonToolFallbackGuide?.trim()) {
    parts.push(`\n${params.nonToolFallbackGuide.trim()}`);
  }

  const systemPrompt = parts.join('\n');
  const hashInput = JSON.stringify({ systemPrompt, tools: params.toolDefs });
  const prefixHash = createHash('sha256').update(hashInput).digest('hex').slice(0, 16);

  return {
    systemPrompt,
    prefixHash,
    prefixTokens: estimateTokens(systemPrompt) + estimateTokens(JSON.stringify(params.toolDefs)),
  };
}

export function buildStructuredTurnMemory(
  priorTurns: TurnRecord[],
  tokenBudget = 1200,
): string {
  if (priorTurns.length === 0) return '';

  const blocks: string[] = [];
  let usedTokens = 0;

  // Walk newest-to-oldest so recent turns and ledgers fit cleanly inside tokenBudget
  for (let i = priorTurns.length - 1; i >= 0; i--) {
    const turn = priorTurns[i];
    const parts: string[] = [];

    if (turn.role === 'user') {
      const cleaned = turn.content.trim().replace(/\s+/g, ' ');
      if (cleaned) {
        parts.push(`User: ${cleaned.slice(0, 600)}`);
      }
    } else {
      if (turn.ledger) {
        const l = turn.ledger;
        const ledgerLines = [`Assistant Turn Summary:`];
        if (l.goal) ledgerLines.push(`  Goal: ${l.goal}`);
        if (l.modifiedFiles.length > 0) {
          ledgerLines.push(`  Modified files: ${l.modifiedFiles.join(', ')}`);
        }
        if (l.verifiedChecks.length > 0) {
          ledgerLines.push(`  Verified checks: ${l.verifiedChecks.join('; ')}`);
        }
        if (l.activeErrors.length > 0) {
          ledgerLines.push(`  Unresolved errors: ${l.activeErrors.slice(-2).join(' | ').slice(0, 240)}`);
        }
        parts.push(ledgerLines.join('\n'));
      }
      if (turn.plan) {
        const doneCount = turn.plan.steps.filter((s) => s.status === 'done').length;
        parts.push(
          `  Plan "${turn.plan.title}" (${turn.plan.approved ? 'approved' : 'proposed'}, ${doneCount}/${turn.plan.steps.length} done)`,
        );
      }
      const cleaned = turn.content.trim();
      if (cleaned) {
        const maxReplyChars = turn.ledger ? 420 : 650;
        parts.push(
          `  Outcome: ${cleaned.length > maxReplyChars ? `${cleaned.slice(0, maxReplyChars)}...` : cleaned}`,
        );
      }
    }

    const block = parts.join('\n').trim();
    if (!block) continue;
    const cost = estimateTokens(block);
    if (usedTokens + cost > tokenBudget && blocks.length > 0) {
      break;
    }
    blocks.unshift(block);
    usedTokens += cost;
  }

  return blocks.join('\n\n');
}

export function formatLedgerBlock(ledger: WorkingMemoryLedger): string {
  const lines = [
    `## Working Memory Ledger`,
    `Goal: ${ledger.goal}`,
    ...(ledger.currentStepHint ? [`Active Step: ${ledger.currentStepHint}`] : []),
    `Inspected: ${ledger.inspectedSymbols.slice(-12).join(', ') || 'none'}`,
    ...(ledger.findings && ledger.findings.length > 0
      ? [`Findings:\n${ledger.findings.slice(-8).map((f) => `- ${f}`).join('\n')}`]
      : []),
    `Modified: ${ledger.modifiedFiles.join(', ') || 'none'}`,
    `Verified: ${ledger.verifiedChecks.slice(-6).join('; ') || 'none'}`,
  ];
  if (ledger.activeErrors.length > 0) {
    lines.push(`Active Errors:\n${ledger.activeErrors.slice(-4).join('\n')}`);
  }
  return lines.join('\n');
}

export function formatTailWorkingState(params: {
  ledger: WorkingMemoryLedger;
  actionNudge?: string;
}): string {
  const { ledger, actionNudge } = params;
  const lines = [`## Working State`, `Goal: ${ledger.goal}`];
  if (ledger.currentStepHint) {
    lines.push(`Active Step: ${ledger.currentStepHint}`);
  }
  if (ledger.findings && ledger.findings.length > 0) {
    lines.push(`Facts Learned:\n${ledger.findings.slice(-6).map((f) => `- ${f}`).join('\n')}`);
  } else if (ledger.inspectedSymbols.length > 0) {
    lines.push(`Already Inspected: ${ledger.inspectedSymbols.slice(-8).join(', ')}`);
  }
  if (ledger.modifiedFiles.length > 0) {
    lines.push(`Modified: ${ledger.modifiedFiles.join(', ')}`);
  }
  if (ledger.verifiedChecks.length > 0) {
    lines.push(`Verified: ${ledger.verifiedChecks.slice(-4).join('; ')}`);
  }
  if (ledger.activeErrors.length > 0) {
    lines.push(`Active Errors: ${ledger.activeErrors.slice(-2).join(' | ').slice(0, 260)}`);
  }
  if (actionNudge?.trim()) {
    lines.push(`Next Action Guidance: ${actionNudge.trim()}`);
  }
  return lines.join('\n');
}

/**
 * Builds deterministic, append-only cross-turn message history (stable across Turn 1..N)
 * so both local llama.cpp/Ollama KV slots and cloud prompt caches hit across turns.
 */
export function buildAppendOnlyPriorMessages(
  priorTurns: TurnRecord[],
  tokenBudget = 1600,
): OllamaChatMessage[] {
  if (priorTurns.length === 0) return [];
  const maxUserChars = tokenBudget >= 8000 ? 3200 : 1200;
  const maxAssistantChars = tokenBudget >= 8000 ? 4800 : 1400;
  const selected: TurnRecord[] = [];
  let usedTokens = 0;

  // Walk newest-to-oldest; stop once budget is exceeded, keeping full selected turns verbatim
  for (let i = priorTurns.length - 1; i >= 0; i--) {
    const t = priorTurns[i];
    const body = t.content.trim();
    if (!body && !t.ledger && !t.plan && !t.questionPrompt) continue;
    const est =
      estimateTokens(body.slice(0, t.role === 'user' ? maxUserChars : maxAssistantChars)) +
      (t.ledger ? 90 : 0) +
      (t.plan ? 140 + t.plan.steps.length * 16 : 0) +
      (t.questionPrompt ? 80 : 0);
    if (usedTokens + est > tokenBudget && selected.length > 0) break;
    selected.unshift(t);
    usedTokens += est;
  }

  const out: OllamaChatMessage[] = [];
  for (let i = 0; i < selected.length; i++) {
    const t = selected[i];
    const isLastPrior = i === selected.length - 1;
    if (t.role === 'user') {
      const text = t.content.trim();
      if (!text) continue;
      out.push({
        role: 'user',
        content: text.slice(0, maxUserChars),
      });
    } else {
      const summaryParts: string[] = [];
      if (t.ledger?.modifiedFiles.length) {
        summaryParts.push(`[Modified: ${t.ledger.modifiedFiles.join(', ')}]`);
      }
      if (t.questionPrompt) {
        const qaLines: string[] = [];
        if (t.questionPrompt.questions?.length && t.questionPrompt.answersByQuestion) {
          for (const q of t.questionPrompt.questions) {
            const ans = t.questionPrompt.answersByQuestion[q.id];
            if (ans?.length) qaLines.push(`Q: ${q.question} -> A: ${ans.join(', ')}`);
          }
        } else if (t.questionPrompt.answer?.length) {
          qaLines.push(
            `Q: ${t.questionPrompt.question} -> A: ${t.questionPrompt.answer.join(', ')}`,
          );
        }
        if (qaLines.length > 0) {
          summaryParts.push(`[User Answers]\n${qaLines.join('\n')}`);
        }
      }
      if (t.plan) {
        const planHeader = `[Plan "${t.plan.title}" (${t.plan.approved ? 'approved' : 'proposed'})]`;
        const stepLines = t.plan.steps.map((s) => `- [${s.status}] ${s.id}: ${s.title}`);
        summaryParts.push(
          [planHeader, t.plan.summary, ...stepLines].filter(Boolean).join('\n'),
        );
      }
      if (t.content.trim()) {
        summaryParts.push(t.content.trim().slice(0, maxAssistantChars));
      }
      if (summaryParts.length > 0) {
        out.push({
          role: 'assistant',
          content: summaryParts.join('\n\n'),
          ...(isLastPrior ? { cacheControl: 'ephemeral' as const } : {}),
        });
      }
    }
  }
  return out;
}

export function packThreeZoneContext(params: {
  immutableSystemPrompt: string;
  prefixHash: string;
  prefixTokens: number;
  toolDefs?: OllamaToolDef[];
  reserveOutputTokens?: number;
  priorMessages?: OllamaChatMessage[];
  userPrompt: string;
  prefetchedContext: string;
  images?: string[];
  effortGuidance?: string;
  ledger: WorkingMemoryLedger;
  steps: StepHistoryItem[];
  numCtx: number;
  steeringNotes?: string[];
  actionNudge?: string;
  includeTailState?: boolean;
}): PackedContextResult {
  const effortBlock = params.effortGuidance?.trim()
    ? `\n## Effort Policy\n${params.effortGuidance.trim()}`
    : '';
  const priorMsgs = [...(params.priorMessages ?? [])];
  const toolSchemaTokens = params.toolDefs
    ? estimateTokens(JSON.stringify(params.toolDefs))
    : 0;
  const reserveOutputTokens = Math.max(
    0,
    Math.min(params.reserveOutputTokens ?? 0, Math.floor(params.numCtx * 0.38)),
  );
  const effectivePromptBudget = Math.max(
    1024,
    params.numCtx - reserveOutputTokens - toolSchemaTokens,
  );
  const softBudget = Math.floor(effectivePromptBudget * 0.74);
  const hardBudget = Math.floor(effectivePromptBudget * 0.90);

  const buildSeedContent = (prefetched: string): string =>
    [
      params.userPrompt,
      prefetched ? `\n## Prefetched Context Slices\n${prefetched}` : '',
      effortBlock,
    ]
      .filter(Boolean)
      .join('\n');

  let activePrefetched = params.prefetchedContext;
  // Cap prefetched context on very tight local windows before building steps
  const maxPrefetchTokens = Math.max(400, Math.floor(effectivePromptBudget * 0.32));
  if (activePrefetched && estimateTokens(activePrefetched) > maxPrefetchTokens) {
    const maxChars = maxPrefetchTokens * 3;
    activePrefetched = `${activePrefetched.slice(0, maxChars)}\n...[prefetched slices trimmed to preserve local context budget]`;
  }

  const buildBaseMessages = (priors: OllamaChatMessage[], prefetched: string): OllamaChatMessage[] => [
    // ZONE A: Immutable KV-cache-locked system prefix
    {
      role: 'system',
      content: params.immutableSystemPrompt,
      cacheControl: 'ephemeral',
    },
    // ZONE A2: Append-only stable prior turn history (cross-turn KV prefix continuity)
    ...priors,
    // Turn seed (kept strictly invariant within the turn; steering appends at tail)
    {
      role: 'user',
      content: buildSeedContent(prefetched),
      ...(params.images && params.images.length > 0 ? { images: params.images } : {}),
    },
  ];

  const baseMessages = buildBaseMessages(priorMsgs, activePrefetched);

  // Estimate raw append-only token footprint first so we NEVER break Ollama's
  // prefix KV cache prematurely while under the soft VRAM watermark.
  let rawTokens = baseMessages.reduce((acc, m) => acc + estimateMessageTokens(m), 0);
  for (const step of params.steps) {
    rawTokens += 16 + estimateTokens(step.assistantContent);
    if (step.reasoningContent) rawTokens += estimateTokens(step.reasoningContent);
    for (const tc of step.toolCalls) {
      rawTokens +=
        24 +
        estimateTokens(tc.result) +
        estimateTokens(JSON.stringify(tc.arguments ?? {}));
    }
  }
  for (const note of params.steeringNotes ?? []) {
    rawTokens += estimateTokens(note) + 16;
  }

  // Fold once context exceeds softBudget (even for <4 steps if a single file/command was large);
  // for >=4 steps fold in 4-step epochs so subsequent steps remain strictly append-only.
  const needsCompaction = rawTokens > softBudget && params.steps.length >= 2;
  const foldUntilStep = needsCompaction
    ? params.steps.length >= 4
      ? Math.max(
          0,
          Math.floor(Math.max(0, params.steps.length - 2) / 4) * 4 ||
            Math.max(0, params.steps.length - 3),
        )
      : Math.max(1, params.steps.length - 1)
    : 0;

  let tokensSavedByFolding = 0;
  const foldedReadCalls: Array<{ stepId: string; name: string; arguments: Record<string, unknown> }> = [];
  const messages: OllamaChatMessage[] = [...baseMessages];

  for (let i = 0; i < params.steps.length; i++) {
    const step = params.steps[i];
    const isFoldedEpoch = i < foldUntilStep;
    const stepToolPairs = step.toolCalls.map((tc, tcIdx) => ({
      tc,
      effectiveCallId: tc.callId || `call_${step.id.slice(0, 8)}_${tcIdx}`,
    }));

    messages.push({
      role: 'assistant',
      content: step.assistantContent,
      ...(step.reasoningContent !== undefined ? { reasoning_content: step.reasoningContent } : {}),
      ...(stepToolPairs.length > 0
        ? {
            tool_calls: stepToolPairs.map(({ tc, effectiveCallId }) => ({
              id: effectiveCallId,
              ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {}),
              function: { name: tc.name, arguments: tc.arguments },
            })),
          }
        : {}),
    });

    for (const { tc, effectiveCallId } of stepToolPairs) {
      let resultContent = tc.result;

      if (isFoldedEpoch && tc.isReadOnlySlice && resultContent.length > 260) {
        const folded = summarizeFoldedSlice(tc.name, tc.arguments, resultContent);
        tokensSavedByFolding += Math.max(
          0,
          estimateTokens(resultContent) - estimateTokens(folded),
        );
        resultContent = folded;
        foldedReadCalls.push({ stepId: step.id, name: tc.name, arguments: tc.arguments });
      } else if (tc.isCommandOutput && resultContent.length > 2000) {
        const digested = digestCommandOutput(
          resultContent,
          tc.exitCode ?? 0,
          isFoldedEpoch ? 900 : 1800,
        );
        tokensSavedByFolding += digested.savedTokensApprox;
        resultContent = digested.text;
      }

      messages.push({
        role: 'tool',
        tool_name: tc.name,
        tool_call_id: effectiveCallId,
        content: resultContent,
      });
    }

    if (step.followUpUserPrompt) {
      messages.push({
        role: 'user',
        content: step.followUpUserPrompt,
      });
    }

    // Inject Working Memory Ledger right at the folded epoch boundary (once compacted),
    // keeping everything after `foldUntilStep` strictly append-only.
    if (needsCompaction && foldUntilStep > 0 && i === foldUntilStep - 1) {
      messages.push({
        role: 'user',
        content: `${formatLedgerBlock(params.ledger)}\nContinue toward the goal.`,
      });
    }
  }

  // Append tail Working State + mid-turn steering at the tail so messages[0..N-1] stay KV-cached
  const shouldIncludeTailState =
    (params.includeTailState ?? params.steps.length > 0) || Boolean(params.actionNudge);
  const tailSections: string[] = [];
  if (shouldIncludeTailState) {
    tailSections.push(
      formatTailWorkingState({
        ledger: params.ledger,
        actionNudge: params.actionNudge,
      }),
    );
  }
  if (params.steeringNotes && params.steeringNotes.length > 0) {
    tailSections.push(`[User Steering Update]:\n${params.steeringNotes.join('\n')}`);
  }
  const hasTailNote = tailSections.length > 0;
  if (hasTailNote) {
    messages.push({
      role: 'user',
      content: tailSections.join('\n\n'),
    });
  }

  // Progressive multi-stage budget enforcement so local models never overflow num_ctx
  const computeTotal = () =>
    messages.reduce((sum, m) => sum + estimateMessageTokens(m), 0);
  let totalTokens = computeTotal();
  const seedMsgCount = baseMessages.length;
  const protectedTailMessages = hasTailNote ? 1 : 0;

  // Stage 1: Trim older tool results before the final 4 messages (plus protected tail state)
  if (totalTokens > hardBudget) {
    const safeTrimLimit = Math.max(seedMsgCount, messages.length - 4 - protectedTailMessages);
    for (let i = seedMsgCount; i < safeTrimLimit && totalTokens > hardBudget; i++) {
      if (messages[i].role === 'tool' && messages[i].content.length > 260) {
        const prevTokens = estimateMessageTokens(messages[i]);
        messages[i] = {
          ...messages[i],
          content: `${messages[i].content.slice(0, 200)}\n...[trimmed to preserve local context budget]`,
        };
        const deltaTokens = Math.max(0, prevTokens - estimateMessageTokens(messages[i]));
        tokensSavedByFolding += deltaTokens;
        totalTokens -= deltaTokens;
      }
    }
  }

  // Stage 2: Compact bulky tool_call arguments (e.g., file_write / execute_code scripts) & reasoning in assistant messages
  // (First pass: older steps; second pass if still over budget: already-executed completed steps including latest)
  const compactAssistantStep = (idx: number) => {
    const m = messages[idx];
    if (m.role !== 'assistant') return;
    let changed = false;
    const prevTokens = estimateMessageTokens(m);
    let nextContent = m.content;
    let nextReasoning = m.reasoning_content;
    let nextToolCalls = m.tool_calls;
    if (nextReasoning && nextReasoning.length > 400) {
      nextReasoning = `${nextReasoning.slice(0, 200)}...[compacted]`;
      changed = true;
    }
    if (nextContent.length > 600) {
      nextContent = `${nextContent.slice(0, 300)}...[compacted]`;
      changed = true;
    }
    if (nextToolCalls && nextToolCalls.length > 0) {
      nextToolCalls = nextToolCalls.map((tc) => {
        if (typeof tc.function.arguments === 'string') {
          return tc.function.arguments.length > 500
            ? {
                ...tc,
                function: {
                  ...tc.function,
                  arguments: '{"_compacted":"step payload omitted"}',
                },
              }
            : tc;
        }
        const argCopy: Record<string, unknown> = { ...tc.function.arguments };
        let argModified = false;
        for (const k of ['content', 'code', 'newText', 'oldText', 'replacement']) {
          if (typeof argCopy[k] === 'string' && (argCopy[k] as string).length > 300) {
            argCopy[k] = `${(argCopy[k] as string).slice(0, 100)}...[omitted]`;
            argModified = true;
          }
        }
        return argModified
          ? { ...tc, function: { ...tc.function, arguments: argCopy } }
          : tc;
      });
      changed = true;
    }
    if (changed) {
      messages[idx] = {
        ...m,
        content: nextContent,
        ...(nextReasoning !== undefined ? { reasoning_content: nextReasoning } : {}),
        ...(nextToolCalls ? { tool_calls: nextToolCalls } : {}),
      };
      const delta = Math.max(0, prevTokens - estimateMessageTokens(messages[idx]));
      tokensSavedByFolding += delta;
      totalTokens -= delta;
    }
  };

  if (totalTokens > hardBudget) {
    const safeTrimLimit = Math.max(seedMsgCount, messages.length - 3 - protectedTailMessages);
    for (let i = seedMsgCount; i < safeTrimLimit && totalTokens > hardBudget; i++) {
      compactAssistantStep(i);
    }
  }

  // Stage 3: Drop oldest cross-turn priorMessages (indices 1 .. seedMsgCount-2) if still over budget
  if (totalTokens > hardBudget && priorMsgs.length > 0) {
    for (let dropIdx = 1; dropIdx < seedMsgCount - 1 && totalTokens > hardBudget; dropIdx++) {
      const removed = messages[dropIdx];
      const prevTokens = estimateMessageTokens(removed);
      if (prevTokens > 12) {
        messages[dropIdx] = {
          ...removed,
          content: '',
        };
        const delta = Math.max(0, prevTokens - estimateMessageTokens(messages[dropIdx]));
        tokensSavedByFolding += delta;
        totalTokens -= delta;
      }
    }
  }

  // Stage 4: Trim prefetched slices in the turn seed message if still over budget
  if (totalTokens > hardBudget && activePrefetched) {
    const seedIdx = seedMsgCount - 1;
    const prevTokens = estimateMessageTokens(messages[seedIdx]);
    messages[seedIdx] = {
      ...messages[seedIdx],
      content: buildSeedContent('[Prefetched slices trimmed to fit local context window; call read_range/repo_search as needed.]'),
    };
    const delta = Math.max(0, prevTokens - estimateMessageTokens(messages[seedIdx]));
    tokensSavedByFolding += delta;
    totalTokens -= delta;
  }

  // Stage 5: Last-resort clamp on even the newest completed assistant tool_calls & tool outputs
  // (keep the final tail Working State message intact so small models never lose their goal)
  const clampEnd = Math.max(seedMsgCount, messages.length - protectedTailMessages);
  if (totalTokens > hardBudget) {
    for (let i = seedMsgCount; i < clampEnd && totalTokens > hardBudget; i++) {
      compactAssistantStep(i);
    }
  }
  if (totalTokens > hardBudget) {
    for (let i = seedMsgCount; i < clampEnd && totalTokens > hardBudget; i++) {
      if (messages[i].role === 'tool' && messages[i].content.length > 400) {
        const excessChars = Math.max(200, (totalTokens - hardBudget) * 3 + 200);
        const keepLen = Math.max(260, messages[i].content.length - excessChars);
        if (keepLen < messages[i].content.length) {
          const prevTokens = estimateMessageTokens(messages[i]);
          messages[i] = {
            ...messages[i],
            content: `${messages[i].content.slice(0, keepLen)}\n...[truncated to fit local num_ctx; read smaller ranges via read_range]`,
          };
          const delta = Math.max(0, prevTokens - estimateMessageTokens(messages[i]));
          tokensSavedByFolding += delta;
          totalTokens -= delta;
        }
      }
    }
  }

  return {
    messages,
    kvPrefixHash: params.prefixHash,
    kvPrefixTokens: params.prefixTokens,
    activeContextTokens: totalTokens + toolSchemaTokens,
    tokensSavedByFolding,
    foldedReadCalls,
  };
}
