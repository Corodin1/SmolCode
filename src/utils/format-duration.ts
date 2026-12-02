/**
 * Formats an elapsed or tool duration cleanly in Antigravity style
 * (e.g. `420ms`, `12.4s`, `4m 31s`).
 */
export function formatElapsedDuration(ms: number, includeSubSecondMs = false): string {
  const safeMs = Math.max(0, ms);
  if (includeSubSecondMs && safeMs < 1000) {
    return `${Math.round(safeMs)}ms`;
  }
  const totalSeconds = safeMs / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return `${minutes}m ${seconds}s`;
}
