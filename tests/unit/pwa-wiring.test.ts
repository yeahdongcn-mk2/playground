import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Wiring contract for the offline PWA build (Issue #869).
 *
 * The generator in `scripts/generate-pwa.mjs` scans a finished `dist/`, so it
 * must run after Vite, and a failed generator must fail `npm run build`
 * instead of leaving a half-generated output. This file locks the exact
 * command chain and the two script entry points.
 *
 * These cases only read repository files, never `node_modules`, so they keep
 * working on a fresh checkout before `npm ci`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PACKAGE_JSON_PATH = 'package.json';
const PLAYBOOK_GENERATOR = 'scripts/generate-playbook.ts';
const GENERATOR = 'scripts/generate-pwa.mjs';
const CHECKER = 'scripts/check-pwa.mjs';

interface PackageJson {
  scripts?: Record<string, string>;
}

const PACKAGE = JSON.parse(
  readFileSync(join(ROOT, PACKAGE_JSON_PATH), 'utf8'),
) as PackageJson;
const SCRIPTS = PACKAGE.scripts ?? {};

/** Split an `&&` chain into its exact steps, preserving their order. */
function andChain(script: string): string[] {
  return script.split('&&').map((step) => step.trim());
}

describe('PWA build wiring', () => {
  it('runs typecheck, Vite, the playbook generator and the PWA generator in that order', () => {
    const steps = andChain(SCRIPTS.build ?? '');

    expect(steps, `${PACKAGE_JSON_PATH} build chain`).toEqual([
      'tsc --noEmit',
      'vite build',
      `tsx ${PLAYBOOK_GENERATOR}`,
      `node ${GENERATOR}`,
    ]);
  });

  it('wires check:pwa to the dist artifact checker', () => {
    expect(SCRIPTS['check:pwa'], `${PACKAGE_JSON_PATH} should define check:pwa`).toBe(
      `node ${CHECKER}`,
    );
  });

  it('points both PWA commands at regular files in the repository', () => {
    for (const target of [GENERATOR, CHECKER]) {
      const path = join(ROOT, target);
      expect(existsSync(path), `${target} should exist`).toBe(true);
      expect(statSync(path).isFile(), `${target} should be a regular file`).toBe(true);
    }
  });
});
