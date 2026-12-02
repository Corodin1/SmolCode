import { describe, expect, it } from 'vitest';
import {
  sanitizeThinkingTail,
  ThinkingLoopDetector,
} from '../../electron/agent/thinking-guard';

describe('ThinkingLoopDetector & sanitizeThinkingTail', () => {
  it('allows normal multi-paragraph reasoning without false positives', () => {
    const detector = new ThinkingLoopDetector();
    const paragraphs = [
      'First, I need to examine the project layout and determine the high-level architecture for this task tracker.',
      'The user wants a desktop client with local persistence, fast filtering, and keyboard navigation.',
      'Let us split the core components into a state store, a query parser, a command palette, and a SQLite storage layer.',
      'For the data model, tasks need id, title, status, priority, dueDate, and tags indexed for instant lookup.',
      'Edge cases include offline conflict recovery, invalid date strings, and keyboard focus restoration when modals close.',
      'Finally, the milestones should cover schema setup, core store actions, main list UI, and keyboard shortcuts.',
    ];
    for (const p of paragraphs) {
      const res = detector.push(`${p}\n`);
      expect(res.loopDetected).toBe(false);
    }
  });

  it('detects repeated sentence cycling in thinking tokens', () => {
    const detector = new ThinkingLoopDetector();
    const intro =
      'Let me plan out the fundamentals of this web application carefully before proposing anything. ';
    detector.push(intro.repeat(5));
    const repeatedSentence =
      'Wait, I should check whether the user wants a REST API or GraphQL endpoint before finalizing the plan. ';
    let detected = false;
    for (let i = 0; i < 12; i++) {
      const res = detector.push(repeatedSentence);
      if (res.loopDetected) {
        detected = true;
        expect(res.reason).toBeTruthy();
        break;
      }
    }
    expect(detected).toBe(true);
  });

  it('detects n-gram diversity collapse on unpunctuated looping output', () => {
    const detector = new ThinkingLoopDetector();
    const loopPhrase = 'we should check the config and verify the architecture and check the config ';
    let detected = false;
    for (let i = 0; i < 20; i++) {
      const res = detector.push(loopPhrase);
      if (res.loopDetected) {
        detected = true;
        break;
      }
    }
    expect(detected).toBe(true);
  });

  it('deduplicates repeated clauses in sanitizeThinkingTail', () => {
    const raw = [
      'Core architecture uses a local SQLite store with React views.',
      'I should check the schema details first before proposing.',
      'I should check the schema details first before proposing.',
      'I should check the schema details first before proposing.',
    ].join(' ');
    const cleaned = sanitizeThinkingTail(raw, 280);
    const occurrences = cleaned.match(/I should check the schema details/g) ?? [];
    expect(occurrences).toHaveLength(1);
    expect(cleaned).toContain('Core architecture uses a local SQLite store');
  });
});
