/**
 * Detects repetitive reasoning/thinking loops during streaming inference across
 * local and cloud providers so stalled `<think>` / `reasoning_content` streams
 * can be aborted early and recovered cleanly.
 */

export interface ThinkingLoopResult {
  loopDetected: boolean;
  reason?: string;
}

const TAIL_WINDOW_CHARS = 4000;
const MIN_CHARS_BEFORE_CHECK = 800;
const CHECK_INTERVAL_CHARS = 160;

function normalizeClause(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export class ThinkingLoopDetector {
  private tail = '';
  private totalChars = 0;
  private charsSinceLastCheck = 0;
  private triggeredReason: string | null = null;

  push(delta: string): ThinkingLoopResult {
    if (this.triggeredReason) {
      return { loopDetected: true, reason: this.triggeredReason };
    }
    if (!delta) {
      return { loopDetected: false };
    }

    this.totalChars += delta.length;
    this.charsSinceLastCheck += delta.length;
    this.tail += delta;
    if (this.tail.length > TAIL_WINDOW_CHARS) {
      this.tail = this.tail.slice(-TAIL_WINDOW_CHARS);
    }

    if (
      this.totalChars < MIN_CHARS_BEFORE_CHECK ||
      this.charsSinceLastCheck < CHECK_INTERVAL_CHARS
    ) {
      return { loopDetected: false };
    }
    this.charsSinceLastCheck = 0;

    const reason = this.inspectTail();
    if (reason) {
      this.triggeredReason = reason;
      return { loopDetected: true, reason };
    }
    return { loopDetected: false };
  }

  private inspectTail(): string | null {
    const windowText = this.tail.slice(-2800);

    // 1. Repeated clause/sentence detection
    const rawClauses = windowText.split(/[.!?\n]+/);
    const counts = new Map<string, number>();
    let lastClause = '';
    let consecutiveRepeats = 0;

    for (const raw of rawClauses) {
      const norm = normalizeClause(raw);
      if (norm.length < 24) continue;
      const next = (counts.get(norm) ?? 0) + 1;
      counts.set(norm, next);
      if (next >= 3) {
        return `Repeated reasoning clause ${next}x`;
      }
      if (norm === lastClause) {
        consecutiveRepeats += 1;
        if (consecutiveRepeats >= 2) {
          return 'Consecutive identical reasoning clauses repeated';
        }
      } else {
        consecutiveRepeats = 0;
        lastClause = norm;
      }
    }

    // 2. Verbatim trailing block repetition (catches unpunctuated loops)
    if (windowText.length >= 320) {
      const suffix = windowText.slice(-85);
      const prefix = windowText.slice(0, -85);
      const firstIdx = prefix.indexOf(suffix);
      if (firstIdx !== -1 && prefix.indexOf(suffix, firstIdx + 1) !== -1) {
        return 'Verbatim reasoning block repeated 3x';
      }
    }

    // 3. 5-word shingle collapse over the recent 1,400 chars
    const words = windowText
      .slice(-1400)
      .toLowerCase()
      .replace(/[^a-z0-9_/\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length >= 85) {
      const shingles = new Set<string>();
      const totalShingles = words.length - 4;
      for (let i = 0; i < totalShingles; i++) {
        shingles.add(
          `${words[i]} ${words[i + 1]} ${words[i + 2]} ${words[i + 3]} ${words[i + 4]}`,
        );
      }
      const uniqueRatio = shingles.size / Math.max(1, totalShingles);
      if (uniqueRatio < 0.35) {
        return `Reasoning n-gram diversity collapsed (${Math.round(uniqueRatio * 100)}%)`;
      }
    }

    return null;
  }
}

/**
 * Strips repeated lines/clauses from a thinking trace so recovery prompts or
 * fallback summaries do not echo a looping tail back to the model.
 */
export function sanitizeThinkingTail(thinking: string, maxChars = 280): string {
  const trimmed = thinking.trim();
  if (!trimmed) return '';
  const pieces = trimmed.split(/(?<=[.!?\n])\s+/);
  const seen = new Set<string>();
  const kept: string[] = [];

  for (const piece of pieces) {
    const clean = piece.trim();
    if (!clean) continue;
    const norm = normalizeClause(clean);
    if (norm.length >= 16) {
      if (seen.has(norm)) continue;
      seen.add(norm);
    }
    kept.push(clean);
  }

  const joined = kept.join(' ').trim();
  if (!joined) return '';
  return joined.length > maxChars ? joined.slice(-maxChars).trim() : joined;
}
