import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-579-series-ui');
const HARNESS = readFileSync(join(EVIDENCE_DIR, 'harness.ts'), 'utf8');
const CAPTURE = readFileSync(join(EVIDENCE_DIR, 'capture-series.mjs'), 'utf8');

const FROZEN_NOW = '1_700_000_000_000';
const HARNESS_DEADLINES = [
  'deadlineAt: NOW + 30_000',
  'matchDeadlineAt: NOW + 600_000',
] as const;

/** The source of one top-level `function name(...)` declaration. */
function syncFunctionCode(code: string, name: string): string {
  const marker = `function ${name}(`;
  const start = code.indexOf(marker);
  expect(start, `missing: ${marker}`).toBeGreaterThan(-1);
  const end = code.indexOf('\n}\n', start);
  expect(end, `unterminated: ${marker}`).toBeGreaterThan(start);
  return code.slice(start, end);
}

/** The source with line and block comments removed. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

const HARNESS_CODE = stripComments(HARNESS);
const CAPTURE_CODE = stripComments(CAPTURE);

/**
 * The playing captures used to be wall-clock dependent: the harness derived the
 * fixture deadlines from `Date.now()` at page load and the production HUD read
 * the same clock, so the committed 0:30 / 10:00 countdown pixels drifted with
 * the second the capture ran. The page clock is now pinned globally (the
 * Before tree is served the same harness but its `src/` has no clock seam), and
 * the capture refuses to write a playing PNG unless the HUD shows the frozen
 * values. These guards pin both halves so a revert cannot silently restore
 * time-dependent evidence while every other check stays green.
 */
function assertFrozenHarnessClock(code: string): void {
  const constant = `const FROZEN_NOW = ${FROZEN_NOW};`;
  expect(code).toContain(constant);

  const override = code.indexOf('Date.now = () => FROZEN_NOW;');
  expect(override, 'harness must assign the global Date.now override').toBeGreaterThan(
    -1,
  );

  const now = code.indexOf('const NOW = FROZEN_NOW;');
  expect(now, 'NOW must reuse the frozen constant').toBeGreaterThan(override);
  // The old real-time seed is exactly what the freeze replaces.
  expect(code).not.toMatch(/const NOW = Date\.now\(\)/);

  // Both playing deadlines are built inside `snapshot()` from the same frozen
  // NOW, so the countdown arithmetic cancels the freeze to exactly 30s / 10min.
  const snapshotFixture = syncFunctionCode(code, 'snapshot');
  for (const deadline of HARNESS_DEADLINES) {
    expect(snapshotFixture, `missing deadline fixture: ${deadline}`).toContain(deadline);
  }
  expect(snapshotFixture.indexOf(HARNESS_DEADLINES[0])).toBeLessThan(
    snapshotFixture.indexOf(HARNESS_DEADLINES[1]),
  );
  expect(code.indexOf('function snapshot(')).toBeGreaterThan(now);
}

/** The source of one top-level `async function name(...)` declaration. */
function functionCode(code: string, name: string): string {
  const marker = `async function ${name}(`;
  const start = code.indexOf(marker);
  expect(start, `missing: ${marker}`).toBeGreaterThan(-1);
  const end = code.indexOf('\n}\n', start);
  expect(end, `unterminated: ${marker}`).toBeGreaterThan(start);
  return code.slice(start, end);
}

function assertCountdownCaptureAssertions(code: string): void {
  const loader = functionCode(code, 'loadScenario');
  const turn = loader.indexOf('[data-testid="turn-countdown"]');
  const match = loader.indexOf('[data-testid="match-countdown"]', turn);
  const turnText = loader.indexOf("'0:30'", match);
  const matchText = loader.indexOf("'10:00'", turnText);

  expect(turn, 'turn-countdown must be asserted before the capture').toBeGreaterThan(-1);
  expect(match, 'match-countdown must be asserted before the capture').toBeGreaterThan(
    turn,
  );
  expect(turnText, 'the turn countdown must be pinned to 0:30').toBeGreaterThan(match);
  expect(matchText, 'the match countdown must be pinned to 10:00').toBeGreaterThan(
    turnText,
  );

  // The assertion lives inside the page loader, and the capture only runs after
  // that loader returns; a check in a different helper would not gate the PNG.
  const capturePhase = functionCode(code, 'capturePhase');
  expect(capturePhase.indexOf('await loadScenario(page, url, state, phase);')).toBeGreaterThan(
    -1,
  );
  expect(capturePhase.indexOf('await captureScreenshot(page, name, {')).toBeGreaterThan(
    capturePhase.indexOf('await loadScenario(page, url, state, phase);'),
  );
}

describe('plan-579 series evidence freezes the playing countdown clock', () => {
  it('pins Date.now before the fixture deadlines and reuses the same constant', () => {
    expect(HARNESS).toContain('frozen wall clock');
    assertFrozenHarnessClock(HARNESS_CODE);
  });

  it('fails the guard when the freeze, the constant reuse or a deadline drifts', () => {
    expect(() =>
      assertFrozenHarnessClock(
        stripComments(HARNESS.replace('Date.now = () => FROZEN_NOW;', '')),
      ),
    ).toThrow();
    expect(() =>
      assertFrozenHarnessClock(
        stripComments(HARNESS.replace('const NOW = FROZEN_NOW;', 'const NOW = Date.now();')),
      ),
    ).toThrow();
    for (const deadline of HARNESS_DEADLINES) {
      const drifted = HARNESS.replace(deadline, deadline.replace('NOW', 'Date.now()'));
      expect(() => assertFrozenHarnessClock(stripComments(drifted))).toThrow();
    }
  });

  it('refuses to capture a playing scene whose HUD is not 0:30 / 10:00', () => {
    assertCountdownCaptureAssertions(CAPTURE_CODE);
  });

  it('fails the guard when either countdown assertion is removed', () => {
    expect(() =>
      assertCountdownCaptureAssertions(stripComments(CAPTURE.replace("'0:30'", "'0:29'"))),
    ).toThrow();
    expect(() =>
      assertCountdownCaptureAssertions(stripComments(CAPTURE.replace("'10:00'", "'9:59'"))),
    ).toThrow();
    expect(() =>
      assertCountdownCaptureAssertions(
        stripComments(
          CAPTURE.replace(
            /\n  if \(!state\.id\.startsWith\('finished'\)\) \{[\s\S]*?\n  \}\n/,
            '\n',
          ),
        ),
      ),
    ).toThrow();
  });
});
