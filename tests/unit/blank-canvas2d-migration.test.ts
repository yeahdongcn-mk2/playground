import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Source guard for the blank example's move onto the in-repo Canvas 2D runtime
 * (#1206). Behaviour is covered by `src/games/blank/scene.test.ts` and
 * `view.test.ts`; this file only pins the migration's structural promises so a
 * later edit cannot quietly reintroduce the Phaser scene or a static engine
 * import in the view.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BLANK_DIR = join(ROOT, 'src', 'games', 'blank');
const BLANK_FILES = ['index.ts', 'scene.ts', 'view.ts'] as const;

function readBlank(file: (typeof BLANK_FILES)[number]): string {
  return readFileSync(join(BLANK_DIR, file), 'utf8');
}

/** Drop comments so a commented-out import cannot satisfy the guard. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

describe('blank example Canvas 2D migration source guard', () => {
  it('keeps every blank source file free of Phaser imports', () => {
    for (const file of BLANK_FILES) {
      const source = stripComments(readBlank(file));
      expect(source, file).not.toMatch(/(?:from|import|require\()\s*\(?\s*['"]phaser['"]/);
    }
  });

  it('makes the view load the Canvas 2D runtime and its scene dynamically', () => {
    const source = stripComments(readBlank('view.ts'));
    const dynamicImports = [...source.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)].map(
      (match) => match[1],
    );
    expect(dynamicImports).toEqual(['../../engine/canvas2d', './scene']);
  });

  it('keeps the engine and the scene out of the view static value imports', () => {
    const source = stripComments(readBlank('view.ts'));
    const staticValueImports = [
      ...source.matchAll(/^import\s+(?!type\b)[^;]+from\s+['"]([^'"]+)['"]/gm),
    ].map((match) => match[1]);
    expect(staticValueImports).not.toContain('../../engine/canvas2d');
    expect(staticValueImports).not.toContain('./scene');
  });
});
