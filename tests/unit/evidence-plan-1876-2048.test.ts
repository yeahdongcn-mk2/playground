import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guard for the 2048 gamepad Before / After capture script header
 * (Issue #1917, subtask t2).
 *
 * `4fcaa682` is a fixed historical archive tree rather than a live runtime
 * tree. This suite re-reads the committed capture script header so the old
 * wording cannot creep back in. It never runs the capture and does not touch
 * the committed PNGs, capture-report.json provenance or source hashes.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_PATH = join(ROOT, 'evidence/plan-1876/2048/capture.mjs');
const AFTER_SHORT = '4fcaa682';

describe('evidence/plan-1876/2048 capture script header', () => {
  const source = readFileSync(SCRIPT_PATH, 'utf8');
  const header = source.slice(0, source.indexOf('*/') + 2);

  it('names After as the fixed historical archive tree', () => {
    expect(
      header,
      'capture header names After as the fixed historical archive tree',
    ).toContain(`fixed historical archive tree ${AFTER_SHORT}`);
  });

  it('no longer uses the old current-runtime-tree wording', () => {
    expect(
      source,
      'capture script no longer uses the old current-runtime-tree wording',
    ).not.toMatch(new RegExp(['current', 'runtime', 'tree'].join(' '), 'i'));
    expect(
      source,
      'capture script no longer uses the old Chinese current-runtime-tree wording',
    ).not.toContain(['当前', '运行时树'].join(''));
  });
});
