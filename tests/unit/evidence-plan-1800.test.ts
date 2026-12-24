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
import { describe, expect, it, vi } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractAllEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the Snake two-player duel DOM view Before / After
 * evidence (Issue #1800/t1, PR #1801).
 *
 * Before is the task starting main `572d08f6`; After is the `origin/main`
 * squash merge `c104da91`, whose product tree is byte-identical to the
 * historical PR branch commit `f3ac3d99`. The historical commit is provenance
 * only: reproduction pins must stay reachable from `origin/main` (unknown
 * verdicts are skipped, unreachable ones fail), and the pinned archives are
 * re-extracted and digested when a full clone is available.
 *
 * The suite never runs a browser, build or container; the git-backed cases
 * only read archives in a temporary directory.
 */

// Explicit budget for the git-backed guard cases on a loaded host.
vi.setConfig({ testTimeout: 30_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1800';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BEFORE_COMMIT = '572d08f6c5c9194e4a825217bebf8131b41338a3';
const BEFORE_SHORT = '572d08f6';
const AFTER_COMMIT = 'c104da91a1fb663375e13304f5114549232b5882';
const AFTER_SHORT = 'c104da91';
/** Historical PR branch commit; same product tree, never a reproduction pin. */
const HISTORICAL_AFTER_COMMIT = 'f3ac3d9953c91eb46acb782cd41c0506d520c656';
const HISTORICAL_AFTER_SHORT = 'f3ac3d99';
const BEFORE_PRODUCT_TREE_SHA256 =
  '57e0967b3ee1b261ff9db725d6a8e385ba51b6171aed346a8f62d1f641e354b2';
const AFTER_PRODUCT_TREE_SHA256 =
  '958d06a4532e70162d8d5dbddd1eb31a31c808fbe1f265b76ba701aa3c9905cd';
const PRODUCT_FILE_COUNT = 171;
const BEFORE_VIEW_SHA256 =
  '05badd9794ffda644d0317a40b4a14da1b4a814853c37be9cddccfe61c2a5f0f';
const BEFORE_CSS_SHA256 =
  '5c2deb2a6464af0e4028544f9eb87f4ae3a193d8e0e5180c157169b3a169a08b';
const AFTER_VIEW_SHA256 =
  'fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e';
const AFTER_CSS_SHA256 =
  '1cc791957cf8ef68905c86637485728153b4d69f664d65cdebfce26b5c7d941c';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-1800/capture.mjs';
const PNG_SIGNATURE = '89504e470d0a1a0a';

interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
}

interface EntryState {
  readonly text: string;
  readonly display: string;
  readonly rect: Box;
  readonly visible: boolean;
}

interface HudState {
  readonly hidden: boolean;
  readonly display: string;
  readonly rect: Box;
  readonly visible: boolean;
  readonly player1Label: string;
  readonly player2Label: string;
  readonly player1Score: string;
  readonly player2Score: string;
  readonly pauseText: string;
}

interface ResultActionState {
  readonly text: string;
  readonly rect: Box;
  readonly visible: boolean;
}

interface ResultState {
  readonly hidden: boolean;
  readonly visible: boolean;
  readonly title: string;
  readonly playAgain: ResultActionState;
  readonly backToLobby: ResultActionState;
}

interface DuelState {
  readonly width: number;
  readonly height: number;
  readonly stepMs: number;
  readonly status: string;
  readonly winner: string | null;
  readonly player1: { readonly score: number; readonly alive: boolean };
  readonly player2: { readonly score: number; readonly alive: boolean };
  readonly food: { readonly x: number; readonly y: number };
}

interface StateProbe {
  readonly title: string;
  readonly h1: string;
  readonly gameStatus: string;
  readonly readyOverlay: { readonly hidden: boolean; readonly title: string };
  readonly entry: EntryState | null;
  readonly hud: HudState | null;
  readonly result: ResultState | null;
  readonly duel: DuelState | null;
  readonly single: {
    readonly status: string;
    readonly score: number;
    readonly snakeLength: number;
  };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly overflow: { readonly scrollWidth: number; readonly clientWidth: number };
}

interface CaptureRecord {
  readonly name: string;
  readonly phase: 'before' | 'after';
  readonly scene: 'ready' | 'duel-hud' | 'duel-result';
  readonly viewport: string;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly state: StateProbe;
  readonly assertions: Readonly<Record<string, boolean | number | string>>;
}

interface CaptureReport {
  readonly title: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly snakeViewSha256: string;
      readonly snakeCssSha256: string;
    };
    readonly after: {
      readonly commit: string;
      readonly snakeViewSha256: string;
      readonly snakeCssSha256: string;
    };
  };
  readonly captureCommand: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly seed: number;
  readonly page: string;
  readonly beforePort: number;
  readonly afterPort: number;
  readonly viewports: readonly string[];
  readonly records: readonly CaptureRecord[];
}

const EXPECTED_FILES = [
  'README.md',
  'after-duel-hud-1440x1000.png',
  'after-duel-result-1440x1000.png',
  'after-ready-1440x1000.png',
  'after-ready-320x640.png',
  'before-ready-1440x1000.png',
  'before-ready-320x640.png',
  'capture-report.json',
  'capture.mjs',
].sort();

const EXPECTED_SHOTS = [
  {
    file: 'before-ready-1440x1000.png',
    phase: 'before' as const,
    scene: 'ready' as const,
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 374344,
    sha256:
      'cc50ff9d8bb3bfe4fb2d2aa96e52f508fe2b07e36fd69c9aeab32aa29ce9bedd',
  },
  {
    file: 'before-ready-320x640.png',
    phase: 'before' as const,
    scene: 'ready' as const,
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 125817,
    sha256:
      '239cf0a45f3a5610d23419f751f19cf00a2542d43cd8900e16bcbbf6b03199fa',
  },
  {
    file: 'after-ready-1440x1000.png',
    phase: 'after' as const,
    scene: 'ready' as const,
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 378219,
    sha256:
      'af3d5448871bc9dacbb8e99bc21c3e8afdaa0da00c99c81c727eb52941189ea6',
  },
  {
    file: 'after-ready-320x640.png',
    phase: 'after' as const,
    scene: 'ready' as const,
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 125817,
    sha256:
      '239cf0a45f3a5610d23419f751f19cf00a2542d43cd8900e16bcbbf6b03199fa',
  },
  {
    file: 'after-duel-hud-1440x1000.png',
    phase: 'after' as const,
    scene: 'duel-hud' as const,
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 223624,
    sha256:
      'b6998fd5f816a8a97b33aebec2930cc4e254c8028dec4befc0228a95742617a9',
  },
  {
    file: 'after-duel-result-1440x1000.png',
    phase: 'after' as const,
    scene: 'duel-result' as const,
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 417982,
    sha256:
      'c1d979652dfb968f435c229ab073a3d31326cdcbcb61e2b15a4de7e659d2e4db',
  },
] as const;

const EXPECTED_ASSERTIONS: Readonly<
  Record<string, Readonly<Record<string, boolean | number | string>>>
> = {
  'before-ready-1440x1000.png': {
    entryPresent: false,
    entryVisible: false,
    noHorizontalOverflow: true,
    pageErrors: 0,
  },
  'before-ready-320x640.png': {
    entryPresent: false,
    entryVisible: false,
    noHorizontalOverflow: true,
    pageErrors: 0,
  },
  'after-ready-1440x1000.png': {
    entryPresent: true,
    entryVisible: true,
    noHorizontalOverflow: true,
    pageErrors: 0,
  },
  'after-ready-320x640.png': {
    entryPresent: true,
    entryVisible: false,
    noHorizontalOverflow: true,
    pageErrors: 0,
  },
  'after-duel-hud-1440x1000.png': {
    hudVisible: true,
    twoPlayers: true,
    pausedAtOpening: true,
    noHorizontalOverflow: true,
    pageErrors: 0,
  },
  'after-duel-result-1440x1000.png': {
    resultVisible: true,
    resultTitle: '玩家 1 胜',
    playAgainAtLeast44: true,
    backToLobbyAtLeast44: true,
    noHorizontalOverflow: true,
    pageErrors: 0,
  },
};

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function pngGeometry(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex')).toBe(PNG_SIGNATURE);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function recordFor(
  phase: 'before' | 'after',
  scene: 'ready' | 'duel-hud' | 'duel-result',
  viewport: string,
): CaptureRecord {
  const record = report.records.find(
    (entry) =>
      entry.phase === phase &&
      entry.scene === scene &&
      entry.viewport === viewport,
  );
  if (record === undefined) {
    throw new Error(`missing ${phase} ${scene} ${viewport} capture record`);
  }
  return record;
}

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };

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

/** True when `git archive` can expand the commit without a lazy fetch. */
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
 * Archive parity needs both pinned commits to be proven reachable from
 * `origin/main`, their objects present and `git archive` able to expand them
 * without a lazy fetch. Unknown verdicts (shallow clone, missing ref or
 * object) or a partial clone missing blobs skip this check instead of failing
 * on history the checkout cannot inspect; a real unreachable pin is reported
 * by the reachability guard below.
 */
const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  [BEFORE_COMMIT, AFTER_COMMIT].every(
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
    join(tmpdir(), `plan-1800-${commit.slice(0, 8)}-archive-`),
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

describe('evidence/plan-1800 inventory', () => {
  it('commits exactly the declared evidence files', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
  });

  it('keeps the capture script and README wired to the same capture command', () => {
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(
      "const SCRIPT_NAME = 'evidence/plan-1800/capture.mjs';",
    );
    expect(captureSource).toContain(CAPTURE_COMMAND.slice(CAPTURE_COMMAND.indexOf('evidence/')));
  });
});

describe('evidence/plan-1800 PNGs', () => {
  for (const shot of EXPECTED_SHOTS) {
    it(`${shot.file} matches its pinned dimensions, bytes and sha256`, () => {
      const buffer = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngGeometry(buffer)).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(buffer.length).toBe(shot.bytes);
      expect(sha256(buffer)).toBe(shot.sha256);

      const record = recordFor(shot.phase, shot.scene, shot.viewport);
      expect(record.name).toBe(shot.file);
      expect(record.viewportPixels).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(record.dpr).toBe(1);
      expect(record.png).toEqual({ width: shot.width, height: shot.height });
      expect(record.sha256).toBe(shot.sha256);
      expect(record.state.viewport).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(record.assertions).toEqual(EXPECTED_ASSERTIONS[shot.file]);

      expect(readme).toContain(shot.file);
      expect(readme).toContain(shot.sha256);
      expect(readme).toContain(`${shot.width}×${shot.height}`);
    });
  }

  it('README renders every image with a relative link inside the evidence directory', () => {
    for (const shot of EXPECTED_SHOTS) {
      expect(readme).toContain(`](${shot.file})`);
      expect(existsSync(join(EVIDENCE_DIR, shot.file))).toBe(true);
    }
  });
});

describe('evidence/plan-1800 report', () => {
  it('pins the Before main baseline and the main-reachable After squash commit', () => {
    expect(report.title).toBe(
      'Snake duel DOM view Before / After evidence (Issue #1800/t1)',
    );
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterCommit).not.toBe(HISTORICAL_AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_COMMIT);
    expect(report.provenance).toEqual({
      before: {
        commit: BEFORE_COMMIT,
        snakeViewSha256: BEFORE_VIEW_SHA256,
        snakeCssSha256: BEFORE_CSS_SHA256,
      },
      after: {
        commit: AFTER_COMMIT,
        snakeViewSha256: AFTER_VIEW_SHA256,
        snakeCssSha256: AFTER_CSS_SHA256,
      },
    });
    expect(captureSource).toContain(
      `const BEFORE_COMMIT = '${BEFORE_COMMIT}';`,
    );
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
    for (const hash of [
      BEFORE_VIEW_SHA256,
      BEFORE_CSS_SHA256,
      AFTER_VIEW_SHA256,
      AFTER_CSS_SHA256,
    ]) {
      expect(captureSource, `capture script pins ${hash}`).toContain(hash);
    }
    for (const text of [
      BEFORE_COMMIT,
      AFTER_COMMIT,
      BEFORE_SHORT,
      AFTER_SHORT,
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
      BEFORE_VIEW_SHA256,
      BEFORE_CSS_SHA256,
      AFTER_VIEW_SHA256,
      AFTER_CSS_SHA256,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(PRODUCT_FILE_COUNT),
    ]) {
      expect(readme, `README documents ${text}`).toContain(text);
    }
  });

  it('captures the same Snake duel scenes with the fixed environment', () => {
    expect(report.engine).toBe('chromium');
    expect(report.browserVersion).toBe('156.0.8078.80');
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.seed).toBe(37);
    expect(report.page).toBe('#/games/snake?debug=1&seed=37');
    expect(report.viewports).toEqual(['1440x1000', '320x640']);
    expect(report.beforePort).toBe(4821);
    expect(report.afterPort).toBe(4820);
    expect(report.records.map((record) => record.name)).toEqual(
      EXPECTED_SHOTS.map((shot) => shot.file),
    );
    expect(captureSource).toContain('const SEED = 37;');
    expect(captureSource).toContain(
      "const SNAKE_HASH = `#/games/snake?debug=1&seed=${SEED}`;",
    );
  });

  it('records the ready, duel HUD and duel result states asserted by the evidence', () => {
    const before1440 = recordFor('before', 'ready', '1440x1000');
    expect(before1440.state.entry).toBeNull();
    expect(before1440.state.hud).toBeNull();
    expect(before1440.state.result).toBeNull();
    expect(before1440.state.duel).toBeNull();
    expect(before1440.state.readyOverlay.hidden).toBe(false);
    expect(before1440.state.overflow.scrollWidth).toBeLessThanOrEqual(
      before1440.state.overflow.clientWidth,
    );

    const after1440 = recordFor('after', 'ready', '1440x1000');
    expect(after1440.state.entry).not.toBeNull();
    expect(after1440.state.entry?.text).toBe('双人对战');
    expect(after1440.state.entry?.display).toBe('flex');
    expect(after1440.state.entry?.visible).toBe(true);
    expect(after1440.state.entry?.rect.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(after1440.state.entry?.rect.top ?? -1).toBeGreaterThanOrEqual(0);
    expect(after1440.state.entry?.rect.bottom ?? Infinity).toBeLessThanOrEqual(
      1000,
    );
    expect(after1440.state.hud?.hidden).toBe(true);
    expect(after1440.state.result?.hidden).toBe(true);

    const after320 = recordFor('after', 'ready', '320x640');
    expect(after320.state.entry?.text).toBe('双人对战');
    expect(after320.state.entry?.display).toBe('none');
    expect(after320.state.entry?.visible).toBe(false);
    expect(after320.state.overflow.scrollWidth).toBeLessThanOrEqual(
      after320.state.overflow.clientWidth,
    );

    const hud = recordFor('after', 'duel-hud', '1440x1000');
    expect(hud.state.gameStatus).toBe('paused');
    expect(hud.state.readyOverlay.hidden).toBe(true);
    expect(hud.state.hud?.visible).toBe(true);
    expect(hud.state.hud?.player1Label).toBe('玩家 1');
    expect(hud.state.hud?.player2Label).toBe('玩家 2');
    expect(hud.state.hud?.player1Score).toBe('0');
    expect(hud.state.hud?.player2Score).toBe('0');
    expect(hud.state.hud?.pauseText).toBe('继续');
    expect(hud.state.duel?.status).toBe('running');
    expect(hud.state.duel?.width).toBe(20);
    expect(hud.state.duel?.height).toBe(20);
    expect(hud.state.duel?.stepMs).toBe(150);
    expect(hud.state.duel?.food).toEqual({ x: 6, y: 10 });

    const result = recordFor('after', 'duel-result', '1440x1000');
    expect(result.state.gameStatus).toBe('gameover');
    expect(result.state.result?.visible).toBe(true);
    expect(result.state.result?.title).toBe('玩家 1 胜');
    expect(result.state.result?.playAgain.text).toBe('再来一局');
    expect(result.state.result?.backToLobby.text).toBe('返回大厅');
    expect(result.state.result?.playAgain.visible).toBe(true);
    expect(result.state.result?.backToLobby.visible).toBe(true);
    expect(result.state.result?.playAgain.rect.height ?? 0).toBeGreaterThanOrEqual(
      44,
    );
    expect(result.state.result?.backToLobby.rect.height ?? 0).toBeGreaterThanOrEqual(
      44,
    );
    expect(result.state.hud?.player1Score).toBe('10');
    expect(result.state.hud?.player2Score).toBe('0');
    expect(result.state.duel?.status).toBe('over');
    expect(result.state.duel?.winner).toBe('player1');
  });
});

describe('evidence/plan-1800 reproduction pins', () => {
  it('keeps the README recipe on the fixed Before and After archives', () => {
    for (const recipe of [
      'mkdir -p .plan/plan-1800-before .plan/plan-1800-after',
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-1800-before`,
      `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1800-after`,
      'npm run deps:worktree',
      CAPTURE_COMMAND,
    ]) {
      expect(readme, `README recipe: ${recipe}`).toContain(recipe);
    }
    expect(readme).toContain('.plan/plan-1800-before');
    expect(readme).toContain('.plan/plan-1800-after');
  });

  it('keeps every README reproduction pin reachable and retires the historical pin', () => {
    const pins = extractAllEvidenceReproPins(readme);
    expect(pins).toEqual([
      { kind: 'git-archive', commit: BEFORE_COMMIT, short: BEFORE_SHORT },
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
    expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(report.afterCommit).not.toBe(HISTORICAL_AFTER_COMMIT);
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
  });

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
  });

  it('uses only immutable GitHub links in README and capture sources', () => {
    const urls = [...readme.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(
      (match) => match[1] ?? '',
    );
    for (const url of urls) {
      const match = /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//.exec(
        url,
      );
      expect(match, `unexpected GitHub URL ${url}`).not.toBeNull();
      const ref = match?.[1] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `non-immutable evidence ref ${ref} in ${url}`,
      ).toBe(true);
    }
    for (const text of [readme, captureSource]) {
      expect(text).not.toContain('blob/agent/');
      expect(text).not.toContain(`blob/${HISTORICAL_AFTER_COMMIT}`);
      expect(text).not.toContain(`blob/${HISTORICAL_AFTER_SHORT}`);
    }
  });
});

describe('evidence/plan-1800 product tree parity', () => {
  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'rebuilds both pinned product trees and matches the historical After tree',
    () => {
      for (const [
        lane,
        commit,
        expectedSha256,
        expectedViewSha256,
        expectedCssSha256,
      ] of [
        [
          'before',
          BEFORE_COMMIT,
          BEFORE_PRODUCT_TREE_SHA256,
          BEFORE_VIEW_SHA256,
          BEFORE_CSS_SHA256,
        ],
        [
          'after',
          AFTER_COMMIT,
          AFTER_PRODUCT_TREE_SHA256,
          AFTER_VIEW_SHA256,
          AFTER_CSS_SHA256,
        ],
      ] as const) {
        const root = extractArchive(commit);
        try {
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} archived product tree`).toBe(
            expectedSha256,
          );
          expect(
            Object.keys(tree.files),
            `${lane} archived product file count`,
          ).toHaveLength(PRODUCT_FILE_COUNT);
          expect(
            sha256(
              readFileSync(join(root, 'src/games/snake/snake-view.ts')),
            ),
            `${lane} archived snake-view.ts sha256`,
          ).toBe(expectedViewSha256);
          expect(
            sha256(readFileSync(join(root, 'src/games/snake/snake.css'))),
            `${lane} archived snake.css sha256`,
          ).toBe(expectedCssSha256);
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
