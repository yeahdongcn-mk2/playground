import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractAllEvidenceReproPins,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the Tetris hub card controls Before / After evidence
 * (Issue #1822 t1). It pins the evidence inventory, PNG geometry, byte counts
 * and sha256s, the pinned Before / After commits and source provenance, the
 * README recapture instructions and immutable Markdown links, the report
 * assertions that make the copy change falsifiable, and the read-only source
 * index appended to docs/screenshots/README.md.
 *
 * Before is the task starting main baseline; After is the `origin/main` squash
 * merge whose product tree is byte-identical to the historical PR branch
 * commit. The historical commit is provenance only: reproduction pins must stay
 * reachable from `origin/main` (unknown verdicts are skipped, unreachable ones
 * fail), and the pinned archives are re-extracted and digested when a full
 * clone is available.
 *
 * The suite reads committed text and PNG bytes and, when the local clone has
 * the pinned commits, archives them into temporary directories. It never
 * launches a browser, build or capture container.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1822';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const SCREENSHOTS_DIR = join(ROOT, 'docs', 'screenshots');

const BASELINE_COMMIT = 'cc2bd9e90da9578d7a02f84bc80d9543cc86f069';
const BASELINE_SHORT = 'cc2bd9e9';
const AFTER_COMMIT = '9ab21db3f685c8bcf4d15fe7ed01607940bb081f';
const AFTER_SHORT = '9ab21db3';
/** Historical PR branch commit; same product tree, never a reproduction pin. */
const HISTORICAL_AFTER_COMMIT = '820733e056e133eb4f53fa4218b34d5aeae5161b';
const HISTORICAL_AFTER_SHORT = '820733e0';
const BEFORE_INDEX_SHA256 =
  '6a8456aadd7d66014d70d64f4e405f7c21378b861ad6dc5fc6e44238d43cc45c';
const AFTER_INDEX_SHA256 =
  '75c36e6421a5db019d0b1e2b0a87047b87475e7df3d03d6dac003bccdd27e559';
const BEFORE_PRODUCT_TREE_SHA256 =
  '033f2bed926989160e0ce9ce86ee7ef3909d08530a96a4960b2704f00f030d92';
const AFTER_PRODUCT_TREE_SHA256 =
  'df4937ed32c0ead965a0a84092677c0116c45685c81a68a2128dfb23960cd1b8';
const PRODUCT_FILE_COUNT = 176;
const PIN_TEST_TIMEOUT_MS = 60_000;
const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-1822/capture.mjs';
const OLD_CONTROLS =
  '方向键 / WASD 移动旋转 · 空格硬降 · P 暂停 · R 重开 · 触屏方向与硬降按钮';
const DUEL_CONTROLS =
  '双人同屏（桌面键盘）：玩家 1 方向键 + 空格 / 玩家 2 WASD + Enter，P / Esc 暂停 / 继续，R 重开';
const NEW_CONTROLS = `${OLD_CONTROLS} · ${DUEL_CONTROLS}`;
const INDEX_HEADING =
  '## 俄罗斯方块大厅卡片 controls 文案 Before/After 来源（Issue #1822 / 子任务 t1）';

interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
}

interface CaptureRecord {
  readonly name: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly state: {
    readonly cardHref: string | null;
    readonly cardGenre: string;
    readonly cardText: string;
    readonly cardRect: Box | null;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly overflow: { readonly scrollWidth: number; readonly clientWidth: number };
  };
  readonly assertions: Readonly<Record<string, boolean | number>>;
}

interface CaptureReport {
  readonly title: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: { readonly commit: string; readonly indexSha256: string };
    readonly after: { readonly commit: string; readonly indexSha256: string };
  };
  readonly captureCommand: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly page: string;
  readonly cardTopOffset: number;
  readonly viewports: readonly {
    readonly kind: string;
    readonly name: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly expectedCardGenre: { readonly before: string; readonly after: string };
  readonly records: readonly CaptureRecord[];
}

const EXPECTED_FILES = [
  'README.md',
  'after-hub-tetris-card-desktop-1440x1000.png',
  'before-hub-tetris-card-desktop-1440x1000.png',
  'capture-report.json',
  'capture.mjs',
];

const EXPECTED_SHOTS = [
  {
    file: 'before-hub-tetris-card-desktop-1440x1000.png',
    phase: 'before' as const,
    bytes: 517940,
    sha256:
      '883962074c1e8d4a0846c7fffee7e7a521e240660d3179344d40f5a104ff5901',
  },
  {
    file: 'after-hub-tetris-card-desktop-1440x1000.png',
    phase: 'after' as const,
    bytes: 531852,
    sha256:
      'cb0b161073799f8266f75bbc5730e01d8fbc41d648f02b6df54031a096275eff',
  },
];

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotsReadme = readFileSync(SCREENSHOTS_README_PATH, 'utf8');

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function pngGeometry(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function recordFor(phase: 'before' | 'after'): CaptureRecord {
  const record = report.records.find((entry) => entry.phase === phase);
  if (record === undefined) {
    throw new Error(`missing ${phase} capture record`);
  }
  return record;
}

function sectionBody(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}\n`);
  expect(start, `docs/screenshots/README.md missing heading ${heading}`).toBeGreaterThanOrEqual(0);
  const from = start + 1 + heading.length + 1;
  const next = text.indexOf('\n## ', from);
  return text.slice(from, next === -1 ? text.length : next);
}

function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

function archiveIsLocal(commit: string): boolean {
  if (!gitSucceeds(['cat-file', '-e', `${commit}^{commit}`])) {
    return false;
  }
  return (
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

/**
 * The pinned Before and After commits are both on `origin/main`, so a full
 * clone of main can expand and digest them. A shallow clone or a container
 * without git metadata reports them as unknown and skips the archive cases.
 */
const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  [BASELINE_COMMIT, AFTER_COMMIT].every(
    (commit) =>
      checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
      archiveIsLocal(commit),
  );

/**
 * The historical PR branch commit is not on `origin/main`, so a fresh clone
 * usually lacks it. When its object is present (for example in this worktree),
 * the suite proves the squash merge has the same product tree; otherwise the
 * digest equality stays a documented provenance fact.
 */
const HISTORICAL_ARCHIVE_AVAILABLE =
  process.platform !== 'win32' && archiveIsLocal(HISTORICAL_AFTER_COMMIT);

function extractArchive(commit: string): string {
  const root = mkdtempSync(
    join(tmpdir(), `plan-1822-${commit.slice(0, 8)}-archive-`),
  );
  const extracted = spawnSync(
    'sh',
    ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120_000,
      env: GIT_ENV,
    },
  );
  expect(
    extracted.status,
    `git archive ${commit} failed: ${extracted.stderr ?? ''}`,
  ).toBe(0);
  return root;
}

describe('evidence/plan-1822 inventory', () => {
  it('commits exactly the declared evidence files', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
  });

  it('keeps the capture script and README wired to the same capture command', () => {
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(
      "const SCRIPT_NAME = 'evidence/plan-1822/capture.mjs';",
    );
  });
});

describe('evidence/plan-1822 PNGs', () => {
  for (const shot of EXPECTED_SHOTS) {
    it(`${shot.file} matches its pinned dimensions, bytes and sha256`, () => {
      const buffer = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngGeometry(buffer)).toEqual({ width: 1440, height: 1000 });
      expect(buffer.length).toBe(shot.bytes);
      expect(sha256(buffer)).toBe(shot.sha256);

      const record = recordFor(shot.phase);
      expect(record.name).toBe(shot.file);
      expect(record.viewport).toBe('desktop-1440x1000');
      expect(record.dpr).toBe(1);
      expect(record.png).toEqual({ width: 1440, height: 1000 });
      expect(record.sha256).toBe(shot.sha256);

      expect(readme).toContain(shot.file);
      expect(readme).toContain(shot.sha256);
      expect(readme).toContain(String(shot.bytes));
    });
  }

  it('README renders both images with relative links inside the evidence directory', () => {
    for (const shot of EXPECTED_SHOTS) {
      expect(readme).toContain(`](${shot.file})`);
      expect(existsSync(join(EVIDENCE_DIR, shot.file))).toBe(true);
    }
  });

  it('does not copy the evidence PNGs into docs/screenshots', () => {
    const screenshots = readdirSync(SCREENSHOTS_DIR);
    for (const shot of EXPECTED_SHOTS) {
      expect(screenshots).not.toContain(shot.file);
      expect(existsSync(join(SCREENSHOTS_DIR, shot.file))).toBe(false);
    }
    expect(screenshotsReadme).not.toContain(
      'before-hub-tetris-card-desktop-1440x1000.png',
    );
    expect(screenshotsReadme).not.toContain(
      'after-hub-tetris-card-desktop-1440x1000.png',
    );
  });
});

describe('evidence/plan-1822 report', () => {
  it('pins the Before main baseline and the main-reachable After squash commit', () => {
    expect(report.baselineCommit).toBe(BASELINE_COMMIT);
    expect(report.baselineShort).toBe(BASELINE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterCommit).not.toBe(HISTORICAL_AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.provenance.before).toEqual({
      commit: BASELINE_COMMIT,
      indexSha256: BEFORE_INDEX_SHA256,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_COMMIT,
      indexSha256: AFTER_INDEX_SHA256,
    });
    expect(captureSource).toContain(BASELINE_COMMIT);
    expect(captureSource).toContain(AFTER_COMMIT);
    expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(captureSource).toContain(BEFORE_INDEX_SHA256);
    expect(captureSource).toContain(AFTER_INDEX_SHA256);
    for (const text of [
      BASELINE_COMMIT,
      BASELINE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
      BEFORE_INDEX_SHA256,
      AFTER_INDEX_SHA256,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(PRODUCT_FILE_COUNT),
    ]) {
      expect(readme, `README documents ${text}`).toContain(text);
    }
  });

  it('captures the same hub card scene with one desktop viewport', () => {
    expect(report.page).toBe('#/');
    expect(report.cardTopOffset).toBe(96);
    expect(report.engine).toBe('chromium');
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.viewports).toEqual([
      {
        kind: 'desktop',
        name: 'desktop-1440x1000',
        width: 1440,
        height: 1000,
      },
    ]);
    expect(report.records.map((record) => record.phase)).toEqual([
      'before',
      'after',
    ]);
    expect(captureSource).toContain('[data-testid="game-card-tetris"]');
    expect(captureSource).not.toContain('[data-testid="game-card-snake"]');
    expect(captureSource).not.toContain('[data-testid="game-card-2048"]');
  });

  it('records the old controls copy before and the full new copy after', () => {
    expect(report.expectedCardGenre).toEqual({
      before: `街机 · 益智 · ${OLD_CONTROLS}`,
      after: `街机 · 益智 · ${NEW_CONTROLS}`,
    });

    const before = recordFor('before');
    const after = recordFor('after');
    expect(before.state.cardHref).toBe('#/games/tetris');
    expect(after.state.cardHref).toBe('#/games/tetris');
    expect(before.state.cardGenre).toBe(`街机 · 益智 · ${OLD_CONTROLS}`);
    expect(after.state.cardGenre).toBe(`街机 · 益智 · ${NEW_CONTROLS}`);
    expect(before.state.cardText).not.toContain('双人同屏');
    expect(before.state.cardText).not.toContain('玩家 2 WASD');
    for (const copy of [
      '方向键 / WASD 移动旋转',
      '空格硬降 · P 暂停 · R 重开',
      '触屏方向与硬降按钮',
      DUEL_CONTROLS,
    ]) {
      expect(after.state.cardText).toContain(copy);
    }
    expect(readme).toContain(OLD_CONTROLS);
    expect(readme).toContain(DUEL_CONTROLS);
  });

  it('records visible in-viewport cards with no overflow or page errors', () => {
    for (const phase of ['before', 'after'] as const) {
      const record = recordFor(phase);
      const rect = record.state.cardRect;
      expect(rect, `${phase} cardRect`).not.toBeNull();
      expect(rect?.width ?? 0).toBeGreaterThan(0);
      expect(rect?.height ?? 0).toBeGreaterThan(0);
      expect(rect?.top ?? -1).toBeGreaterThanOrEqual(0);
      expect(rect?.bottom ?? Infinity).toBeLessThanOrEqual(1001);
      expect(record.state.viewport).toEqual({ width: 1440, height: 1000 });
      expect(record.state.overflow.scrollWidth).toBeLessThanOrEqual(
        record.state.overflow.clientWidth,
      );
      expect(record.assertions).toMatchObject({
        cardVisible: true,
        cardFullyInViewport: true,
        noHorizontalOverflow: true,
        pageErrors: 0,
      });
      expect(record.assertions[phase === 'before' ? 'controlsBefore' : 'controlsAfter']).toBe(
        true,
      );
    }
  });
});

describe('evidence/plan-1822 immutable links', () => {
  it('uses only main or commit SHA GitHub links in the README', () => {
    const urls = [...readme.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(
      (match) => match[1] ?? '',
    );
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      const match =
        /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//.exec(
          url,
        );
      expect(match, `unexpected GitHub URL ${url}`).not.toBeNull();
      const ref = match?.[1] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `non-immutable evidence ref ${ref} in ${url}`,
      ).toBe(true);
    }
    expect(readme).not.toContain('blob/agent/');
    expect(captureSource).not.toContain('blob/agent/');
  });

  it('pins README source links to the recorded Before and main-reachable After commits', () => {
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${BASELINE_COMMIT}/src/games/tetris/index.ts`,
    );
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/games/tetris/index.ts`,
    );
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/app/hub.ts`,
    );
    for (const text of [readme, captureSource]) {
      expect(text).not.toContain(`blob/${HISTORICAL_AFTER_COMMIT}`);
      expect(text).not.toContain(`blob/${HISTORICAL_AFTER_SHORT}`);
    }
  });
});

describe('evidence/plan-1822 reproduction pins', () => {
  it('keeps the README recipe on the fixed Before and After archives', () => {
    for (const recipe of [
      'rm -rf .plan/plan-1822-before .plan/plan-1822-after',
      'mkdir -p .plan/plan-1822-before .plan/plan-1822-after',
      `git archive ${BASELINE_COMMIT} | tar -x -C .plan/plan-1822-before`,
      `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1822-after`,
      'npm run deps:worktree',
      CAPTURE_COMMAND,
    ]) {
      expect(readme, `README recipe: ${recipe}`).toContain(recipe);
    }
    expect(readme).toContain('.plan/plan-1822-before');
    expect(readme).toContain('.plan/plan-1822-after');
  });

  it('keeps every README reproduction pin reachable and retires the historical pin', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins).toEqual([
      { commit: BASELINE_COMMIT, short: BASELINE_SHORT },
      { commit: AFTER_COMMIT, short: AFTER_SHORT },
    ]);
    const allPins = extractAllEvidenceReproPins(readme);
    expect(allPins).toEqual([
      { kind: 'git-archive', commit: BASELINE_COMMIT, short: BASELINE_SHORT },
      { kind: 'git-archive', commit: AFTER_COMMIT, short: AFTER_SHORT },
    ]);
    for (const historical of [
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
    ]) {
      expect(readme).not.toContain(`git archive ${historical}`);
      expect(readme).not.toContain(`--after-commit ${historical}`);
      expect(readme).not.toContain(`--after-commit=${historical}`);
    }
    // The historical commit stays only as a provenance note in the README.
    expect(readme).toContain(HISTORICAL_AFTER_COMMIT);
    expect(readme).toContain(HISTORICAL_AFTER_SHORT);
    expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(captureSource).not.toContain(HISTORICAL_AFTER_SHORT);
    expect(JSON.stringify(report)).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(JSON.stringify(report)).not.toContain(HISTORICAL_AFTER_SHORT);
    expect(
      checkEvidenceReproPin(AFTER_COMMIT, { root: ROOT }).status,
      `README After pin ${AFTER_COMMIT}`,
    ).not.toBe('unreachable');
    // `unknown` (shallow / missing history) is skipped; an unreachable pin
    // throws inside the helper and fails this guard.
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    const refs = [
      ...readme.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
      ),
    ].map((match) => match[1] ?? '');
    for (const ref of new Set(refs)) {
      if (ref === 'main') {
        continue;
      }
      expect(
        checkEvidenceReproPin(ref, { root: ROOT }).status,
        `README link commit ${ref}`,
      ).not.toBe('unreachable');
    }
  }, PIN_TEST_TIMEOUT_MS);

  it('skips unknown verdicts but rejects a provably unreachable pin', () => {
    const unknown = assertEvidenceReproPinsReachable([AFTER_COMMIT], {
      root: ROOT,
      baseRef: 'refs/heads/does-not-exist',
    });
    expect(unknown.checked).toHaveLength(0);
    expect(unknown.skipped).toHaveLength(1);
    expect(unknown.skipped[0]?.status).toBe('unknown');

    const historical = checkEvidenceReproPin(HISTORICAL_AFTER_COMMIT, {
      root: ROOT,
    });
    if (historical.status === 'unreachable') {
      expect(() =>
        assertEvidenceReproPinsReachable([HISTORICAL_AFTER_COMMIT], {
          root: ROOT,
        }),
      ).toThrow(/is not reachable from origin\/main/);
    } else {
      expect(historical.status).toBe('unknown');
    }
  }, PIN_TEST_TIMEOUT_MS);
});

describe('evidence/plan-1822 product tree parity', () => {
  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'rebuilds both pinned product trees from origin/main and matches the historical After tree',
    () => {
      for (const [lane, commit, expectedTreeSha, expectedIndexSha] of [
        [
          'before',
          BASELINE_COMMIT,
          BEFORE_PRODUCT_TREE_SHA256,
          BEFORE_INDEX_SHA256,
        ],
        [
          'after',
          AFTER_COMMIT,
          AFTER_PRODUCT_TREE_SHA256,
          AFTER_INDEX_SHA256,
        ],
      ] as const) {
        const root = extractArchive(commit);
        try {
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} archived product tree`).toBe(
            expectedTreeSha,
          );
          expect(
            Object.keys(tree.files),
            `${lane} archived product file count`,
          ).toHaveLength(PRODUCT_FILE_COUNT);
          expect(
            sha256(
              readFileSync(join(root, 'src/games/tetris/index.ts')),
            ),
            `${lane} archived tetris/index.ts sha256`,
          ).toBe(expectedIndexSha);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }

      if (HISTORICAL_ARCHIVE_AVAILABLE) {
        const root = extractArchive(HISTORICAL_AFTER_COMMIT);
        try {
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, 'historical After archived product tree').toBe(
            AFTER_PRODUCT_TREE_SHA256,
          );
          expect(
            Object.keys(tree.files),
            'historical After archived product file count',
          ).toHaveLength(PRODUCT_FILE_COUNT);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );
});

describe('docs/screenshots/README.md Issue #1822 source index', () => {
  const body = sectionBody(screenshotsReadme, INDEX_HEADING);

  it('registers the evidence directory without copying PNGs', () => {
    expect(body).toContain(
      'https://github.com/yeahdongcn-mk2/playground/blob/main/evidence/plan-1822/README.md',
    );
    expect(body).toContain('../../evidence/plan-1822/README.md');
    expect(body).toContain('**2 张 PNG**');
    expect(body).toContain('不复制 PNG 进 `docs/screenshots/`');
    expect(body).toContain(CAPTURE_COMMAND);
    expect(body).toContain('tests/unit/evidence-plan-1822.test.ts');
  });

  it('pins the index After commit and source links to main-reachable 9ab21db3', () => {
    expect(body, 'docs 索引应包含 main 可达的 After 完整提交').toContain(
      AFTER_COMMIT,
    );
    expect(body, 'docs 索引应包含 After 短提交').toContain(AFTER_SHORT);
    expect(body, 'docs 索引应链接 Before tetris/index.ts').toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${BASELINE_COMMIT}/src/games/tetris/index.ts`,
    );
    expect(body, 'docs 索引应链接 After tetris/index.ts').toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/games/tetris/index.ts`,
    );
    expect(body, 'docs 索引应链接 After src/app/hub.ts').toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/app/hub.ts`,
    );
    expect(body, 'docs 索引应保留历史提交作为 provenance 说明').toContain(
      HISTORICAL_AFTER_COMMIT,
    );
    expect(body, 'docs 索引应保留历史短提交作为 provenance 说明').toContain(
      HISTORICAL_AFTER_SHORT,
    );
    // The index section has no git archive / --after-commit recipe, so the new
    // pins are prose + immutable links; the historical commit must never leak
    // into a reproduction command or blob link.
    for (const historical of [
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
    ]) {
      expect(
        body,
        `docs 索引不能把历史提交 ${historical} 写成 git archive pin`,
      ).not.toContain(`git archive ${historical}`);
      expect(
        body,
        `docs 索引不能把历史提交 ${historical} 写成 --after-commit pin`,
      ).not.toContain(`--after-commit ${historical}`);
      expect(
        body,
        `docs 索引不能把历史提交 ${historical} 写成 --after-commit pin`,
      ).not.toContain(`--after-commit=${historical}`);
      expect(
        body,
        `docs 索引不能把历史提交 ${historical} 写成源码固定链接`,
      ).not.toContain(`blob/${historical}/`);
    }
    const docsPins = extractEvidenceReproPins(body);
    expect(
      docsPins.map((pin) => pin.commit),
      'docs 索引不能把历史 pin 820733e0 作为归档 pin',
    ).not.toContain(HISTORICAL_AFTER_SHORT);
    expect(
      docsPins.map((pin) => pin.commit),
      'docs 索引不能把历史 pin 820733e0 作为归档 pin',
    ).not.toContain(HISTORICAL_AFTER_COMMIT);
    const summary = assertEvidenceReproPinsReachable(docsPins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(
      docsPins.length,
    );
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    const afterVerdict = checkEvidenceReproPin(AFTER_COMMIT, { root: ROOT });
    expect(
      afterVerdict.status,
      `docs 索引的 After pin ${AFTER_COMMIT}`,
    ).not.toBe('unreachable');
  }, 60_000);

  it('uses only main or commit SHA GitHub links in its section', () => {
    const urls = [...body.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(
      (match) => match[1] ?? '',
    );
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      const match =
        /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//.exec(
          url,
        );
      expect(match, `unexpected GitHub URL ${url}`).not.toBeNull();
      const ref = match?.[1] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `non-immutable index ref ${ref} in ${url}`,
      ).toBe(true);
    }
  });

  it('keeps the existing Issue #1821 index section alongside it', () => {
    expect(screenshotsReadme).toContain(
      '## 俄罗斯方块双人视图 Before/After 来源（Issue #1821 / 子任务 t2）',
    );
    expect(screenshotsReadme).toContain(
      'npm run screenshots:container -- evidence/plan-1821/capture.mjs',
    );
    expect(
      existsSync(join(ROOT, 'tests', 'unit', 'evidence-plan-1821.test.ts')),
    ).toBe(true);
  });
});
