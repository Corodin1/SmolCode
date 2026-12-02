import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  resolveTerminalFontSize,
  resolveTextScaleFactor,
} from '../../src/shared/theme-presets';

function walkTsx(dir: string): string[] {
  const out: string[] = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkTsx(p));
    else if (ent.name.endsWith('.tsx')) out.push(p);
  }
  return out;
}

describe('Text Scale tokens, CSS rules, and component coverage', () => {
  it('computes monotonic scale factors and terminal font sizes for presets and numeric scales', () => {
    expect(resolveTextScaleFactor('sm')).toBeLessThan(resolveTextScaleFactor('md'));
    expect(resolveTextScaleFactor('lg')).toBeGreaterThan(resolveTextScaleFactor('md'));
    expect(resolveTextScaleFactor('md')).toBe(1);
    expect(resolveTextScaleFactor(0.85)).toBe(0.85);
    expect(resolveTextScaleFactor(1.2)).toBe(1.2);

    expect(resolveTerminalFontSize('sm')).toBeLessThan(resolveTerminalFontSize('md'));
    expect(resolveTerminalFontSize('lg')).toBeGreaterThan(resolveTerminalFontSize('md'));
    expect(resolveTerminalFontSize(0.85)).toBe(10.5);
    expect(resolveTerminalFontSize(1.2)).toBe(15);
  });

  it('defines --text-scale multipliers in tokens.css and scales all CSS/TSX font sizes', () => {
    const tokensCss = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    expect(tokensCss).toMatch(/\[data-font-size='sm'\][\s\S]*--text-scale:\s*0\.875/);
    expect(tokensCss).toMatch(/\[data-font-size='md'\][\s\S]*--text-scale:\s*1/);
    expect(tokensCss).toMatch(/\[data-font-size='lg'\][\s\S]*--text-scale:\s*1\.15/);

    for (const rel of ['src/styles/codex-layout.css', 'src/styles/motion.css']) {
      const css = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(css, `${rel} still contains unscaled px font-size`).not.toMatch(
        /font-size:\s*\d+(?:\.\d+)?px\s*;/,
      );
    }

    const tsxFiles = walkTsx(resolve(process.cwd(), 'src'));
    for (const file of tsxFiles) {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      for (const [idx, line] of lines.entries()) {
        if (line.includes('applySettings(')) continue;
        expect(line, `${file}:${idx + 1} still contains hardcoded numeric inline fontSize`).not.toMatch(
          /fontSize:\s*\d+(?:\.\d+)?\s*[,}]/,
        );
      }
    }
  });
});
