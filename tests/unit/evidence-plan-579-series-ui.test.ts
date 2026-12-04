import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  PLAYWRIGHT_IMAGE_PIN,
  dprForCaptureTarget,
} from '../../scripts/lib/capture-env.mjs';
import { captureTargetLogSlug } from '../../scripts/lib/capture-script-target.mjs';
import {
  parseContainerCaptureArgs,
  readPackageScripts,
  resolveCaptureTargets,
} from '../../scripts/run-container-capture.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_SCRIPT = 'evidence/plan-579-series-ui/capture-series.mjs';
const README_PATH = join(ROOT, 'evidence', 'plan-579-series-ui', 'README.md');
const README = readFileSync(README_PATH, 'utf8');
const SCRIPTS = readPackageScripts({ packagePath: join(ROOT, 'package.json') });

// The entry resolves the declaration by spawning the real evidence script,
// which imports Playwright and can exceed Vitest's default 5s timeout.
vi.setConfig({ testTimeout: 30_000 });

/** The text of one level-2 section, up to the next level-2 heading. */
function section(heading: string): string {
  const start = README.indexOf(heading);
  if (start < 0) {
    throw new Error(`README is missing the section: ${heading}`);
  }
  const end = README.indexOf('\n## ', start + heading.length);
  return README.slice(start, end === -1 ? undefined : end);
}

/**
 * Whether the README still registers a capture target in `package.json`.
 *
 * The removed instruction added a temporary `screenshots:plan-579-series`
 * target to `package.json` and recorded that it was reverted. A plain mention
 * of the entry reading `package.json` scripts is allowed, so only a sentence
 * that also names a screenshots target other than the `screenshots:container`
 * entry counts. Soft line wraps are collapsed first, and both Chinese and
 * English sentence boundaries (including trailing closing punctuation) are
 * honoured so a neighbouring sentence cannot supply the other half of the
 * match. Full stops inside names such as `package.json` are not boundaries.
 */
function mentionsPackageJsonCaptureTarget(text: string): boolean {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[。！？!?])\s*|(?<=[.!?])["'”’)\]`*_]*\s+/)
    .some((sentence) => {
      if (!sentence.includes('package.json')) {
        return false;
      }
      // `screenshots:container` is the documented entry itself, never a target;
      // other names (including a hypothetical `screenshots:container-*`) are.
      return (sentence.match(/screenshots:[a-z0-9-]+/gi) ?? []).some(
        (target) => target.toLowerCase() !== 'screenshots:container',
      );
    });
}

describe('evidence/plan-579-series-ui container capture target', () => {
  it('accepts the repository-relative evidence script without a screenshots:* target', () => {
    expect(SCRIPTS).not.toHaveProperty('screenshots:plan-579-series');

    expect(
      parseContainerCaptureArgs([EVIDENCE_SCRIPT], {
        scripts: SCRIPTS,
        repoRoot: ROOT,
      }),
    ).toEqual({ target: EVIDENCE_SCRIPT, passthrough: [] });

    // `./` and repeated `/` normalize to the path the entry actually runs.
    expect(
      parseContainerCaptureArgs([`./${EVIDENCE_SCRIPT}`], {
        scripts: SCRIPTS,
        repoRoot: ROOT,
      }),
    ).toEqual({ target: EVIDENCE_SCRIPT, passthrough: [] });
  });

  it('declares desktop + mobile at DPR 1/2 and the script default preview port', () => {
    const declaration = resolveCaptureTargets(EVIDENCE_SCRIPT, [], {
      scripts: SCRIPTS,
      repoRoot: ROOT,
    });

    expect(declaration.script).toBe(EVIDENCE_SCRIPT);
    expect(declaration.targets).toEqual(['desktop', 'mobile']);
    expect(declaration.targets.map((target) => dprForCaptureTarget(target))).toEqual([
      1, 2,
    ]);
    expect(declaration.previewPort).toBe(4195);
  });

  it('keeps that declaration for evidence-mode passthrough arguments', () => {
    const declaration = resolveCaptureTargets(EVIDENCE_SCRIPT, ['--before'], {
      scripts: SCRIPTS,
      repoRoot: ROOT,
    });

    expect(declaration.targets).toEqual(['desktop', 'mobile']);
    expect(declaration.previewPort).toBe(4195);
  });
});

describe('evidence/plan-579-series-ui README uses the container entry', () => {
  it('documents the entry command for the capture and keeps the baseline setup', () => {
    const reproduction = section('## 复现');

    expect(reproduction).toContain(
      `npm run screenshots:container -- ${EVIDENCE_SCRIPT}`,
    );
    expect(reproduction).toContain('git archive dd80f3e7');
    expect(reproduction).toContain('npm run deps:worktree');
    // The capture is never documented as a host `node <script>` run.
    expect(README).not.toMatch(
      /(?:^|\s)node evidence\/plan-579-series-ui\/capture-series\.mjs/,
    );
  });

  it('records the recapture image digest and the container log path', () => {
    const environment = section('## 采集环境');

    expect(environment).toContain(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(environment).toContain(
      `test-results/capture-container/${captureTargetLogSlug(EVIDENCE_SCRIPT)}-`,
    );
    expect(environment).toContain('capture-env: source=container');
  });

  it('records the one differing file and its wall-clock cause instead of rewriting history', () => {
    const environment = section('## 采集环境');

    expect(environment).toContain('after-playing-1-1-desktop.png');
    expect(environment).toContain(
      '9414266690ef38493f14ba8c325c472f372b657bdb8272054ebdab857751f589',
    );
    expect(environment).toContain(
      '6d4d39363f2b374aefd9053673ed62f6ba926d597e47e8c38843aa4a33c8cf36',
    );
    expect(environment).toContain('Date.now()');
  });

  it('no longer instructs adding a package.json capture target', () => {
    expect(mentionsPackageJsonCaptureTarget(README)).toBe(false);
    expect(README).not.toContain('screenshots:plan-579-series');
    expect(README).not.toContain('撤销');

    // Both helper directions are pinned here: restoring the removed
    // instruction must fail, while a normal mention of the entry reading
    // `package.json` scripts (including the `screenshots:container` command)
    // must pass. `screenshots:*` is a placeholder, not a captured target, and
    // Chinese / English sentence boundaries plus the exact entry exclusion are
    // pinned so the match cannot leak across sentences or drop real targets.
    for (const [label, text, expected] of [
      [
        'removed instruction',
        '按评审要求，本子任务不改 `package.json` 与共享的 `tests/unit/capture-targets.test.ts`，因此脚本最终放在本目录（`capture-series.mjs`），当时的临时 `screenshots:plan-579-series` target 与契约测试登记已撤销；移动位置只改了导入路径与 `SCRIPT_NAME`，采样逻辑未变。',
        true,
      ],
      [
        'entry reads package.json scripts',
        '入口读取 `package.json` 的 `scripts`，再执行 `npm run screenshots:container -- <target>`。',
        false,
      ],
      [
        'screenshots:* placeholder',
        '入口读取 `package.json` 的 `scripts`，不依赖 `screenshots:*` target。',
        false,
      ],
      [
        'English sentence boundary',
        'The entry reads scripts from package.json. The capture target is screenshots:snake.',
        false,
      ],
      [
        'Chinese sentence boundary',
        '本子任务不改 `package.json`。临时 `screenshots:plan-579-series` target 已撤销。',
        false,
      ],
      [
        'closing punctuation before the next sentence',
        'Do not change `package.json`.** The capture target is `screenshots:snake`.',
        false,
      ],
      [
        'another screenshots target next to the entry',
        '`package.json` 的 scripts 同时声明 `screenshots:container` 与 `screenshots:container-web`。',
        true,
      ],
    ] as const) {
      expect(mentionsPackageJsonCaptureTarget(text), label).toBe(expected);
    }
  });
});
