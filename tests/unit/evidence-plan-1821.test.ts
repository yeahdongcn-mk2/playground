import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { MANIFEST_CAPTURE_ATTEMPTS } from '../../scripts/lib/capture-runtime.mjs';
import { PLAN_1570_CAPTURE_ENVIRONMENT } from '../../scripts/lib/plan-1570-shared.mjs';
import { digestProductTreeFiles } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  parsePrEvidenceLinks,
  validatePrEvidenceLinks,
} from '../../scripts/lib/pr-evidence-links.mjs';

/**
 * Structural guard for the Tetris two-player (duel) Before / After evidence
 * (Issue #1821 / subtask t2).
 *
 * The six PNGs are produced by `evidence/plan-1821/capture.mjs` inside the
 * fixed Playwright container from two git-archive product trees. Before is
 * the fixed baseline b1883c98 (before #1836, with no duel modules and no
 * `tetris-duel-start` entry, duel HUD or settlement layer); After is the final
 * product tree 9c65177b (desktop `tetris-duel-start`, two boards with both
 * players' labels and scores, the garbage row sent to player 2 in progress,
 * and the「玩家 1 胜」settlement layer). This suite never launches the real
 * capture browser or a container: it re-reads the committed bytes, exercises
 * the capture module's real defaults against fake browser/page/DOM doubles, and
 * fails when the file list, PNG sizes, byte counts, sha256 values, report
 * provenance, capture-script pins, the README Before / After groups or
 * immutable links drift, or when the superseded plan-1838 evidence is still
 * present.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1821';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const BEFORE_MANIFEST_PATH = join(EVIDENCE_DIR, 'before-product-tree.json');
const AFTER_MANIFEST_PATH = join(EVIDENCE_DIR, 'after-product-tree.json');
const SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const ISSUE = 1821;
const SUBTASK = 't2';
const BEFORE_COMMIT = 'b1883c982ffe52b93d087fa48c1b5eb57a013f84';
const BEFORE_SHORT = 'b1883c98';
const AFTER_COMMIT = '9c65177b6a26c4c1b54fccd2e3e6f16c955c4263';
const AFTER_SHORT = '9c65177b';
const BEFORE_PRODUCT_TREE_SHA256 =
  'f2a41757785c6f6bd9196ee63d3fad1ab0123f58e766cc232327dc6d117023aa';
const AFTER_PRODUCT_TREE_SHA256 =
  '033f2bed926989160e0ce9ce86ee7ef3909d08530a96a4960b2704f00f030d92';
const BEFORE_FILE_COUNT = 171;
const AFTER_FILE_COUNT = 176;
const DUEL_PROGRESS_ALT_SHA256 =
  '9bc760fc20935c61c03c6fee25d6e7c3e441f159f4b29f8fde1f82fb13a97453';
const BEFORE_ROOT = '.plan/plan-1821-before';
const AFTER_ROOT = '.plan/plan-1821-after';
const PREVIEW_PORT = 4842;
const FIXED_CLOCK = '2026-12-24T12:00:00Z';
const SEED = 37;
const TETRIS_HASH = `#/games/tetris?debug=1&seed=${String(SEED)}`;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const GITHUB_BLOB_BASE = 'https://github.com/yeahdongcn-mk2/playground/blob/';
const SCREENSHOTS_INDEX_HEADING =
  '## 俄罗斯方块双人视图 Before/After 来源（Issue #1821 / 子任务 t2）';
const EVIDENCE_README_LINK_PATH = 'evidence/plan-1821/README.md';
const SOURCE_FILES = [
  'src/games/tetris/tetris-view.ts',
  'src/games/tetris/tetris.css',
  'src/games/tetris/duel.ts',
  'src/games/tetris/duel-scene.ts',
  'src/games/tetris/duel-view-contract.ts',
  'src/games/tetris/duel-view-copy.ts',
];
const CHANGED_SOURCE_FILES = [
  'src/games/tetris/tetris-view.ts',
  'src/games/tetris/tetris.css',
];
const ADDED_SOURCE_FILES = [
  'src/games/tetris/duel.ts',
  'src/games/tetris/duel-scene.ts',
  'src/games/tetris/duel-view-contract.ts',
  'src/games/tetris/duel-view-copy.ts',
];
const SOURCE_HASHES: Readonly<
  Record<string, { readonly before: string | null; readonly after: string }>
> = {
  'src/games/tetris/tetris-view.ts': {
    before: 'ae817e36cd89683d1c1518ff98853fe48857cc7b89b89eea2e14b75d045671ae',
    after: '1635a85ed64bb0e5acc94674a2ef1724e5c6c66fdbee140fb7d2a9134a9e502d',
  },
  'src/games/tetris/tetris.css': {
    before: '20b00674f47646155ce84a68fc9bb12c91d14f26b6c1f9b436ba6048e8e60d05',
    after: '0ae67d2b01df2790b57dd37a1c37f403dc6cc43a5fca41ea582aa4705580e9f1',
  },
  'src/games/tetris/duel.ts': {
    before: null,
    after: 'fd3ce0f01ecd2dbe61c52636534855f3902fa87110acc689674314e96a964d2d',
  },
  'src/games/tetris/duel-scene.ts': {
    before: null,
    after: '3d960970470926471609fdfc7558eac539c5bb4daa2bbeb63d3d825899be67d0',
  },
  'src/games/tetris/duel-view-contract.ts': {
    before: null,
    after: 'f00244c00b60e79a58bb9782a3c5fd726ba0f60481b98aa82720db0605cc5196',
  },
  'src/games/tetris/duel-view-copy.ts': {
    before: null,
    after: 'bdad245c71e26477605cb8312e41554eeb8b566c4e2bc09a12766b0871dd72c4',
  },
};

type Phase = 'before' | 'after';
type ViewportName = '1440x1000' | '320x640';
type SceneName = 'ready' | 'duel-progress' | 'duel-result';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scene: SceneName;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  { file: 'before-ready-1440x1000.png', phase: 'before', scene: 'ready', viewport: '1440x1000', width: 1440, height: 1000, bytes: 318837, sha256: 'd3a15b781bf7e973cb23e9d2ac45b7f059acbcf7c8dc637a8a011d50fa22e08a' },
  { file: 'before-ready-320x640.png', phase: 'before', scene: 'ready', viewport: '320x640', width: 320, height: 640, bytes: 131876, sha256: '04302ebdc2db721994e5efeb19bdb886b7d8f016ba131c5e6c0b04e13d57a2ef' },
  { file: 'after-ready-1440x1000.png', phase: 'after', scene: 'ready', viewport: '1440x1000', width: 1440, height: 1000, bytes: 323566, sha256: '82550ed3308c0d48f5a961648c796df0c3dbe21ee80ca6b8aa76ff5ee4210082' },
  { file: 'after-ready-320x640.png', phase: 'after', scene: 'ready', viewport: '320x640', width: 320, height: 640, bytes: 131876, sha256: '04302ebdc2db721994e5efeb19bdb886b7d8f016ba131c5e6c0b04e13d57a2ef' },
  { file: 'after-duel-progress-1440x1000.png', phase: 'after', scene: 'duel-progress', viewport: '1440x1000', width: 1440, height: 1000, bytes: 240980, sha256: '2498d6a2da08695aa3e9799092607a7b4d88cf43ec2f6db0bf358a97a36f3179' },
  { file: 'after-duel-result-1440x1000.png', phase: 'after', scene: 'duel-result', viewport: '1440x1000', width: 1440, height: 1000, bytes: 419235, sha256: '4b3a3122864d25ce730c2a4b4df524737de67ee137ba630166b88fcaa6979738' },
];

const EXPECTED_FILES = [
  'README.md',
  'capture.mjs',
  'capture-report.json',
  'before-product-tree.json',
  'after-product-tree.json',
  ...SHOTS.map((shot) => shot.file),
].sort();

interface Rect {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
}

interface ActionProbe {
  readonly text: string | null;
  readonly rect: Rect | null;
  readonly visible: boolean;
}

interface EntryProbe {
  readonly hidden: boolean;
  readonly text: string | null;
  readonly display: string | null;
  readonly visible: boolean;
  readonly rect: Rect | null;
}

interface HudProbe {
  readonly hidden: boolean;
  readonly display: string | null;
  readonly visible: boolean;
  readonly rect: Rect | null;
  readonly player1Label: string | null;
  readonly player2Label: string | null;
  readonly player1Score: string | null;
  readonly player2Score: string | null;
  readonly player1Lines: string | null;
  readonly player2Lines: string | null;
  readonly player1Next: string | null;
  readonly player2Next: string | null;
  readonly pauseText: string | null;
  readonly restartText: string | null;
  readonly pause: ActionProbe | null;
  readonly restart: ActionProbe | null;
}

interface ResultProbe {
  readonly hidden: boolean;
  readonly visible: boolean;
  readonly title: string | null;
  readonly playAgain: ActionProbe | null;
  readonly backToLobby: ActionProbe | null;
}

interface DuelPlayerProbe {
  readonly score: number;
  readonly lines: number;
  readonly level: number;
  readonly alive: boolean;
  readonly next: string;
  readonly activeType: string | null;
  readonly pendingGarbage: number;
  readonly garbageRows: number;
  readonly garbageCells: number;
  readonly board: readonly string[];
}

interface DuelProbe {
  readonly width: number;
  readonly height: number;
  readonly status: string;
  readonly winner: string | null;
  readonly player1: DuelPlayerProbe;
  readonly player2: DuelPlayerProbe;
}

interface Probe {
  readonly title: string;
  readonly hash: string;
  readonly gameStatus: string | null;
  readonly readyOverlay: {
    readonly hidden: boolean | null;
    readonly visible: boolean;
    readonly kicker: string | null;
    readonly title: string | null;
  };
  readonly entry: EntryProbe | null;
  readonly hud: HudProbe | null;
  readonly result: ResultProbe | null;
  readonly duel: DuelProbe | null;
  readonly single: {
    readonly status: string;
    readonly score: number;
    readonly lines: number;
    readonly level: number;
  } | null;
  readonly storageKeys: readonly string[];
  readonly runSavePresent: boolean;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly scrollHeight: number;
    readonly clientHeight: number;
  };
  readonly environment: {
    readonly dark: boolean;
    readonly reducedMotion: boolean;
    readonly locale: string;
    readonly timezone: string;
  };
}

interface CaptureRow {
  readonly fileName: string;
  readonly file: string;
  readonly phase: Phase;
  readonly scene: SceneName;
  readonly viewport: ViewportName;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly fullPage: boolean;
  readonly advanceMs?: number;
  readonly keys?: readonly string[];
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly probe: Probe;
  readonly assertions: readonly string[];
}

interface Provenance {
  readonly root: string;
  readonly commit: string;
  readonly short: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly manifest: string;
  readonly sources: Readonly<Record<string, string | null>>;
}

interface ScenarioReport {
  readonly scene: SceneName;
  readonly name: string;
  readonly url: string;
  readonly phases: readonly Phase[];
  readonly viewports: readonly ViewportName[];
  readonly advanceMs?: number;
  readonly keys?: readonly string[];
  readonly steps: readonly string[];
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: { readonly before: Provenance; readonly after: Provenance };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: string;
    readonly platform: string;
    readonly expectedPlatform: string;
    readonly imageRepository: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly browserVersion: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly clock: string;
  readonly seed: number;
  readonly page: string;
  readonly viewports: readonly {
    readonly name: ViewportName;
    readonly width: number;
    readonly height: number;
    readonly dpr: number;
    readonly fullPage: boolean;
  }[];
  readonly scenarios: readonly ScenarioReport[];
  readonly captures: readonly CaptureRow[];
  readonly assertions: Readonly<Record<string, readonly string[]>>;
  readonly rasterVariants: Readonly<Record<string, readonly string[]>>;
}

interface ProductTreeManifest {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly files: Readonly<Record<string, string>>;
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const beforeManifest = JSON.parse(
  readFileSync(BEFORE_MANIFEST_PATH, 'utf8'),
) as ProductTreeManifest;
const afterManifest = JSON.parse(
  readFileSync(AFTER_MANIFEST_PATH, 'utf8'),
) as ProductTreeManifest;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotsReadme = readFileSync(SCREENSHOTS_README_PATH, 'utf8');

function pngSize(bytes: Buffer): { readonly width: number; readonly height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function rowFor(shot: Shot): CaptureRow {
  const row = report.captures.find(
    (candidate) =>
      candidate.phase === shot.phase &&
      candidate.scene === shot.scene &&
      candidate.viewport === shot.viewport,
  );
  if (row === undefined) {
    throw new Error(`missing capture row: ${shot.phase} ${shot.scene} ${shot.viewport}`);
  }
  return row;
}

function shotFor(file: string): Shot {
  const shot = SHOTS.find((candidate) => candidate.file === file);
  if (shot === undefined) {
    throw new Error(`missing shot definition: ${file}`);
  }
  return shot;
}

function functionSource(name: string): string {
  const start = captureSource.indexOf(`async function ${name}(`);
  if (start < 0) {
    throw new Error(`missing capture function: ${name}`);
  }
  const end = captureSource.indexOf('\n}\n', start);
  return captureSource.slice(start, end === -1 ? undefined : end + 3);
}

function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

function markdownCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function tableRowCells(
  text: string,
  matches: (line: string) => boolean,
  label: string,
): string[] {
  const rows = text
    .split(/\r?\n/)
    .filter((line) => line.trim().startsWith('|') && matches(line));
  expect(rows, `${label}: expected exactly one table row`).toHaveLength(1);
  return markdownCells(rows[0] ?? '');
}

function plainCell(cell: string | undefined): string {
  return (cell ?? '').replace(/`/g, '');
}

function rowLabel(row: CaptureRow): string {
  if (row.scene === 'ready') {
    return `${row.phase} ready ${row.viewport}`;
  }
  return `${row.phase} ${row.scene} ${row.viewport}`;
}

function inViewport(rectangle: Rect | null, viewport: Probe['viewport']): boolean {
  return (
    rectangle !== null &&
    rectangle.top >= 0 &&
    rectangle.left >= 0 &&
    rectangle.right <= viewport.width + 0.5 &&
    rectangle.bottom <= viewport.height + 0.5
  );
}

const screenshotSection = section(screenshotsReadme, SCREENSHOTS_INDEX_HEADING);


type DuelScene = 'progress' | 'result';

interface DuelBox {
  readonly top: number;
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

class DuelDomElement {
  hidden: boolean;
  status: string | null = null;
  textContent: string;
  readonly box: DuelBox;
  clicks = 0;
  onClick: (() => void) | null;

  constructor({
    hidden = false,
    textContent = '',
    width = 200,
    height = 48,
    onClick = null,
  }: {
    readonly hidden?: boolean;
    readonly textContent?: string;
    readonly width?: number;
    readonly height?: number;
    readonly onClick?: (() => void) | null;
  } = {}) {
    this.hidden = hidden;
    this.textContent = textContent;
    this.onClick = onClick;
    this.box = {
      top: 100,
      left: 100,
      right: 100 + width,
      bottom: 100 + height,
      width,
      height,
    };
  }

  hasAttribute(name: string): boolean {
    return name === 'hidden' ? this.hidden : false;
  }

  getAttribute(name: string): string | null {
    return name === 'data-status' ? this.status : null;
  }

  getBoundingClientRect(): DuelBox {
    return this.box;
  }

  get dataset(): { readonly status: string } {
    return { status: this.status ?? '' };
  }

  click(): void {
    if (this.hidden) {
      throw new Error('cannot click a hidden element');
    }
    this.clicks += 1;
    this.onClick?.();
  }
}

interface DuelDom {
  readonly document: Record<string, unknown>;
  readonly window: Record<string, unknown>;
  readonly navigator: Record<string, unknown>;
  readonly elements: {
    readonly start: DuelDomElement;
    readonly resultTitle: DuelDomElement;
    readonly playAgain: DuelDomElement;
    readonly backToLobby: DuelDomElement;
  };
  reset(): void;
  state(): 'ready' | 'progress' | 'result';
}

function createDuelDom(scene: DuelScene, hash: string): DuelDom {
  let state: 'ready' | 'progress' | 'result' = 'ready';
  const root = new DuelDomElement();
  root.status = 'ready';
  const overlay = new DuelDomElement();
  const start = new DuelDomElement({ width: 160 });
  const hud = new DuelDomElement({ hidden: true });
  const duelOverlay = new DuelDomElement({ hidden: true });
  const resultTitle = new DuelDomElement({ textContent: '玩家 1 胜' });
  const playAgain = new DuelDomElement({ textContent: '再来一局', width: 120 });
  const backToLobby = new DuelDomElement({ textContent: '返回大厅', width: 120 });
  const player1Score = new DuelDomElement({ textContent: '0' });
  const player2Score = new DuelDomElement({ textContent: '0' });
  const player1Lines = new DuelDomElement({ textContent: '0' });
  const player2Lines = new DuelDomElement({ textContent: '0' });
  const player1Next = new DuelDomElement({ textContent: 'T' });
  const player2Next = new DuelDomElement({ textContent: 'Z' });
  const setHud = (score1: string, lines1: string) => {
    player1Score.textContent = score1;
    player2Score.textContent = '0';
    player1Lines.textContent = lines1;
    player2Lines.textContent = '0';
    player1Next.textContent = 'T';
    player2Next.textContent = 'Z';
  };
  start.onClick = () => {
    state = scene;
    start.hidden = true;
    overlay.hidden = true;
    root.status = scene === 'result' ? 'gameover' : 'running';
    hud.hidden = false;
    setHud(scene === 'progress' ? '300' : '0', scene === 'progress' ? '2' : '0');
    if (scene === 'result') {
      duelOverlay.hidden = false;
    }
  };
  // Each simulated fresh page gets a fresh ready DOM; click counts stay
  // cumulative so tests can assert how many replay samples ran.
  const reset = () => {
    state = 'ready';
    root.status = 'ready';
    overlay.hidden = false;
    start.hidden = false;
    hud.hidden = true;
    duelOverlay.hidden = true;
    setHud('0', '0');
  };
  const byTestId = new Map<string, DuelDomElement | null>([
    ['tetris-game', root],
    ['overlay', overlay],
    ['overlay-kicker', new DuelDomElement({ textContent: '准备开始' })],
    ['overlay-title', new DuelDomElement({ textContent: '俄罗斯方块' })],
    ['tetris-duel-start', start],
    ['duel-hud', hud],
    ['duel-overlay', duelOverlay],
    ['tetris-duel-result-title', resultTitle],
    ['duel-play-again', playAgain],
    ['duel-back-to-lobby', backToLobby],
    ['duel-player1-label', new DuelDomElement({ textContent: '玩家 1' })],
    ['duel-player2-label', new DuelDomElement({ textContent: '玩家 2' })],
    ['duel-player1-score', player1Score],
    ['duel-player2-score', player2Score],
    ['duel-player1-lines', player1Lines],
    ['duel-player2-lines', player2Lines],
    ['duel-player1-next', player1Next],
    ['duel-player2-next', player2Next],
    ['duel-pause', new DuelDomElement({ textContent: '暂停' })],
    ['duel-restart', new DuelDomElement({ textContent: '重开' })],
  ]);
  const board = (garbage: boolean) =>
    Array.from({ length: 20 }, (_, y) =>
      Array.from({ length: 10 }, (_, x) =>
        garbage && y === 19 && x < 9 ? 'garbage' : null,
      ),
    );
  const player = ({
    garbage,
    score,
    lines,
    alive,
    next,
  }: {
    readonly garbage: boolean;
    readonly score: number;
    readonly lines: number;
    readonly alive: boolean;
    readonly next: string;
  }) => ({
    score,
    lines,
    level: 1,
    alive,
    next,
    active: { type: 'O' },
    pendingGarbage: 0,
    board: board(garbage),
  });
  const duelState = () => {
    if (state === 'result') {
      return {
        width: 10,
        height: 20,
        status: 'over',
        winner: 'player1',
        player1: player({
          garbage: false,
          score: 0,
          lines: 0,
          alive: true,
          next: 'T',
        }),
        player2: player({
          garbage: false,
          score: 0,
          lines: 0,
          alive: false,
          next: 'Z',
        }),
      };
    }
    const progress = state === 'progress';
    return {
      width: 10,
      height: 20,
      status: state === 'ready' ? 'ready' : 'running',
      winner: null,
      player1: player({
        garbage: false,
        score: progress ? 300 : 0,
        lines: progress ? 2 : 0,
        alive: true,
        next: 'T',
      }),
      player2: player({
        garbage: progress,
        score: 0,
        lines: 0,
        alive: true,
        next: 'Z',
      }),
    };
  };
  const document = {
    title: 'Playground',
    querySelector: (selector: string) => {
      const match = /^\[data-testid="([^"]+)"\]$/.exec(selector);
      return match === null ? null : (byTestId.get(match[1] ?? '') ?? null);
    },
    documentElement: {
      scrollWidth: 1440,
      clientWidth: 1440,
      scrollHeight: 1000,
      clientHeight: 1000,
    },
    fonts: { ready: Promise.resolve() },
  };
  const window = {
    location: { hash },
    innerWidth: 1440,
    innerHeight: 1000,
    localStorage: { length: 0, key: () => null },
    __playground: { getDuelState: duelState, getState: () => null },
    matchMedia: () => ({ matches: true }),
  };
  return {
    document,
    window,
    navigator: { language: 'zh-CN' },
    elements: { start, resultTitle, playAgain, backToLobby },
    reset,
    state: () => state,
  };
}

interface DuelPageDouble {
  readonly page: Page;
  readonly context: { readonly close: ReturnType<typeof vi.fn> };
  readonly clock: {
    readonly install: ReturnType<typeof vi.fn>;
    readonly pauseAt: ReturnType<typeof vi.fn>;
    readonly runFor: ReturnType<typeof vi.fn>;
  };
  readonly goto: ReturnType<typeof vi.fn>;
  readonly waitForSelector: ReturnType<typeof vi.fn>;
  readonly waitForFunction: ReturnType<typeof vi.fn>;
  readonly evaluate: ReturnType<typeof vi.fn>;
  readonly press: ReturnType<typeof vi.fn>;
  readonly screenshot: ReturnType<typeof vi.fn>;
  readonly on: ReturnType<typeof vi.fn>;
}

function createDuelPageDouble(
  context: { readonly close: ReturnType<typeof vi.fn> },
  dom: DuelDom,
  screenshots: Buffer[],
): DuelPageDouble {
  const clock = {
    install: vi.fn(async () => {}),
    pauseAt: vi.fn(async () => {}),
    runFor: vi.fn(async () => {}),
  };
  const goto = vi.fn(async (url: string) => {
    const fragment = url.indexOf('#');
    dom.window.location = {
      hash: fragment === -1 ? '' : url.slice(fragment),
    };
  });
  const waitForSelector = vi.fn(async () => {});
  const waitForFunction = vi.fn(
    async (callback: (arg?: unknown) => unknown, arg?: unknown) => {
      const ready = await callback(arg);
      if (!ready) {
        throw new Error('fake waitForFunction did not become truthy');
      }
    },
  );
  const evaluate = vi.fn(
    async (callback: (arg?: unknown) => unknown, arg?: unknown) =>
      await callback(arg),
  );
  const press = vi.fn(async () => {});
  const screenshot = vi.fn(async () => screenshots.shift() ?? Buffer.alloc(0));
  const on = vi.fn(async () => {});
  const page = {
    context: () => context,
    on,
    clock,
    goto,
    waitForSelector,
    waitForFunction,
    evaluate,
    keyboard: { press },
    viewportSize: () => ({ width: 1440, height: 1000 }),
    screenshot,
  } as unknown as Page;
  return {
    page,
    context,
    clock,
    goto,
    waitForSelector,
    waitForFunction,
    evaluate,
    press,
    screenshot,
    on,
  };
}

interface DuelContextDouble {
  readonly options: Record<string, unknown>;
  readonly context: {
    readonly close: ReturnType<typeof vi.fn>;
    readonly newPage: ReturnType<typeof vi.fn>;
  };
  page?: DuelPageDouble;
}

function createDuelBrowserDouble(
  dom: DuelDom,
  screenshots: Buffer[],
): {
  readonly browser: {
    readonly version: () => string;
    readonly newContext: ReturnType<typeof vi.fn>;
  };
  readonly contexts: DuelContextDouble[];
} {
  const contexts: DuelContextDouble[] = [];
  const browser = {
    version: () => '156.0.8078.80',
    newContext: vi.fn(async (options: Record<string, unknown>) => {
      const context: DuelContextDouble['context'] = {
        close: vi.fn(async () => {}),
        newPage: vi.fn(),
      };
      const entry: DuelContextDouble = { options, context };
      context.newPage.mockImplementation(async () => {
        dom.reset();
        const double = createDuelPageDouble(context, dom, screenshots);
        entry.page = double;
        return double.page;
      });
      contexts.push(entry);
      return context;
    }),
  };
  return { browser, contexts };
}

function installDuelDom(dom: DuelDom): void {
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('navigator', dom.navigator);
  vi.stubGlobal('HTMLElement', DuelDomElement);
  vi.stubGlobal('getComputedStyle', () => ({ display: 'block' }));
}

function snapshotEvidenceDirectory(): Record<string, string> {
  return Object.fromEntries(
    readdirSync(EVIDENCE_DIR)
      .sort()
      .map((file) => {
        const path = join(EVIDENCE_DIR, file);
        const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
        return [file, `${String(statSync(path).mtimeMs)}:${digest}`] as const;
      }),
  );
}

describe('evidence/plan-1821 Tetris duel evidence guard', () => {
  it('commits README, capture script, report, both manifests and exactly 6 PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence directory file list').toEqual(
      EXPECTED_FILES,
    );
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
    expect(SHOTS).toHaveLength(6);
    expect(new Set(SHOTS.map((shot) => shot.file)).size).toBe(6);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.png')),
      'PNG count',
    ).toHaveLength(6);
    expect(
      readdirSync(EVIDENCE_DIR)
        .filter((file) => file.endsWith('.json'))
        .sort(),
    ).toEqual(
      ['after-product-tree.json', 'before-product-tree.json', 'capture-report.json'].sort(),
    );
  });

  it('keeps every committed PNG at the recorded size with the recorded sha256', () => {
    expect(report.captures, 'capture row count').toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngSize(bytes), `${shot.file} IHDR size`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(bytes.length, `${shot.file} byte size`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      const row = rowFor(shot);
      expect(row.file).toBe(`${EVIDENCE_RELATIVE}/${shot.file}`);
      expect(row.fileName).toBe(shot.file);
      expect(row.phase).toBe(shot.phase);
      expect(row.scene).toBe(shot.scene);
      expect(row.viewport).toBe(shot.viewport);
      expect(row.width).toBe(shot.width);
      expect(row.height).toBe(shot.height);
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.dpr).toBe(1);
      expect(row.fullPage).toBe(false);
      expect(row.viewportPixels).toEqual({
        width: shot.viewport === '1440x1000' ? 1440 : 320,
        height: shot.viewport === '1440x1000' ? 1000 : 640,
      });
      if (shot.scene === 'duel-progress') {
        expect(row.advanceMs).toBe(50);
        expect(row.keys).toEqual(['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Space']);
      } else if (shot.scene === 'duel-result') {
        expect(row.advanceMs).toBe(50);
        expect(row.keys).toBeUndefined();
      } else {
        expect(row.advanceMs).toBeUndefined();
        expect(row.keys).toBeUndefined();
      }
    }
    expect(
      report.captures.map((row) => row.fileName).sort(),
      'capture rows match the committed PNG file set',
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
  });

  it('resamples the duel screenshots from fresh pages without overwriting evidence on a miss', async () => {
    const progress = shotFor('after-duel-progress-1440x1000.png');
    const result = shotFor('after-duel-result-1440x1000.png');
    const progressBytes = readFileSync(join(EVIDENCE_DIR, progress.file));
    expect(createHash('sha256').update(progressBytes).digest('hex')).toBe(
      progress.sha256,
    );

    // The resampler delegates to the shared fresh-page helper, which pins the
    // committed sha256 values plus the documented byte-stable equivalent
    // variant, and replays each scene on an independent fresh context / page,
    // writing only canonical bytes to the temporary capture directory and
    // keeping committed evidence on an equivalent hit.
    expect(captureSource).toContain('captureManifestedScreenshot,');
    expect(captureSource).toContain('MANIFEST_CAPTURE_ATTEMPTS,');
    expect(captureSource).toContain(
      `const DUEL_PROGRESS_SHA256 =\n  '${progress.sha256}';`,
    );
    expect(captureSource).toContain(
      `const DUEL_PROGRESS_EQUIVALENT_SHA256S = Object.freeze([\n  '${DUEL_PROGRESS_ALT_SHA256}',\n]);`,
    );
    expect(captureSource).toContain(
      `const DUEL_RESULT_SHA256 =\n  '${result.sha256}';`,
    );
    expect(captureSource).toContain(
      'const DUEL_RESULT_EQUIVALENT_SHA256S = Object.freeze([]);',
    );
    expect(report.rasterVariants).toEqual({
      'after-duel-progress-1440x1000.png': [progress.sha256, DUEL_PROGRESS_ALT_SHA256],
      'after-duel-result-1440x1000.png': [result.sha256],
    });
    const resampler = functionSource('resampleDuelScreenshot');
    expect(captureSource).toContain('export async function resampleDuelScreenshot(');
    expect(resampler).toContain('return await captureManifestedScreenshot({');
    expect(resampler).toContain('name: fileName,');
    expect(resampler).toContain('expectedSha256,');
    expect(resampler).toContain('attempts: MANIFEST_CAPTURE_ATTEMPTS,');
    expect(resampler).toContain('equivalentSha256s,');
    expect(resampler).toContain('missHint: DUEL_MISS_HINT,');
    expect(captureSource).toContain('const DUEL_MISS_HINT =');
    expect(resampler).toContain('openPage = () => openFreshDuelPage(browser),');
    expect(resampler).toContain('preparePage = async (page) => {');
    expect(resampler).toContain('prepare: preparePage,');
    expect(resampler).toContain('closePage: (page) => page.context().close(),');
    expect(resampler).toContain('write: writeScreenshot,');
    expect(resampler).toContain('captureScreenshot(page, fileName, {');
    expect(resampler).toContain('outputDir: TEMP_PATH,');
    expect(resampler).toContain('capturedBytes: bytes,');
    expect(resampler).not.toContain('outputDir: EVIDENCE_DIR,');
    expect(resampler).not.toContain('outputDir: EVIDENCE_PATH,');
    // The local attempt loop, screenshot, sha256 comparison, equivalent branch
    // and context close belong to the shared helper now.
    expect(resampler).not.toContain('for (let attempt');
    expect(resampler).not.toContain('actualSha256');
    expect(resampler).not.toContain('equivalents.has');
    expect(resampler).not.toContain('sha256(');
    expect(resampler).not.toContain('page.screenshot(');
    expect(resampler).not.toContain('await page.context().close();');
    expect(resampler).not.toContain('allowNewBytes');
    expect(resampler).not.toContain('--allow-new-bytes');
    expect(resampler).not.toContain('EVIDENCE_PATH');
    expect(resampler).not.toContain('writeReportAtomically');
    expect(captureSource).not.toContain('allowNewBytes');
    expect(captureSource).not.toContain('--allow-new-bytes');
    expect(functionSource('captureProgress')).toContain(
      'expectedSha256: DUEL_PROGRESS_SHA256,',
    );
    expect(functionSource('captureProgress')).toContain(
      'equivalentSha256s: DUEL_PROGRESS_EQUIVALENT_SHA256S,',
    );
    expect(functionSource('captureProgress')).toContain(
      'readDuelCaptureBytes(fileName, DUEL_PROGRESS_SHA256)',
    );
    expect(functionSource('captureProgress')).not.toContain('outputDir');
    expect(functionSource('captureResult')).toContain(
      'expectedSha256: DUEL_RESULT_SHA256,',
    );
    expect(functionSource('captureResult')).toContain(
      'readDuelCaptureBytes(fileName, DUEL_RESULT_SHA256)',
    );
    expect(functionSource('captureResult')).not.toContain('outputDir');
    const mainSource = functionSource('main');
    const afterCaptureIndex = mainSource.indexOf(
      "await capturePhase(\n      browser,\n      'after',",
    );
    expect(afterCaptureIndex).toBeGreaterThanOrEqual(0);
    expect(
      mainSource.indexOf('const sampled = join(TEMP_PATH, row.fileName);'),
    ).toBeGreaterThan(afterCaptureIndex);
    expect(
      mainSource.indexOf('if (existsSync(sampled)) {'),
    ).toBeGreaterThan(afterCaptureIndex);
    expect(
      mainSource.indexOf(
        'renameSync(sampled, join(EVIDENCE_PATH, row.fileName));',
      ),
    ).toBeGreaterThan(afterCaptureIndex);
    expect(
      mainSource.indexOf(
        'writeReportIfChanged(join(EVIDENCE_PATH, REPORT_NAME), report);',
      ),
    ).toBeGreaterThan(afterCaptureIndex);
    expect(mainSource).toContain('rasterVariants: {');
    expect(mainSource).toContain("'after-duel-progress-1440x1000.png': [");
    expect(mainSource).toContain('...DUEL_PROGRESS_EQUIVALENT_SHA256S,');
    expect(mainSource).toContain('...DUEL_RESULT_EQUIVALENT_SHA256S,');

    const evidenceBefore = snapshotEvidenceDirectory();
    // Exercise the script's real TEMP_PATH write target, then clean it up.
    const tempDir = join(ROOT, '.plan', 'plan-1821-captures');
    const tempPath = join(tempDir, progress.file);
    const captureModuleUrl = pathToFileURL(SCRIPT_PATH).href;
    const { resampleDuelScreenshot, readDuelCaptureBytes } = (await import(
      captureModuleUrl
    )) as {
      resampleDuelScreenshot: (
        browser: unknown,
        origin: string,
        options: {
          readonly fileName: string;
          readonly expectedSha256: string;
          readonly hash: string;
          readonly replay: (page: Page) => Promise<void>;
          readonly equivalentSha256s?: readonly string[];
        },
        deps: {
          readonly openPage: () => Promise<Page>;
          readonly preparePage: (page: Page) => Promise<{
            readonly probe: unknown;
            readonly errors: unknown;
          }>;
          readonly writeScreenshot?: (page: Page, bytes: Buffer) => Promise<void>;
        },
      ) => Promise<{ readonly probe: unknown; readonly errors: unknown }>;
      readDuelCaptureBytes: (fileName: string, expectedSha256: string) => Buffer;
    };
    const fakePage = (
      screenshot: () => Buffer,
      contexts: Array<{ readonly close: ReturnType<typeof vi.fn> }>,
    ): Page => {
      const close = vi.fn(async () => {});
      const context = { close };
      contexts.push(context);
      return {
        context: () => context,
        screenshot: vi.fn(async () => screenshot()),
        viewportSize: () => ({ width: 1440, height: 1000 }),
      } as unknown as Page;
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      rmSync(tempPath, { force: true });
      const wrongBytes = Buffer.from('transient raster variant');
      const missContexts: Array<{ readonly close: ReturnType<typeof vi.fn> }> = [];
      const missPrepare = vi.fn(async () => ({
        probe: { gameStatus: 'running' },
        errors: { console: [], pageErrors: [] },
      }));
      await expect(
        resampleDuelScreenshot(
          {},
          'http://127.0.0.1:4838',
          {
            fileName: progress.file,
            expectedSha256: progress.sha256,
            hash: '#/games/tetris?debug=1&seed=37',
            replay: async () => {},
          },
          {
            openPage: async () => fakePage(() => wrongBytes, missContexts),
            preparePage: missPrepare,
          },
        ),
      ).rejects.toThrow(
        /\bdid not reproduce the recorded after-duel-progress-1440x1000\.png sha256 [0-9a-f]{64} in 20 fresh pages .*Nothing was written\. Re-run when the host load drops;/,
      );
      expect(missPrepare).toHaveBeenCalledTimes(MANIFEST_CAPTURE_ATTEMPTS);
      expect(missContexts).toHaveLength(MANIFEST_CAPTURE_ATTEMPTS);
      for (const context of missContexts) {
        expect(context.close).toHaveBeenCalledTimes(1);
      }
      expect(existsSync(tempPath)).toBe(false);
      expect(snapshotEvidenceDirectory()).toEqual(evidenceBefore);

      // A later fresh page that reproduces the committed bytes is the only
      // sample written, and the script's own write path still targets the
      // temporary directory instead of the evidence directory.
      let samples = 0;
      const matchContexts: Array<{ readonly close: ReturnType<typeof vi.fn> }> = [];
      const matchPrepare = vi.fn(async () => ({
        probe: { gameStatus: 'running' },
        errors: { console: [], pageErrors: [] },
      }));
      const sample = await resampleDuelScreenshot(
        {},
        'http://127.0.0.1:4838',
        {
          fileName: progress.file,
          expectedSha256: progress.sha256,
          hash: '#/games/tetris?debug=1&seed=37',
          replay: async () => {},
        },
        {
          openPage: async () => {
            samples += 1;
            return fakePage(
              () => (samples === 1 ? wrongBytes : progressBytes),
              matchContexts,
            );
          },
          preparePage: matchPrepare,
        },
      );
      expect(samples).toBe(2);
      expect(sample).toEqual({
        probe: { gameStatus: 'running' },
        errors: { console: [], pageErrors: [] },
      });
      expect(matchPrepare).toHaveBeenCalledTimes(2);
      expect(matchContexts).toHaveLength(2);
      for (const context of matchContexts) {
        expect(context.close).toHaveBeenCalledTimes(1);
      }
      expect(existsSync(tempPath)).toBe(true);
      expect(readFileSync(tempPath).equals(progressBytes)).toBe(true);
      expect(snapshotEvidenceDirectory()).toEqual(evidenceBefore);

      // An accepted byte-stable equivalent variant is a valid sample but does
      // not replace the committed canonical PNG: the writer is skipped, the
      // temporary file is absent, and the canonical bytes stay untouched.
      rmSync(tempPath, { force: true });
      const equivalentBytes = Buffer.from('byte-stable equivalent raster');
      const equivalentSha256 = createHash('sha256')
        .update(equivalentBytes)
        .digest('hex');
      const equivalentContexts: Array<{ readonly close: ReturnType<typeof vi.fn> }> = [];
      const equivalentWrite = vi.fn(async () => {});
      const equivalentSample = await resampleDuelScreenshot(
        {},
        'http://127.0.0.1:4842',
        {
          fileName: progress.file,
          expectedSha256: progress.sha256,
          equivalentSha256s: [equivalentSha256],
          hash: '#/games/tetris?debug=1&seed=37',
          replay: async () => {},
        },
        {
          openPage: async () =>
            fakePage(() => equivalentBytes, equivalentContexts),
          preparePage: async () => ({
            probe: { gameStatus: 'running' },
            errors: { console: [], pageErrors: [] },
          }),
          writeScreenshot: equivalentWrite,
        },
      );
      expect(equivalentSample).toEqual({
        probe: { gameStatus: 'running' },
        errors: { console: [], pageErrors: [] },
      });
      expect(equivalentContexts).toHaveLength(1);
      expect(equivalentContexts[0]?.close).toHaveBeenCalledTimes(1);
      expect(equivalentWrite).not.toHaveBeenCalled();
      expect(existsSync(tempPath)).toBe(false);
      expect(snapshotEvidenceDirectory()).toEqual(evidenceBefore);
      expect(
        readDuelCaptureBytes(progress.file, progress.sha256).equals(progressBytes),
      ).toBe(true);
    } finally {
      warn.mockRestore();
      log.mockRestore();
      rmSync(tempPath, { force: true });
      if (existsSync(tempDir) && readdirSync(tempDir).length === 0) {
        rmdirSync(tempDir);
      }
    }
  });

  it('drives the real default resampler through fresh contexts, clock prep, progress replay, probe and canonical write', async () => {
    const progress = shotFor('after-duel-progress-1440x1000.png');
    const progressBytes = readFileSync(join(EVIDENCE_DIR, progress.file));
    const dom = createDuelDom('progress', TETRIS_HASH);
    const wrongBytes = Buffer.from('transient raster variant');
    const { browser, contexts } = createDuelBrowserDouble(dom, [
      wrongBytes,
      progressBytes,
    ]);
    const captureModule = (await import(pathToFileURL(SCRIPT_PATH).href)) as unknown as {
      resampleDuelScreenshot: (
        browser: unknown,
        origin: string,
        options: {
          readonly fileName: string;
          readonly expectedSha256: string;
          readonly equivalentSha256s?: readonly string[];
          readonly hash: string;
          readonly replay: (page: Page) => Promise<void>;
        },
      ) => Promise<{ readonly probe: Probe; readonly errors: string[] }>;
      readDuelCaptureBytes: (fileName: string, expectedSha256: string) => Buffer;
      replayProgressDuelScene: (page: Page) => Promise<void>;
    };
    const tempDir = join(ROOT, '.plan', 'plan-1821-captures');
    const tempPath = join(tempDir, progress.file);
    const before = snapshotEvidenceDirectory();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      vi.stubEnv('CAPTURE_CONTAINER', '');
      installDuelDom(dom);
      rmSync(tempPath, { force: true });
      const sample = await captureModule.resampleDuelScreenshot(
        browser,
        'http://127.0.0.1:4842',
        {
          fileName: progress.file,
          expectedSha256: progress.sha256,
          equivalentSha256s:
            report.rasterVariants['after-duel-progress-1440x1000.png']?.slice(1) ?? [],
          hash: TETRIS_HASH,
          replay: captureModule.replayProgressDuelScene,
        },
      );

      expect(contexts).toHaveLength(2);
      for (const created of contexts) {
        expect(created.options).toEqual({
          viewport: { width: 1440, height: 1000 },
          deviceScaleFactor: 1,
          colorScheme: 'dark',
          reducedMotion: 'reduce',
          locale: 'zh-CN',
          timezoneId: 'UTC',
        });
        expect(created.context.newPage).toHaveBeenCalledTimes(1);
        expect(created.context.close).toHaveBeenCalledTimes(1);
      }
      expect(contexts[0]?.page).not.toBe(contexts[1]?.page);
      const page = contexts[1]?.page;
      if (page === undefined) {
        throw new Error('the second fresh context did not create a page');
      }
      expect(page.clock.install).toHaveBeenCalledWith({ time: new Date(FIXED_CLOCK) });
      expect(page.clock.pauseAt).toHaveBeenCalledWith(
        new Date(Date.parse(FIXED_CLOCK) + 10 * 60 * 1000),
      );
      expect(page.goto).toHaveBeenCalledWith(
        `http://127.0.0.1:4842/${TETRIS_HASH}`,
        { waitUntil: 'networkidle' },
      );
      expect(page.waitForSelector).toHaveBeenNthCalledWith(
        1,
        '[data-testid="tetris-duel-start"]',
        { timeout: 20_000 },
      );
      expect(page.waitForSelector).toHaveBeenNthCalledWith(
        2,
        '[data-testid="overlay"]:not([hidden])',
        { timeout: 20_000 },
      );
      expect(page.waitForFunction).toHaveBeenCalledTimes(1);
      expect(
        page.evaluate.mock.calls.some(
          (call) => (call[0] as { readonly name?: string }).name === 'tetrisProbe',
        ),
        'the default probe ran inside page.evaluate',
      ).toBe(true);
      // Both fresh-page samples run the full default replay: the transient
      // miss is discarded and only the second sample's canonical bytes match.
      expect(dom.elements.start.clicks).toBe(2);
      expect(dom.state()).toBe('progress');
      expect(page.press.mock.calls.map((call) => call[0])).toEqual([
        'ArrowRight',
        'ArrowRight',
        'ArrowRight',
        'ArrowRight',
        'Space',
      ]);
      expect(page.clock.runFor).toHaveBeenCalledWith(50);
      expect(sample.errors).toEqual([]);
      expect(sample.probe.gameStatus).toBe('running');
      expect(sample.probe.duel?.status).toBe('running');
      expect(sample.probe.duel?.player1.score).toBe(300);
      expect(sample.probe.duel?.player1.next).toBe('T');
      expect(sample.probe.duel?.player2.score).toBe(0);
      expect(sample.probe.duel?.player2.lines).toBe(0);
      expect(sample.probe.duel?.player2.garbageCells).toBe(9);
      expect(sample.probe.hud?.player1Score).toBe('300');
      expect(sample.probe.hud?.player2Score).toBe('0');
      expect(sample.probe.environment.dark).toBe(true);
      expect(existsSync(tempPath)).toBe(true);
      expect(readFileSync(tempPath).equals(progressBytes)).toBe(true);
      expect(
        captureModule.readDuelCaptureBytes(progress.file, progress.sha256).equals(
          progressBytes,
        ),
      ).toBe(true);
      expect(snapshotEvidenceDirectory()).toEqual(before);
    } finally {
      warn.mockRestore();
      log.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      rmSync(tempPath, { force: true });
      if (existsSync(tempDir) && readdirSync(tempDir).length === 0) {
        rmdirSync(tempDir);
      }
    }
  });

  it('drives the default result replay and keeps committed evidence on an equivalent variant', async () => {
    const progress = shotFor('after-duel-progress-1440x1000.png');
    const progressBytes = readFileSync(join(EVIDENCE_DIR, progress.file));
    const result = shotFor('after-duel-result-1440x1000.png');
    const resultBytes = readFileSync(join(EVIDENCE_DIR, result.file));
    const captureModule = (await import(pathToFileURL(SCRIPT_PATH).href)) as unknown as {
      resampleDuelScreenshot: (
        browser: unknown,
        origin: string,
        options: {
          readonly fileName: string;
          readonly expectedSha256: string;
          readonly equivalentSha256s?: readonly string[];
          readonly hash: string;
          readonly replay: (page: Page) => Promise<void>;
        },
      ) => Promise<{ readonly probe: Probe; readonly errors: string[] }>;
      readDuelCaptureBytes: (fileName: string, expectedSha256: string) => Buffer;
      replayProgressDuelScene: (page: Page) => Promise<void>;
      replayResultDuelScene: (page: Page) => Promise<void>;
    };
    const tempDir = join(ROOT, '.plan', 'plan-1821-captures');
    const progressTemp = join(tempDir, progress.file);
    const resultTemp = join(tempDir, result.file);
    const before = snapshotEvidenceDirectory();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      vi.stubEnv('CAPTURE_CONTAINER', '');
      rmSync(resultTemp, { force: true });

      // Default result replay: clock-prepared fresh context, click entry, one
      // frame advance, real probe and canonical temp write.
      const resultDom = createDuelDom('result', TETRIS_HASH);
      const resultBrowser = createDuelBrowserDouble(resultDom, [resultBytes]);
      installDuelDom(resultDom);
      const resultSample = await captureModule.resampleDuelScreenshot(
        resultBrowser.browser,
        'http://127.0.0.1:4842',
        {
          fileName: result.file,
          expectedSha256: result.sha256,
          equivalentSha256s:
            report.rasterVariants['after-duel-result-1440x1000.png']?.slice(1) ?? [],
          hash: TETRIS_HASH,
          replay: captureModule.replayResultDuelScene,
        },
      );
      expect(resultBrowser.contexts).toHaveLength(1);
      const resultPage = resultBrowser.contexts[0]?.page;
      if (resultPage === undefined) {
        throw new Error('the result resample did not create a page');
      }
      expect(resultPage.press).not.toHaveBeenCalled();
      expect(resultPage.clock.runFor).toHaveBeenCalledWith(50);
      expect(resultPage.evaluate.mock.calls.some(
        (call) => (call[0] as { readonly name?: string }).name === 'tetrisProbe',
      )).toBe(true);
      expect(resultDom.elements.start.clicks).toBe(1);
      expect(resultSample.errors).toEqual([]);
      expect(resultSample.probe.gameStatus).toBe('gameover');
      expect(resultSample.probe.duel?.status).toBe('over');
      expect(resultSample.probe.duel?.winner).toBe('player1');
      expect(resultSample.probe.result?.visible).toBe(true);
      expect(resultSample.probe.result?.title).toBe('玩家 1 胜');
      expect(existsSync(resultTemp)).toBe(true);
      expect(readFileSync(resultTemp).equals(resultBytes)).toBe(true);
      expect(snapshotEvidenceDirectory()).toEqual(before);

      // Default progress replay with an accepted equivalent variant: the
      // fresh context/page, prepare, replay and probe still run, but nothing
      // is written and the committed canonical bytes stay in place.
      vi.unstubAllGlobals();
      const equivalentBytes = Buffer.from('byte-stable equivalent raster');
      const equivalentSha256 = createHash('sha256')
        .update(equivalentBytes)
        .digest('hex');
      const progressDom = createDuelDom('progress', TETRIS_HASH);
      const progressBrowser = createDuelBrowserDouble(progressDom, [equivalentBytes]);
      installDuelDom(progressDom);
      rmSync(progressTemp, { force: true });
      const equivalentSample = await captureModule.resampleDuelScreenshot(
        progressBrowser.browser,
        'http://127.0.0.1:4842',
        {
          fileName: progress.file,
          expectedSha256: progress.sha256,
          equivalentSha256s: [equivalentSha256],
          hash: TETRIS_HASH,
          replay: captureModule.replayProgressDuelScene,
        },
      );
      expect(progressBrowser.contexts).toHaveLength(1);
      const progressPage = progressBrowser.contexts[0]?.page;
      if (progressPage === undefined) {
        throw new Error('the equivalent resample did not create a page');
      }
      expect(progressDom.state()).toBe('progress');
      expect(progressPage.press.mock.calls.map((call) => call[0])).toEqual([
        'ArrowRight',
        'ArrowRight',
        'ArrowRight',
        'ArrowRight',
        'Space',
      ]);
      expect(progressPage.clock.runFor).toHaveBeenCalledWith(50);
      expect(progressPage.evaluate.mock.calls.some(
        (call) => (call[0] as { readonly name?: string }).name === 'tetrisProbe',
      )).toBe(true);
      expect(equivalentSample.errors).toEqual([]);
      expect(equivalentSample.probe.gameStatus).toBe('running');
      expect(existsSync(progressTemp)).toBe(false);
      expect(snapshotEvidenceDirectory()).toEqual(before);
      expect(
        captureModule.readDuelCaptureBytes(progress.file, progress.sha256).equals(
          progressBytes,
        ),
      ).toBe(true);
    } finally {
      warn.mockRestore();
      log.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      rmSync(progressTemp, { force: true });
      rmSync(resultTemp, { force: true });
      if (existsSync(tempDir) && readdirSync(tempDir).length === 0) {
        rmdirSync(tempDir);
      }
    }
  });

  it('fails after the default fresh-page budget on an unlisted variant without touching evidence', async () => {
    const progress = shotFor('after-duel-progress-1440x1000.png');
    const dom = createDuelDom('progress', TETRIS_HASH);
    const unlisted = Array.from({ length: 20 }, (_, index) =>
      Buffer.from(`unlisted raster variant ${String(index)}`),
    );
    const { browser, contexts } = createDuelBrowserDouble(dom, unlisted);
    const captureModule = (await import(pathToFileURL(SCRIPT_PATH).href)) as unknown as {
      resampleDuelScreenshot: (
        browser: unknown,
        origin: string,
        options: {
          readonly fileName: string;
          readonly expectedSha256: string;
          readonly equivalentSha256s?: readonly string[];
          readonly hash: string;
          readonly replay: (page: Page) => Promise<void>;
        },
      ) => Promise<unknown>;
      replayProgressDuelScene: (page: Page) => Promise<void>;
    };
    const tempDir = join(ROOT, '.plan', 'plan-1821-captures');
    const tempPath = join(tempDir, progress.file);
    const before = snapshotEvidenceDirectory();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      vi.stubEnv('CAPTURE_CONTAINER', '');
      installDuelDom(dom);
      rmSync(tempPath, { force: true });
      await expect(
        captureModule.resampleDuelScreenshot(
          browser,
          'http://127.0.0.1:4842',
          {
            fileName: progress.file,
            expectedSha256: progress.sha256,
            equivalentSha256s:
              report.rasterVariants['after-duel-progress-1440x1000.png']?.slice(1) ?? [],
            hash: TETRIS_HASH,
            replay: captureModule.replayProgressDuelScene,
          },
        ),
      ).rejects.toThrow(
        /did not reproduce the recorded after-duel-progress-1440x1000\.png/,
      );
      expect(contexts).toHaveLength(20);
      for (const created of contexts) {
        expect(created.context.newPage).toHaveBeenCalledTimes(1);
        expect(created.context.close).toHaveBeenCalledTimes(1);
      }
      expect(dom.elements.start.clicks).toBe(20);
      const lastPage = contexts[19]?.page;
      if (lastPage === undefined) {
        throw new Error('the last fresh context did not create a page');
      }
      expect(lastPage.press.mock.calls.map((call) => call[0])).toEqual([
        'ArrowRight',
        'ArrowRight',
        'ArrowRight',
        'ArrowRight',
        'Space',
      ]);
      expect(lastPage.clock.runFor).toHaveBeenCalledWith(50);
      expect(lastPage.evaluate.mock.calls.some(
        (call) => (call[0] as { readonly name?: string }).name === 'tetrisProbe',
      )).toBe(true);
      expect(existsSync(tempPath)).toBe(false);
      expect(snapshotEvidenceDirectory()).toEqual(before);
    } finally {
      warn.mockRestore();
      log.mockRestore();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      rmSync(tempPath, { force: true });
      if (existsSync(tempDir) && readdirSync(tempDir).length === 0) {
        rmdirSync(tempDir);
      }
    }
  });

  it('skips rewriting unchanged report and manifest files', async () => {
    const captureModule = (await import(pathToFileURL(SCRIPT_PATH).href)) as unknown as {
      writeReportIfChanged: (filePath: string, report: unknown) => boolean;
    };
    const dir = mkdtempSync(join(tmpdir(), 'plan-1821-report-'));
    const filePath = join(dir, 'capture-report.json');
    try {
      expect(captureModule.writeReportIfChanged(filePath, { issue: 1848 })).toBe(true);
      const contents = readFileSync(filePath, 'utf8');
      const mtime = statSync(filePath).mtimeMs;
      expect(captureModule.writeReportIfChanged(filePath, { issue: 1848 })).toBe(false);
      expect(statSync(filePath).mtimeMs).toBe(mtime);
      expect(readFileSync(filePath, 'utf8')).toBe(contents);
      expect(captureModule.writeReportIfChanged(filePath, { issue: 1849 })).toBe(true);
      expect(JSON.parse(readFileSync(filePath, 'utf8'))).toEqual({ issue: 1849 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('retries an unstable screenshot and tolerates a context close failure', async () => {
    const progress = shotFor('after-duel-progress-1440x1000.png');
    const progressBytes = readFileSync(join(EVIDENCE_DIR, progress.file));
    const captureModule = (await import(pathToFileURL(SCRIPT_PATH).href)) as unknown as {
      resampleDuelScreenshot: (
        browser: unknown,
        origin: string,
        options: {
          readonly fileName: string;
          readonly expectedSha256: string;
          readonly equivalentSha256s?: readonly string[];
          readonly hash: string;
          readonly replay: (page: Page) => Promise<void>;
        },
        deps: {
          readonly openPage: () => Promise<Page>;
          readonly preparePage: (page: Page) => Promise<{
            readonly probe: unknown;
            readonly errors: unknown;
          }>;
        },
      ) => Promise<{ readonly probe: unknown; readonly errors: unknown }>;
    };
    const tempDir = join(ROOT, '.plan', 'plan-1821-captures');
    const tempPath = join(tempDir, progress.file);
    const before = snapshotEvidenceDirectory();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      vi.stubEnv('CAPTURE_CONTAINER', '');
      rmSync(tempPath, { force: true });
      let attempts = 0;
      const contexts: Array<{ readonly close: ReturnType<typeof vi.fn> }> = [];
      const openPage = vi.fn(async () => {
        attempts += 1;
        const close =
          attempts === 1
            ? vi.fn(async () => {
                throw new Error('context close failed');
              })
            : vi.fn(async () => {});
        const context = { close };
        contexts.push(context);
        return {
          context: () => context,
          viewportSize: () => ({ width: 1440, height: 1000 }),
          screenshot:
            attempts === 1
              ? vi.fn(async () => {
                  throw new Error('frame gate timed out');
                })
              : vi.fn(async () => progressBytes),
        } as unknown as Page;
      });
      const preparePage = vi.fn(async () => ({
        probe: { gameStatus: 'running' },
        errors: { console: [], pageErrors: [] },
      }));
      const sample = await captureModule.resampleDuelScreenshot(
        {},
        'http://127.0.0.1:4842',
        {
          fileName: progress.file,
          expectedSha256: progress.sha256,
          equivalentSha256s: [],
          hash: '#/games/tetris?debug=1&seed=37',
          replay: async () => {},
        },
        { openPage, preparePage },
      );
      expect(openPage).toHaveBeenCalledTimes(2);
      expect(preparePage).toHaveBeenCalledTimes(2);
      expect(contexts).toHaveLength(2);
      expect(contexts[0]?.close).toHaveBeenCalledTimes(1);
      expect(contexts[1]?.close).toHaveBeenCalledTimes(1);
      expect(
        warn.mock.calls.some(([message]) =>
          String(message).includes('did not produce a stable frame'),
        ),
      ).toBe(true);
      expect(
        warn.mock.calls.some(([message]) =>
          String(message).includes('could not close the sampled page'),
        ),
      ).toBe(true);
      expect(sample).toEqual({
        probe: { gameStatus: 'running' },
        errors: { console: [], pageErrors: [] },
      });
      expect(existsSync(tempPath)).toBe(true);
      expect(readFileSync(tempPath).equals(progressBytes)).toBe(true);
      expect(snapshotEvidenceDirectory()).toEqual(before);
    } finally {
      warn.mockRestore();
      log.mockRestore();
      vi.unstubAllEnvs();
      rmSync(tempPath, { force: true });
      if (existsSync(tempDir) && readdirSync(tempDir).length === 0) {
        rmdirSync(tempDir);
      }
    }
  });

  it('rejects a corrupt temp sample and a missing committed evidence file', async () => {
    const captureModule = (await import(pathToFileURL(SCRIPT_PATH).href)) as unknown as {
      readDuelCaptureBytes: (fileName: string, expectedSha256: string) => Buffer;
    };
    const tempDir = join(ROOT, '.plan', 'plan-1821-captures');
    const corruptTemp = join(tempDir, 'corrupt-sample.png');
    const before = snapshotEvidenceDirectory();
    try {
      rmSync(corruptTemp, { force: true });
      expect(() => captureModule.readDuelCaptureBytes('missing-sample.png', '0'.repeat(64))).toThrow(
        /committed evidence file is missing/,
      );
      mkdirSync(tempDir, { recursive: true });
      writeFileSync(corruptTemp, Buffer.from('not the expected raster bytes'));
      expect(() => captureModule.readDuelCaptureBytes('corrupt-sample.png', '0'.repeat(64))).toThrow(
        /fresh-page sample did not match the committed sha256/,
      );
      expect(snapshotEvidenceDirectory()).toEqual(before);
    } finally {
      rmSync(corruptTemp, { force: true });
      if (existsSync(tempDir) && readdirSync(tempDir).length === 0) {
        rmdirSync(tempDir);
      }
    }
  });

  it('pins the Before baseline and the After product tree in the report', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(ISSUE);
    expect(report.subtask).toBe(SUBTASK);
    expect(report.title).toContain('双人');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.clock).toBe(FIXED_CLOCK);
    expect(report.seed).toBe(SEED);
    expect(report.page).toBe(TETRIS_HASH);
    expect(report.environment).toEqual({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: '1',
      platform: 'linux/amd64',
      expectedPlatform: 'linux/amd64',
      imageRepository: 'mcr.microsoft.com/playwright',
      imageTag: 'v1.64.1-noble',
      imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion: '156.0.8078.80',
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(PLAN_1570_CAPTURE_ENVIRONMENT).toEqual({
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.viewports).toEqual([
      { name: '1440x1000', width: 1440, height: 1000, dpr: 1, fullPage: false },
      { name: '320x640', width: 320, height: 640, dpr: 1, fullPage: false },
    ]);
    expect(report.scenarios.map((scenario) => scenario.scene)).toEqual([
      'ready',
      'duel-progress',
      'duel-result',
    ]);
    const scenarios = Object.fromEntries(
      report.scenarios.map((scenario) => [scenario.scene, scenario]),
    ) as Record<SceneName, ScenarioReport>;
    expect(scenarios.ready.url).toBe(TETRIS_HASH);
    expect(scenarios.ready.phases).toEqual(['before', 'after']);
    expect(scenarios.ready.viewports).toEqual(['1440x1000', '320x640']);
    expect(scenarios.ready.steps.length).toBeGreaterThanOrEqual(3);
    expect(scenarios['duel-progress'].url).toContain(TETRIS_HASH);
    expect(scenarios['duel-progress'].url).toContain('p1Board=');
    expect(scenarios['duel-progress'].url).toContain('p1Piece=O');
    expect(scenarios['duel-progress'].url).toContain('p2Piece=T');
    expect(scenarios['duel-progress'].phases).toEqual(['after']);
    expect(scenarios['duel-progress'].viewports).toEqual(['1440x1000']);
    expect(scenarios['duel-progress'].advanceMs).toBe(50);
    expect(scenarios['duel-progress'].keys).toEqual([
      'ArrowRight',
      'ArrowRight',
      'ArrowRight',
      'ArrowRight',
      'Space',
    ]);
    expect(scenarios['duel-progress'].steps.length).toBeGreaterThanOrEqual(3);
    expect(scenarios['duel-result'].url).toContain(TETRIS_HASH);
    expect(scenarios['duel-result'].url).toContain('p2Board=');
    expect(scenarios['duel-result'].phases).toEqual(['after']);
    expect(scenarios['duel-result'].viewports).toEqual(['1440x1000']);
    expect(scenarios['duel-result'].advanceMs).toBe(50);
    expect(scenarios['duel-result'].steps.length).toBeGreaterThanOrEqual(3);

    const expectedProvenance = [
      [report.provenance.before, BEFORE_ROOT, BEFORE_COMMIT, BEFORE_SHORT],
      [report.provenance.after, AFTER_ROOT, AFTER_COMMIT, AFTER_SHORT],
    ] as const;
    for (const [provenance, root, commit, short] of expectedProvenance) {
      expect(provenance.root).toBe(root);
      expect(provenance.commit).toBe(commit);
      expect(provenance.short).toBe(short);
      expect(provenance.manifest).toBe(
        commit === BEFORE_COMMIT ? 'before-product-tree.json' : 'after-product-tree.json',
      );
      expect(Object.keys(provenance.sources)).toEqual(SOURCE_FILES);
    }
    expect(report.provenance.before).toMatchObject({
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report.provenance.after).toMatchObject({
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });

    for (const [manifest, commit, digest, count] of [
      [beforeManifest, BEFORE_COMMIT, BEFORE_PRODUCT_TREE_SHA256, BEFORE_FILE_COUNT],
      [afterManifest, AFTER_COMMIT, AFTER_PRODUCT_TREE_SHA256, AFTER_FILE_COUNT],
    ] as const) {
      expect(manifest.commit).toBe(commit);
      expect(manifest.productTreeSha256).toBe(digest);
      expect(manifest.fileCount).toBe(count);
      expect(Object.keys(manifest.files)).toHaveLength(count);
      expect(digestProductTreeFiles(manifest.files)).toBe(digest);
    }

    for (const file of SOURCE_FILES) {
      const expected = SOURCE_HASHES[file];
      expect(expected, `pinned source hashes for ${file}`).toBeDefined();
      if (expected === undefined) {
        continue;
      }
      expect(report.provenance.before.sources[file], `report before source ${file}`).toBe(
        expected.before,
      );
      expect(report.provenance.after.sources[file], `report after source ${file}`).toBe(
        expected.after,
      );
      if (expected.before === null) {
        expect(beforeManifest.files[file], `before manifest ${file}`).toBeUndefined();
      } else {
        expect(beforeManifest.files[file], `before manifest ${file}`).toBe(expected.before);
      }
      expect(afterManifest.files[file], `after manifest ${file}`).toBe(expected.after);
    }
    for (const file of CHANGED_SOURCE_FILES) {
      const expected = SOURCE_HASHES[file];
      expect(
        report.provenance.before.sources[file],
        `${file} must differ between Before and After`,
      ).not.toBe(report.provenance.after.sources[file]);
      expect(beforeManifest.files[file]).not.toBe(afterManifest.files[file]);
      expect(expected?.before).not.toBe(expected?.after);
    }
    for (const file of ADDED_SOURCE_FILES) {
      const expected = SOURCE_HASHES[file];
      expect(
        report.provenance.before.sources[file],
        `${file} must be absent from the Before baseline`,
      ).toBeNull();
      expect(report.provenance.after.sources[file], `report after source ${file}`).toBe(
        expected?.after,
      );
      expect(beforeManifest.files[file], `before manifest ${file}`).toBeUndefined();
      expect(afterManifest.files[file], `after manifest ${file}`).toBe(expected?.after);
    }
    for (const file of SOURCE_FILES.filter(
      (name) => !CHANGED_SOURCE_FILES.includes(name) && !ADDED_SOURCE_FILES.includes(name),
    )) {
      expect(
        report.provenance.before.sources[file],
        `${file} must be unchanged between Before and After`,
      ).toBe(report.provenance.after.sources[file]);
      expect(beforeManifest.files[file]).toBe(afterManifest.files[file]);
    }
    const changedProductFiles = [
      ...new Set([...Object.keys(beforeManifest.files), ...Object.keys(afterManifest.files)]),
    ]
      .filter((file) => beforeManifest.files[file] !== afterManifest.files[file])
      .sort();
    expect(
      changedProductFiles,
      'product-tree diff must be the Tetris duel view, its CSS and the shared CSS helper',
    ).toEqual([
      'src/games/duel-view-css-helpers.ts',
      'src/games/tetris/duel-scene.ts',
      'src/games/tetris/duel-view-contract.ts',
      'src/games/tetris/duel-view-copy.ts',
      'src/games/tetris/duel.ts',
      'src/games/tetris/tetris-view.ts',
      'src/games/tetris/tetris.css',
    ]);
  });

  it('records the ready, duel-progress and duel-result probe states and assertions', () => {
    expect(Object.keys(report.assertions)).toHaveLength(6);
    for (const row of report.captures) {
      const label = rowLabel(row);
      const expectedAssertions = report.assertions[label];
      expect(expectedAssertions, `report assertion list ${label}`).toBeDefined();
      expect(row.assertions, `${label} assertions`).toEqual(expectedAssertions);
      for (const assertion of [
        'no-console-or-page-errors',
        'scenario-hash',
        'viewport-matches',
        'dark-reduced-motion',
        'locale-and-timezone',
        'no-horizontal-scroll',
        'no-run-save-written',
        'no-duel-storage-write',
        'png-dimensions',
      ]) {
        expect(row.assertions, `${label} ${assertion}`).toContain(assertion);
      }
      const probe = row.probe;
      expect(probe.hash).toBe(
        row.scene === 'ready'
          ? TETRIS_HASH
          : row.scene === 'duel-progress'
            ? report.scenarios[1]?.url
            : report.scenarios[2]?.url,
      );
      expect(probe.viewport).toEqual(row.viewportPixels);
      expect(probe.overflow.scrollWidth).toBeLessThanOrEqual(probe.overflow.clientWidth);
      expect(probe.environment).toEqual({
        dark: true,
        reducedMotion: true,
        locale: 'zh-CN',
        timezone: 'UTC',
      });
      expect(probe.runSavePresent).toBe(false);
      expect(probe.storageKeys).toEqual(['playground:v1:tetris.lastPlayed']);

      if (row.scene === 'ready') {
        expect(probe.gameStatus).toBe('ready');
        expect(probe.readyOverlay.hidden).toBe(false);
        expect(probe.readyOverlay.visible).toBe(true);
        expect(probe.readyOverlay.kicker).toBe('READY');
        expect(probe.readyOverlay.title).toBe('堆出你的最高分');
        expect(probe.single).toEqual({ status: 'ready', score: 0, lines: 0, level: 1 });
        expect(probe.duel).toBeNull();
        if (row.phase === 'before') {
          expect(probe.entry).toBeNull();
          expect(probe.hud).toBeNull();
          expect(probe.result).toBeNull();
          expect(row.assertions).toContain('duel-entry-absent');
          expect(row.assertions).toContain('duel-hud-absent');
          expect(row.assertions).toContain('duel-result-absent');
          expect(row.assertions).not.toContain('duel-entry-present');
        } else if (row.viewport === '1440x1000') {
          expect(probe.entry).not.toBeNull();
          expect(probe.entry?.text).toBe('双人对战');
          expect(probe.entry?.hidden).toBe(false);
          expect(probe.entry?.visible).toBe(true);
          expect(probe.entry?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
          expect(inViewport(probe.entry?.rect ?? null, probe.viewport)).toBe(true);
          expect(probe.hud?.hidden).toBe(true);
          expect(probe.hud?.visible).toBe(false);
          expect(probe.hud?.player1Label).toBe('玩家 1');
          expect(probe.hud?.player2Label).toBe('玩家 2');
          expect(probe.result?.hidden).toBe(true);
          expect(probe.result?.visible).toBe(false);
          for (const assertion of [
            'duel-entry-present',
            'duel-entry-visible',
            'duel-entry-copy',
            'duel-entry-at-least-44px',
            'duel-entry-in-viewport',
            'duel-hud-starts-hidden',
            'duel-result-starts-hidden',
          ]) {
            expect(row.assertions).toContain(assertion);
          }
        } else {
          expect(probe.entry).not.toBeNull();
          expect(probe.entry?.display).toBe('none');
          expect(probe.entry?.visible).toBe(false);
          expect(probe.hud?.hidden).toBe(true);
          expect(row.assertions).toContain('duel-entry-present');
          expect(row.assertions).toContain('duel-entry-hidden-narrow');
          expect(row.assertions).toContain('duel-hud-starts-hidden');
        }
      } else if (row.scene === 'duel-progress') {
        expect(probe.gameStatus).toBe('running');
        expect(probe.duel?.status).toBe('running');
        expect(probe.duel?.winner).toBeNull();
        expect(probe.duel?.player1.alive).toBe(true);
        expect(probe.duel?.player2.alive).toBe(true);
        expect(probe.duel?.player1.score).toBe(300);
        expect(probe.duel?.player1.lines).toBe(2);
        expect(probe.duel?.player2.score).toBe(0);
        expect(probe.duel?.player2.lines).toBe(0);
        expect(probe.duel?.player1.board).toHaveLength(20);
        expect(probe.duel?.player2.board).toHaveLength(20);
        expect(probe.duel?.player1.pendingGarbage).toBe(0);
        expect(probe.duel?.player1.garbageRows).toBe(0);
        expect(probe.duel?.player1.garbageCells).toBe(0);
        expect(probe.duel?.player2.pendingGarbage).toBe(0);
        expect(probe.duel?.player2.garbageRows).toBe(1);
        expect(probe.duel?.player2.garbageCells).toBe(9);
        expect(probe.duel?.player2.board).toEqual([
          ...Array.from({ length: 19 }, () => '..........'),
          'ggggg.gggg',
        ]);
        expect(probe.duel?.player1.board).toEqual(
          Array.from({ length: 20 }, () => '..........'),
        );
        expect(probe.hud?.hidden).toBe(false);
        expect(probe.hud?.visible).toBe(true);
        expect(probe.hud?.player1Label).toBe('玩家 1');
        expect(probe.hud?.player2Label).toBe('玩家 2');
        expect(probe.hud?.player1Score).toBe('300');
        expect(probe.hud?.player2Score).toBe('0');
        expect(probe.hud?.player1Lines).toBe('2');
        expect(probe.hud?.player2Lines).toBe('0');
        expect(probe.hud?.player1Next).toBe(probe.duel?.player1.next);
        expect(probe.hud?.player2Next).toBe(probe.duel?.player2.next);
        expect(probe.hud?.pauseText).toBe('暂停');
        expect(probe.hud?.restartText).toBe('重开');
        expect(probe.hud?.pause?.visible).toBe(true);
        expect(probe.hud?.restart?.visible).toBe(true);
        expect(probe.hud?.pause?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(probe.hud?.restart?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(probe.entry?.hidden).toBe(true);
        expect(probe.entry?.visible).toBe(false);
        expect(probe.result?.hidden).toBe(true);
        expect(probe.result?.visible).toBe(false);
        for (const assertion of [
          'game-status-running',
          'duel-snapshot-running',
          'duel-score-and-lines',
          'duel-garbage-sent-to-player2',
          'duel-hud-visible',
          'duel-entry-hidden-during-duel',
          'duel-result-hidden',
        ]) {
          expect(row.assertions).toContain(assertion);
        }
      } else {
        expect(probe.gameStatus).toBe('gameover');
        expect(probe.duel?.status).toBe('over');
        expect(probe.duel?.winner).toBe('player1');
        expect(probe.duel?.player1.alive).toBe(true);
        expect(probe.duel?.player2.alive).toBe(false);
        expect(probe.result?.hidden).toBe(false);
        expect(probe.result?.visible).toBe(true);
        expect(probe.result?.title).toBe('玩家 1 胜');
        expect(probe.result?.playAgain?.text).toBe('再来一局');
        expect(probe.result?.playAgain?.visible).toBe(true);
        expect(probe.result?.playAgain?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(inViewport(probe.result?.playAgain?.rect ?? null, probe.viewport)).toBe(true);
        expect(probe.result?.backToLobby?.text).toBe('返回大厅');
        expect(probe.result?.backToLobby?.visible).toBe(true);
        expect(probe.result?.backToLobby?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(inViewport(probe.result?.backToLobby?.rect ?? null, probe.viewport)).toBe(true);
        expect(probe.hud?.hidden).toBe(false);
        expect(probe.hud?.visible).toBe(true);
        expect(probe.hud?.player1Label).toBe('玩家 1');
        expect(probe.hud?.player2Label).toBe('玩家 2');
        expect(probe.hud?.player1Score).toBe('0');
        expect(probe.hud?.player2Score).toBe('0');
        expect(probe.hud?.pauseText).toBe('暂停');
        expect(probe.hud?.restartText).toBe('重开');
        for (const assertion of [
          'game-status-gameover',
          'duel-snapshot-over-player1-wins',
          'duel-result-title',
          'duel-result-actions',
          'duel-hud-visible',
        ]) {
          expect(row.assertions).toContain(assertion);
        }
      }
    }
  });

  it('documents the same scene, theme, state, provenance and recapture recipe', () => {
    expect(readme).toContain('Before');
    expect(readme).toContain('After');
    expect(readme).toContain('不是 mockup');
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(BEFORE_SHORT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(AFTER_SHORT);
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).toContain('tetris-duel-start');
    expect(readme).toContain('duel-hud');
    expect(readme).toContain('tetris-duel-result');
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain('rasterVariants');
    expect(readme).toContain(DUEL_PROGRESS_ALT_SHA256);
    expect(readme).toContain('fresh page');
    expect(readme).toContain('不改动 `evidence/plan-1821/`');
    expect(readme).toContain(shotFor('after-duel-progress-1440x1000.png').sha256);
    expect(readme).toContain(shotFor('after-duel-result-1440x1000.png').sha256);

    const beforeSection = section(readme, '## Before');
    const afterSection = section(readme, '## After');
    expect(beforeSection).toContain(BEFORE_COMMIT);
    expect(beforeSection).toContain(
      `${GITHUB_BLOB_BASE}${BEFORE_COMMIT}/src/games/tetris/tetris-view.ts`,
    );
    expect(beforeSection).toContain(
      `${GITHUB_BLOB_BASE}${BEFORE_COMMIT}/src/games/tetris/tetris.css`,
    );
    expect(beforeSection).toContain('(before-ready-1440x1000.png)');
    expect(beforeSection).toContain('(before-ready-320x640.png)');
    expect(beforeSection).not.toContain(AFTER_COMMIT);

    expect(afterSection).toContain(AFTER_COMMIT);
    expect(afterSection).toContain(
      `${GITHUB_BLOB_BASE}${AFTER_COMMIT}/src/games/tetris/tetris-view.ts`,
    );
    expect(afterSection).toContain(
      `${GITHUB_BLOB_BASE}${AFTER_COMMIT}/src/games/tetris/tetris-view.test.ts`,
    );
    for (const source of ADDED_SOURCE_FILES) {
      expect(afterSection).toContain(
        `${GITHUB_BLOB_BASE}${AFTER_COMMIT}/${source}`,
      );
    }
    expect(afterSection).toContain('(after-ready-1440x1000.png)');
    expect(afterSection).toContain('(after-ready-320x640.png)');
    expect(afterSection).toContain('(after-duel-progress-1440x1000.png)');
    expect(afterSection).toContain('(after-duel-result-1440x1000.png)');
    expect(afterSection).not.toContain(BEFORE_COMMIT);

    const validation = validatePrEvidenceLinks(readme, { requiresEvidence: true });
    expect(validation.ok, JSON.stringify(validation)).toBe(true);
    expect(validation.missing).toEqual([]);
    expect(validation.issues).toEqual([]);
    const links = parsePrEvidenceLinks(readme);
    expect(links.length).toBeGreaterThanOrEqual(4);
    for (const link of links) {
      expect(
        link.ref === 'main' || /^[0-9a-f]{40}$/.test(link.ref),
        `README evidence link must be immutable, got ${link.url}`,
      ).toBe(true);
    }
    expect(readme).not.toContain('blob/agent/');

    const commandIndex = readme.lastIndexOf(CAPTURE_COMMAND);
    expect(commandIndex).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf('npm run deps:worktree', commandIndex),
    ).toBeGreaterThanOrEqual(0);

    for (const match of readme.matchAll(/\]\((\.\/[^)]+)\)/g)) {
      const target = match[1];
      if (target === undefined) {
        continue;
      }
      const path = target.split('#')[0] ?? '';
      expect(existsSync(resolve(EVIDENCE_DIR, path)), `README link ${target}`).toBe(true);
    }
    for (const match of readme.matchAll(/\]\(([a-z0-9-]+\.png)\)/g)) {
      const target = match[1];
      if (target === undefined) {
        continue;
      }
      expect(existsSync(resolve(EVIDENCE_DIR, target)), `README image ${target}`).toBe(true);
    }

    const provenanceSection = section(readme, '## 固定产品树与 provenance');
    for (const source of SOURCE_FILES) {
      const cells = tableRowCells(
        provenanceSection,
        (line) => line.startsWith(`| \`${source}\` |`),
        `README source hash row for ${source}`,
      );
      const expected = SOURCE_HASHES[source];
      expect(expected, `pinned source hashes for ${source}`).toBeDefined();
      if (expected === undefined) {
        continue;
      }
      const beforeCell = plainCell(cells[1]);
      if (expected.before === null) {
        expect(beforeCell, `README before absence for ${source}`).toBe('—（基线不存在）');
      } else {
        expect(beforeCell, `README before sha for ${source}`).toBe(expected.before);
      }
      const afterCell = plainCell(cells[2]);
      if (afterCell === '同左') {
        expect(expected.after, `README 同左 for ${source} requires unchanged hash`).toBe(
          expected.before,
        );
      } else {
        expect(afterCell, `README after sha for ${source}`).toBe(expected.after);
      }
    }
  });

  it('keeps the capture script pinned to both fixed trees and the container entry', () => {
    expect(captureSource).toContain(`const SCRIPT_NAME = '${SCRIPT_NAME}';`);
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(`const BEFORE_ROOT = '${BEFORE_ROOT}';`);
    expect(captureSource).toContain(`const AFTER_ROOT = '${AFTER_ROOT}';`);
    expect(captureSource).toContain(`const DEFAULT_PREVIEW_PORT = ${PREVIEW_PORT};`);
    expect(captureSource).toContain(
      `const BEFORE_PRODUCT_TREE_SHA256 =\n  '${BEFORE_PRODUCT_TREE_SHA256}';`,
    );
    expect(captureSource).toContain(
      `const AFTER_PRODUCT_TREE_SHA256 =\n  '${AFTER_PRODUCT_TREE_SHA256}';`,
    );
    expect(captureSource).toContain(`const BEFORE_FILE_COUNT = ${BEFORE_FILE_COUNT};`);
    expect(captureSource).toContain(`const AFTER_FILE_COUNT = ${AFTER_FILE_COUNT};`);
    expect(captureSource).toContain(`const FIXED_CLOCK = '${FIXED_CLOCK}';`);
    expect(captureSource).toContain(`const SEED = ${SEED};`);
    expect(captureSource).toContain(
      'const TETRIS_HASH = `#/games/tetris?debug=1&seed=${String(SEED)}`;',
    );
    expect(captureSource).toContain('scripts/lib/plan-1570-evidence.mjs');
    expect(captureSource).toContain('scripts/lib/plan-1570-probe.mjs');
    expect(captureSource).toContain('scripts/lib/plan-1570-shared.mjs');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_SETTINGS');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_ENVIRONMENT');
    expect(captureSource).toContain('CAPTURE_TARGET_IDS.DESKTOP');
    expect(captureSource).toContain('assertAllDeclaredCaptureTargets');
    expect(captureSource).toContain('isPrintCaptureTargetsRequested');
    expect(captureSource).toContain('printCaptureTargets');
    expect(captureSource).toContain('page.clock.install');
    expect(captureSource).toContain('pauseCaptureClock(page, FIXED_CLOCK)');
    // The pause target must come from the installed fixed clock, not from a
    // Date.now() read that races the still-advancing fake clock.
    expect(captureSource).not.toContain('page.clock.pauseAt');
    expect(captureSource).not.toMatch(
      /page\.evaluate\(\(\)\s*=>\s*Date\.now\(\)\)/,
    );
    expect(captureSource).toContain('page.clock.runFor(PROGRESS_ADVANCE_MS)');
    expect(captureSource).toContain('page.clock.runFor(RESULT_ADVANCE_MS)');
    expect(captureSource).toContain('const PROGRESS_ADVANCE_MS = 50;');
    expect(captureSource).toContain('const RESULT_ADVANCE_MS = 50;');
    expect(captureSource).toContain('tetris-duel-start');
    expect(captureSource).toContain('duel-hud');
    expect(captureSource).toContain('tetris-duel-result');
    expect(captureSource).toContain("'玩家 1 胜'");
    expect(captureSource).toContain("'ArrowRight'");
    expect(captureSource).toContain("'Space'");
    expect(captureSource).toContain('duel-garbage-sent-to-player2');
    expect(captureSource).toContain('garbageRows');
    expect(captureSource).toContain('garbageCells');
    expect(captureSource).toContain('BEFORE_REQUIRED_FILES');
    expect(captureSource).toContain('AFTER_REQUIRED_FILES');
    expect(captureSource).not.toContain('git rev-parse HEAD');
    expect(captureSource).not.toContain('blob/agent/');
  });

  it('declares one desktop container target and its fixed preview port', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  }, 60_000);

  it('removes the superseded plan-1838 evidence and its guard', () => {
    expect(
      existsSync(join(ROOT, 'evidence', 'plan-1838')),
      'superseded evidence/plan-1838 must be removed',
    ).toBe(false);
    expect(
      existsSync(join(ROOT, 'tests', 'unit', 'evidence-plan-1838.test.ts')),
      'superseded plan-1838 guard must be removed',
    ).toBe(false);
  });

  it('indexes the evidence from docs/screenshots with immutable links', () => {
    expect(screenshotSection).toContain(ISSUE.toString());
    expect(screenshotSection).toContain(CAPTURE_COMMAND);
    expect(screenshotSection).toContain(BEFORE_COMMIT);
    expect(screenshotSection).toContain(AFTER_COMMIT);
    expect(screenshotSection).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(screenshotSection).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(screenshotSection).toContain(`${BEFORE_FILE_COUNT} 个文件`);
    expect(screenshotSection).toContain(`${AFTER_FILE_COUNT} 个文件`);
    expect(screenshotSection).toContain('evidence/plan-1821');
    expect(screenshotSection).toContain('tests/unit/evidence-plan-1821.test.ts');
    expect(screenshotSection).toContain('6 张 PNG');
    expect(screenshotSection).not.toContain('.png');
    expect(screenshotSection).not.toMatch(/^\|/m);
    const relativeEvidenceLink = '](../../evidence/plan-1821/README.md)';
    expect(screenshotSection).toContain(relativeEvidenceLink);
    expect(
      existsSync(
        resolve(dirname(SCREENSHOTS_README_PATH), '../../evidence/plan-1821/README.md'),
      ),
      'relative evidence link resolves',
    ).toBe(true);
    const githubLinks = [
      ...screenshotSection.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/\s)]+)\/([^\s)]+)/g,
      ),
    ];
    expect(githubLinks.length, 'pinned GitHub links in index section').toBeGreaterThan(0);
    for (const match of githubLinks) {
      const ref = match[1] ?? '';
      const path = match[2] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{40}$/.test(ref),
        `index link ref must be main or a commit SHA, got ${ref}`,
      ).toBe(true);
      expect(path.length, `index link path ${match[0]}`).toBeGreaterThan(0);
    }
    expect(screenshotSection).not.toContain('blob/agent/');
    expect(
      githubLinks.some(
        (match) =>
          match[2] === EVIDENCE_README_LINK_PATH &&
          (match[1] === 'main' || /^[0-9a-f]{40}$/.test(match[1] ?? '')),
      ),
      'index section pins the evidence README link to an immutable revision',
    ).toBe(true);
    for (const path of CHANGED_SOURCE_FILES) {
      expect(screenshotSection, `index section pins Before ${path}`).toContain(
        `${GITHUB_BLOB_BASE}${BEFORE_COMMIT}/${path}`,
      );
      expect(screenshotSection, `index section pins After ${path}`).toContain(
        `${GITHUB_BLOB_BASE}${AFTER_COMMIT}/${path}`,
      );
    }
  });
});
