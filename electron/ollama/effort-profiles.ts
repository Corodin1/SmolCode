import type { EffortLevel, InteractionMode } from '../../src/shared/types';

export type VerifyDepth = 'syntax' | 'typecheck' | 'typecheck+tests' | 'full-audit';

export interface EffortProfile {
  level: EffortLevel;
  label: string;
  mainThink: boolean;
  numCtx: number;
  numPredict: number;
  stepTimeoutMs: number;
  verifyTimeoutMs: number;
  runFastScout: boolean;
  verifyDepth: VerifyDepth;
  temperature: number;
  guidanceHint: string;
  systemDirective: string;
  planDirective: string;
}

export const EFFORT_PROFILES: Record<EffortLevel, EffortProfile> = {
  low: {
    level: 'low',
    label: 'Low',
    mainThink: false,
    numCtx: 8192,
    numPredict: 2048,
    stepTimeoutMs: 90_000,
    verifyTimeoutMs: 45_000,
    runFastScout: false,
    verifyDepth: 'syntax',
    temperature: 0.15,
    guidanceHint:
      'Move fast with short, direct pre-action notes and deliver simple, minimal code.',
    systemDirective: [
      'Reasoning Mode: LOW (Fast & Minimal)',
      '- Write simple, short, direct code that solves the exact request with minimal surface area.',
      '- Make the smallest targeted edit possible; do NOT introduce extra abstractions, wrapper layers, or speculative helper files.',
      '- Do NOT refactor unrelated code or create new test suites unless explicitly requested.',
      '- Keep pre-action reasoning ultra-brief and present a concise final answer.',
    ].join('\n'),
    planDirective: [
      'Reasoning Mode: LOW (Brief Fundamentals Plan)',
      '- Outline only the essential fundamentals of what the project should look like: core concept, minimal stack, and 3-4 high-level milestones.',
      '- Keep reasoning ultra-brief and scope tight; avoid deep abstractions, speculative phases, or file-by-file diffs.',
      '- Do NOT write files, emit <file_write> tags, or run prep commands before user approval.',
    ].join('\n'),
  },
  medium: {
    level: 'medium',
    label: 'Medium',
    mainThink: true,
    numCtx: 12288,
    numPredict: 3072,
    stepTimeoutMs: 150_000,
    verifyTimeoutMs: 90_000,
    runFastScout: true,
    verifyDepth: 'typecheck+tests',
    temperature: 0.2,
    guidanceHint:
      'Think concisely (~100-150 words) and write clean, pragmatic, well-structured code.',
    systemDirective: [
      'Reasoning Mode: MEDIUM (Balanced & Pragmatic)',
      '- Write clean, idiomatic, well-structured code sized appropriately for the task.',
      '- Handle obvious edge cases and error states cleanly without over-engineering.',
      '- Reuse existing project helpers and conventions; decompose only where clarity genuinely benefits.',
      '- Verify modified files and keep your final summary focused and clear.',
    ].join('\n'),
    planDirective: [
      'Reasoning Mode: MEDIUM (Balanced Fundamentals Plan)',
      '- Outline the fundamentals of what the project should look like: core architecture, primary components/modules, tech stack & data flow, and 4-6 clear milestones.',
      '- Keep reasoning concise and focused on project shape rather than file-level implementation details.',
      '- Do NOT write files, emit <file_write> tags, or run prep commands before user approval.',
    ].join('\n'),
  },
  high: {
    level: 'high',
    label: 'High',
    mainThink: true,
    numCtx: 16384,
    numPredict: 4608,
    stepTimeoutMs: 180_000,
    verifyTimeoutMs: 120_000,
    runFastScout: true,
    verifyDepth: 'typecheck+tests',
    temperature: 0.2,
    guidanceHint:
      'Analyze callers, types, edge cases, and invariants carefully; deliver modular code with tests.',
    systemDirective: [
      'Reasoning Mode: HIGH (Thorough & Modular)',
      '- Inspect callers, types, contracts, and invariants across related files before editing.',
      '- Design clean, modular functions/components with strong typing, solid error handling, and boundary guards.',
      '- Add or update focused tests covering both primary paths and edge cases.',
      '- Verify typecheck, lint, and relevant tests before finishing.',
    ].join('\n'),
    planDirective: [
      'Reasoning Mode: HIGH (Detailed System Fundamentals Plan)',
      '- Outline the system fundamentals in depth: architecture, module boundaries, data models, key user/data flows, error-handling approach, and structured milestones.',
      '- Inspect only key existing entry points when working inside an existing repo; avoid exhaustive file-by-file scanning or low-level code drafting.',
      '- Do NOT write files, emit <file_write> tags, or run prep commands before user approval.',
    ].join('\n'),
  },
  xhigh: {
    level: 'xhigh',
    label: 'Ultra',
    mainThink: true,
    numCtx: 24576,
    numPredict: 8192,
    stepTimeoutMs: 240_000,
    verifyTimeoutMs: 180_000,
    runFastScout: true,
    verifyDepth: 'full-audit',
    temperature: 0.22,
    guidanceHint:
      'Treat as a refined, full-craft project: deep architecture, edge-case hardening, polish, and full-audit verification.',
    systemDirective: [
      'Reasoning Mode: ULTRA (Maximum Rigor & Craft)',
      '- Treat the request as a refined, cohesive, production-grade project—go deep on architecture, polish, and completeness.',
      '- Analyze root causes, cross-module side effects, concurrency/state transitions, failure modes, and UI/UX ergonomics before editing.',
      '- Organize code into clean, decoupled, well-documented modules with no duplicated logic and thorough edge-case/error handling.',
      '- Write comprehensive tests (happy paths, boundary cases, and regressions), and perform a careful self-review/cleanup pass before finishing.',
    ].join('\n'),
    planDirective: [
      'Reasoning Mode: ULTRA (Architecture-Grade Fundamentals Plan)',
      '- Clarify open design trade-offs via request_user_input when ambiguous.',
      '- Produce an exhaustive, architecture-grade blueprint of what the project should look like: system boundaries, core components, stack & contracts, edge cases, failure recovery, and testing/verification milestones.',
      '- Do NOT write files, emit <file_write> tags, or run prep commands before user approval.',
    ].join('\n'),
  },
};

export function getEffortProfile(level: EffortLevel): EffortProfile {
  return EFFORT_PROFILES[level] ?? EFFORT_PROFILES.medium;
}

export function formatEffortSystemDirective(
  level: EffortLevel,
  interactionMode: InteractionMode = 'build',
): string {
  const profile = getEffortProfile(level);
  return interactionMode === 'plan' ? profile.planDirective : profile.systemDirective;
}
