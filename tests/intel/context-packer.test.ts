import { describe, expect, it } from 'vitest';
import {
  buildAppendOnlyPriorMessages,
  buildImmutableZoneAPrefix,
  buildNonToolFallbackGuide,
  buildStructuredTurnMemory,
  formatTailWorkingState,
  packThreeZoneContext,
  type StepHistoryItem,
} from '../../electron/intel/context-packer';
import {
  extractFindingsFromToolResult,
  recordLedgerFinding,
  summarizeFoldedSlice,
} from '../../electron/agent/working-memory';
import { digestCommandOutput } from '../../electron/intel/error-digest';
import { AGENT_TOOLS } from '../../electron/tools/tool-registry';
import type { TurnRecord } from '../../src/shared/types';

describe('KV-cache context packer & error digest', () => {
  it('stays strictly append-only under watermark and folds in chunked epochs above watermark', () => {
    const zoneA = buildImmutableZoneAPrefix({
      agentsPrompt: 'Always run vitest.',
      repoSkeleton: 'src/index.ts [20L]\n  function main [L1-10]',
      toolDefs: AGENT_TOOLS,
    });

    const steps: StepHistoryItem[] = Array.from({ length: 6 }, (_, idx) => ({
      id: `s${idx}`,
      assistantContent: `Step ${idx}`,
      toolCalls: [
        {
          name: 'read_range',
          arguments: { filePath: `src/f${idx}.ts`, startLine: 1, endLine: 40 },
          result: 'x\n'.repeat(300),
          isReadOnlySlice: true,
        },
      ],
    }));

    // Under soft watermark (numCtx: 16384): stays strictly append-only (no premature folding)
    const under2 = packThreeZoneContext({
      immutableSystemPrompt: zoneA.systemPrompt,
      prefixHash: zoneA.prefixHash,
      prefixTokens: zoneA.prefixTokens,
      userPrompt: 'Fix bug',
      prefetchedContext: '',
      effortGuidance: 'Think concisely.',
      ledger: {
        goal: 'Fix bug',
        inspectedSymbols: ['src/f0.ts'],
        modifiedFiles: [],
        activeErrors: [],
        verifiedChecks: [],
      },
      steps: steps.slice(0, 2),
      numCtx: 16384,
    });

    const under5 = packThreeZoneContext({
      immutableSystemPrompt: zoneA.systemPrompt,
      prefixHash: zoneA.prefixHash,
      prefixTokens: zoneA.prefixTokens,
      userPrompt: 'Fix bug',
      prefetchedContext: '',
      effortGuidance: 'Think concisely.',
      ledger: {
        goal: 'Fix bug',
        inspectedSymbols: ['src/f0.ts', 'src/f4.ts'],
        modifiedFiles: ['src/f4.ts'],
        activeErrors: [],
        verifiedChecks: [],
      },
      steps: steps.slice(0, 5),
      numCtx: 16384,
      steeringNotes: ['Also check edge case'],
    });

    // Zone A, turn seed, and earlier step tool messages remain byte-identical (KV cache preserved)
    expect(under2.messages[0].content).toBe(under5.messages[0].content);
    expect(under2.messages[1].content).toBe(under5.messages[1].content);
    expect(under2.messages[3].content).toBe(under5.messages[3].content);
    expect(under5.messages[under5.messages.length - 1].content).toContain('[User Steering Update]');
    expect(under5.kvPrefixHash).toBe(under2.kvPrefixHash);
    expect(under5.tokensSavedByFolding).toBe(0);

    // Above soft watermark (small numCtx: 2200): triggers chunked epoch folding + Working Memory Ledger
    const over6 = packThreeZoneContext({
      immutableSystemPrompt: zoneA.systemPrompt,
      prefixHash: zoneA.prefixHash,
      prefixTokens: zoneA.prefixTokens,
      userPrompt: 'Fix bug',
      prefetchedContext: '',
      effortGuidance: 'Think concisely.',
      ledger: {
        goal: 'Fix bug',
        inspectedSymbols: ['src/f0.ts', 'src/f5.ts'],
        modifiedFiles: ['src/f5.ts'],
        activeErrors: [],
        verifiedChecks: [],
      },
      steps,
      numCtx: 2200,
    });
    expect(over6.tokensSavedByFolding).toBeGreaterThan(200);
    const foldedTool = over6.messages.find(
      (m) => m.role === 'tool' && m.content.includes('[Folded read_range'),
    );
    expect(foldedTool).toBeDefined();
    expect(
      over6.messages.some((m) => m.role === 'user' && m.content.includes('Working Memory Ledger')),
    ).toBe(true);
  });

  it('compresses noisy build logs while retaining errors', () => {
    const noisy = [
      ...Array.from({ length: 120 }, (_, i) => `PASS tests/ok_${i}.test.ts`),
      'src/app.ts(14,5): error TS2322: Type "string" is not assignable to type "number".',
      '    at Object.<anonymous> (node_modules/vitest/runner.js:12:3)',
      ...Array.from({ length: 80 }, (_, i) => `info bundle chunk ${i}`),
    ].join('\n');

    const digested = digestCommandOutput(noisy, 1, 1400);
    expect(digested.text).toContain('TS2322');
    expect(digested.text).not.toContain('node_modules/vitest/runner.js');
    expect(digested.savedTokensApprox).toBeGreaterThan(400);
  });

  it('builds structured multi-turn memory and non-tool fallback guide', () => {
    const turns: TurnRecord[] = [
      {
        id: 't1',
        threadId: 'th1',
        role: 'user',
        content: 'Refactor auth middleware and add tests',
        createdAt: 1,
      },
      {
        id: 't2',
        threadId: 'th1',
        role: 'assistant',
        content: 'Updated auth.ts and added unit tests covering expired JWTs.',
        ledger: {
          goal: 'Refactor auth middleware',
          inspectedSymbols: ['src/auth.ts::verifyToken'],
          modifiedFiles: ['src/auth.ts', 'tests/auth.test.ts'],
          activeErrors: [],
          verifiedChecks: ['vitest passed'],
        },
        createdAt: 2,
      },
    ];

    const memory = buildStructuredTurnMemory(turns, 800);
    expect(memory).toContain('Modified files: src/auth.ts, tests/auth.test.ts');
    expect(memory).toContain('Verified checks: vitest passed');

    const guide = buildNonToolFallbackGuide(AGENT_TOOLS);
    expect(guide).toContain('<tool_call>');
    expect(guide).toContain('patch_hashline');

    const zoneA = buildImmutableZoneAPrefix({
      agentsPrompt: 'Always run vitest.',
      repoSkeleton: '',
      toolDefs: AGENT_TOOLS,
      nonToolFallbackGuide: guide,
      skillCatalog: '- smolcode-testing [repo]: Run Vitest tests cleanly',
    });
    expect(zoneA.systemPrompt).toContain('Prefer <file_write path=');
    expect(zoneA.systemPrompt).toContain('Prefer patch_hashline');
    expect(zoneA.systemPrompt).toContain('<tool_call>');
    expect(zoneA.systemPrompt).toContain('Available Skills');
    expect(zoneA.systemPrompt).toContain('smolcode-testing [repo]');
    expect(zoneA.systemPrompt).toContain('save_skill');
    if (process.platform === 'win32') {
      expect(zoneA.systemPrompt).toContain('cmd.exe');
    }

    const lowZoneA = buildImmutableZoneAPrefix({
      agentsPrompt: '',
      repoSkeleton: '',
      toolDefs: AGENT_TOOLS,
      interactionMode: 'build',
      effort: 'low',
    });
    const ultraZoneA = buildImmutableZoneAPrefix({
      agentsPrompt: '',
      repoSkeleton: '',
      toolDefs: AGENT_TOOLS,
      interactionMode: 'build',
      effort: 'xhigh',
    });
    expect(lowZoneA.systemPrompt).toContain('## Reasoning & Engineering Mode');
    expect(lowZoneA.systemPrompt).toContain('simple, short, direct code');
    expect(ultraZoneA.systemPrompt).toContain('Reasoning Mode: ULTRA');
    expect(lowZoneA.prefixHash).not.toBe(ultraZoneA.prefixHash);

    const packedWithoutEffort = packThreeZoneContext({
      immutableSystemPrompt: ultraZoneA.systemPrompt,
      prefixHash: ultraZoneA.prefixHash,
      prefixTokens: ultraZoneA.prefixTokens,
      userPrompt: 'Build feature',
      prefetchedContext: '',
      ledger: {
        goal: 'Build feature',
        inspectedSymbols: [],
        modifiedFiles: [],
        activeErrors: [],
        verifiedChecks: [],
      },
      steps: [],
      numCtx: 24576,
    });
    expect(packedWithoutEffort.messages[0].content).toContain('Reasoning Mode: ULTRA');
    expect(packedWithoutEffort.messages[1].content).not.toContain('## Effort Policy');
  });

  it('preserves byte-identical append-only prior turn history for cross-turn KV cache hits', () => {
    const turn1User: TurnRecord = {
      id: 't1-u',
      threadId: 'th-1',
      role: 'user',
      content: 'Fix parser bug',
      createdAt: 1,
    };
    const turn1Assistant: TurnRecord = {
      id: 't1-a',
      threadId: 'th-1',
      role: 'assistant',
      content: 'Fixed null handling in parser.ts',
      createdAt: 2,
      toolCalls: [
        {
          id: 'tc-1',
          toolName: 'patch_hashline',
          summary: 'patch parser.ts',
          argsPreview: '{"filePath":"src/parser.ts"}',
          status: 'ok',
          filePath: 'src/parser.ts',
        },
      ],
    };
    const turn2User: TurnRecord = {
      id: 't2-u',
      threadId: 'th-1',
      role: 'user',
      content: 'Add unit tests',
      createdAt: 3,
    };
    const turn2Assistant: TurnRecord = {
      id: 't2-a',
      threadId: 'th-1',
      role: 'assistant',
      content: 'Added tests/parser.test.ts',
      createdAt: 4,
    };

    const prefixTwoTurns = buildAppendOnlyPriorMessages([turn1User, turn1Assistant], 2000);
    const prefixFourTurns = buildAppendOnlyPriorMessages(
      [turn1User, turn1Assistant, turn2User, turn2Assistant],
      2000,
    );

    expect(prefixTwoTurns).toHaveLength(2);
    expect(prefixFourTurns).toHaveLength(4);
    expect(prefixFourTurns[0]).toEqual(prefixTwoTurns[0]);
    expect(prefixFourTurns[1].role).toBe(prefixTwoTurns[1].role);
    expect(prefixFourTurns[1].content).toBe(prefixTwoTurns[1].content);
    expect(prefixFourTurns[3].cacheControl).toBe('ephemeral');

    // Plan and Question answers remain intact across turns even when turn content is empty
    const planTurn: TurnRecord = {
      id: 't3-a',
      threadId: 'th-1',
      role: 'assistant',
      content: '',
      createdAt: 5,
      plan: {
        id: 'p1',
        title: 'Migration Plan',
        summary: 'Zero-downtime rollout',
        steps: [
          { id: 'step-1', title: 'Add column', status: 'pending' },
          { id: 'step-2', title: 'Backfill rows', status: 'pending' },
        ],
        approved: false,
      },
      questionPrompt: {
        id: 'q1',
        question: 'Primary database?',
        options: [{ label: 'PostgreSQL' }],
        allowCustom: false,
        answer: ['PostgreSQL'],
      },
    };
    const withPlan = buildAppendOnlyPriorMessages([turn1User, planTurn], 8000);
    expect(withPlan).toHaveLength(2);
    expect(withPlan[1].content).toContain('Migration Plan');
    expect(withPlan[1].content).toContain('Backfill rows');
    expect(withPlan[1].content).toContain('PostgreSQL');
  });

  it('accounts for toolDefs schemas and compacts oversized outputs even under 4 steps', () => {
    const zoneA = buildImmutableZoneAPrefix({
      agentsPrompt: 'Keep files small.',
      repoSkeleton: 'src/a.ts [100L]',
      toolDefs: AGENT_TOOLS,
    });

    const hugeRead = 'const line = 1234567890;\n'.repeat(500);
    const steps: StepHistoryItem[] = [
      {
        id: 's1',
        assistantContent: 'Reading large file',
        toolCalls: [
          {
            name: 'read_range',
            arguments: { filePath: 'src/huge.ts', startLine: 1, endLine: 500 },
            result: hugeRead,
            isReadOnlySlice: true,
          },
        ],
      },
      {
        id: 's2',
        assistantContent: 'Editing',
        toolCalls: [
          {
            name: 'create_file',
            arguments: { filePath: 'src/out.ts', content: 'export const x = 1;\n'.repeat(300) },
            result: 'Created src/out.ts',
          },
        ],
      },
    ];

    const packed = packThreeZoneContext({
      immutableSystemPrompt: zoneA.systemPrompt,
      prefixHash: zoneA.prefixHash,
      prefixTokens: zoneA.prefixTokens,
      toolDefs: AGENT_TOOLS,
      reserveOutputTokens: 1024,
      priorMessages: [
        { role: 'user', content: 'Previous large turn '.repeat(120) },
        { role: 'assistant', content: 'Previous summary '.repeat(120) },
      ],
      userPrompt: 'Now patch src/out.ts',
      prefetchedContext: 'Prefetched slice '.repeat(200),
      ledger: {
        goal: 'Patch out.ts',
        inspectedSymbols: ['src/huge.ts'],
        modifiedFiles: ['src/out.ts'],
        activeErrors: [],
        verifiedChecks: [],
      },
      steps,
      numCtx: 4096,
    });

    expect(packed.tokensSavedByFolding).toBeGreaterThan(500);
    expect(packed.activeContextTokens).toBeLessThanOrEqual(4096);
    const tailMsg = packed.messages[packed.messages.length - 1];
    expect(tailMsg.role).toBe('user');
    expect(tailMsg.content).toContain('## Working State');
  });

  it('extracts durable findings, preserves folded slice summaries, and anchors Working State at tail', () => {
    const ledger = {
      goal: 'Fix tax rounding in checkout',
      inspectedSymbols: ['src/tax.ts:L1-40'],
      modifiedFiles: [],
      activeErrors: [],
      verifiedChecks: [],
      findings: [] as string[],
      currentStepHint: 'step-1: Patch calculateTax',
    };

    const readOutput = [
      '1:ab| export function calculateTax(amount: number, rate: number) {',
      '2:cd|   return amount * rate;',
      '3:ef| }',
      '4:01| export class TaxCalculator {}',
    ].join('\n');

    const finding = extractFindingsFromToolResult({
      toolName: 'read_range',
      args: { filePath: 'src/tax.ts', startLine: 1, endLine: 40 },
      output: readOutput,
    });
    expect(finding).toContain('src/tax.ts:L1-40');
    expect(finding).toContain('calculateTax');
    recordLedgerFinding(ledger, finding);
    expect(ledger.findings).toHaveLength(1);

    const foldedText = summarizeFoldedSlice(
      'read_range',
      { filePath: 'src/tax.ts', startLine: 1, endLine: 40 },
      readOutput,
    );
    expect(foldedText).toContain('[Folded read_range(src/tax.ts)');
    expect(foldedText).toContain('calculateTax');

    const smallZoneA = buildImmutableZoneAPrefix({
      agentsPrompt: '',
      repoSkeleton: 'src/tax.ts [20L]',
      toolDefs: AGENT_TOOLS,
      smallLocalTier: true,
    });
    expect(smallZoneA.systemPrompt).toContain('patch_file');

    const tail = formatTailWorkingState({
      ledger,
      actionNudge: 'Stop scanning and edit src/tax.ts now.',
    });
    expect(tail).toContain('Active Step: step-1: Patch calculateTax');
    expect(tail).toContain('Facts Learned:');
    expect(tail).toContain('Next Action Guidance: Stop scanning and edit src/tax.ts now.');
  });
});
