import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  GAMEPAD_GAME_IDS,
  GAMEPAD_HINTS,
} from '../../src/share/gamepad-controls';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractAllEvidenceReproPins,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the six hub game card gamepad-hint Before / After
 * evidence under `evidence/plan-1879/`.
 *
 * The historical PR branch product commit b21ce778 is not reachable from
 * origin/main after the squash merge, so the After tree is rebuilt from the
 * main-reachable baseline dac430ba plus the committed after-product.patch. This
 * suite pins that patch and its product-tree digest, checks README
 * reproduction pins are reachable from origin/main, and pins the source
 * provenance hashes, the 12 PNG files (dimensions, bytes, sha256, clip and
 * page assertions), the evidence README links and recapture commands. The PNGs
 * stay under `evidence/plan-1879/` and are not copied into docs/screenshots or
 * added to the capture manifests.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
const exists = (path: string): boolean => existsSync(join(ROOT, path));

const EVIDENCE_DIR = 'evidence/plan-1879';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-1879/capture.mjs';
const BASELINE_COMMIT = 'dac430ba0d6582d9d1f5a31579eb0f542fdca607';
/** Main-reachable baseline the After tree starts from; the patch transforms it into the historical After product tree. */
const AFTER_COMMIT = 'dac430ba0d6582d9d1f5a31579eb0f542fdca607';
/** Historical PR branch After commit; same product tree, never a pin. */
const HISTORICAL_AFTER_COMMIT = 'b21ce77827baa6f12bf594f139aa4c7e561336fd';
const AFTER_PATCH_FILE = 'after-product.patch';
const AFTER_PATCH = `${EVIDENCE_DIR}/${AFTER_PATCH_FILE}`;
const AFTER_PATCH_SHA256 =
  '7e2913e086e83d972ee2582f9545aad08b6dcb39a91e7481e7acad89ca934827';
const BEFORE_PRODUCT_TREE_SHA256 =
  '65bfcf2edf3b815fbb149076a3d3000194b7d9ddb4ddd2bc1883a5efc7423047';
/** Same digest as the historical PR branch product commit b21ce778. */
const AFTER_PRODUCT_TREE_SHA256 =
  '2b0555bfd018c2bf220456e52bd27fee091c6e1b91a8d4dc2e8228061443fa02';
const PRODUCT_FILE_COUNT = 178;
const HUB_SHA256 =
  'e06db95bf058052ff7bf414d73c94ce13c4ab63136e7f3c4ecaf7361cdf3c78a';
const GAMEPAD_CONTROLS_SHA256 =
  'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119';
const INDEX_SHA256 = {
  before: {
    snake: '054bc3662dc0e9e69e5e114aa9ea5622046da0a870df3a988ea78fc71da50805',
    tetris: '75c36e6421a5db019d0b1e2b0a87047b87475e7df3d03d6dac003bccdd27e559',
    '2048':
      '6629292aae0b2d3c879f8d9368f5c7ac698a42506a9487cbea92a5a6cae6de4f',
    breakout:
      'ea131ae7eb0e6748fe2b34c9cee00546b3bb8005a5245ebe1ede45f91b3c8ae0',
    minesweeper:
      '74d6cb564bc411c5fbe112f3a5ae320413d15293ad4faf27846df3bae195598e',
    'zhen-sha':
      'de5a897207996da2a316e8a1d1e09e27d8fc03d8a4b7cde2da8f4512cdcff057',
  },
  after: {
    snake: '358ea5e2d0a35aebf6d718a5c652b7973ca907a159008670506d00d22556ad2d',
    tetris: 'c9e3ccf86fc274cc686bb923d4fa579fe1886b32eb052c2cb13986898b08f149',
    '2048':
      '20df570b766677ce552407a88148c0b6499815203848efc5d8101fb24d0b89ee',
    breakout:
      '9b0c29c7eb3536ad6c6d73d78b60f4b6705fff3cbc39a81e74378e269531862c',
    minesweeper:
      'a88f144e3483e7e5802839775443a5cccb86674735c727e8af862779068d5146',
    'zhen-sha':
      '23203042277f7573c0fa60d48115ddeb5101844bbd2472d1e4b24c389abc2fa8',
  },
} as const;

const GAME_TITLES: Readonly<Record<string, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};

const EXPECTED_PNGS = [
  {
    name: 'before-hub-snake-card-desktop-1440x1000.png',
    phase: 'before',
    game: 'snake',
    width: 367,
    height: 616,
    bytes: 100945,
    sha256:
      'c582dc32d6d9d714b22c03f7da56646712dc38970b9260070e319a407c17a69b',
  },
  {
    name: 'before-hub-tetris-card-desktop-1440x1000.png',
    phase: 'before',
    game: 'tetris',
    width: 367,
    height: 616,
    bytes: 106962,
    sha256:
      'ab4ee09dff9923339cb3b1e552086a936e235fa3d399c9f401853bdd9316808c',
  },
  {
    name: 'before-hub-2048-card-desktop-1440x1000.png',
    phase: 'before',
    game: '2048',
    width: 367,
    height: 616,
    bytes: 96657,
    sha256:
      '2ec2e0c931d9d82871c940a01cc64f9361aca3b95445b91be53b46f2c8a2f5d9',
  },
  {
    name: 'before-hub-breakout-card-desktop-1440x1000.png',
    phase: 'before',
    game: 'breakout',
    width: 367,
    height: 616,
    bytes: 94420,
    sha256:
      '39d652911b7cb7bb07db43a76088ddfd7c245e8d648a52d9057cac357d29a253',
  },
  {
    name: 'before-hub-minesweeper-card-desktop-1440x1000.png',
    phase: 'before',
    game: 'minesweeper',
    width: 367,
    height: 593,
    bytes: 106383,
    sha256:
      'd4d7717f464062a5d1270b3f5fa47bfeefe986a36071419550261973c3760d9e',
  },
  {
    name: 'before-hub-zhen-sha-card-desktop-1440x1000.png',
    phase: 'before',
    game: 'zhen-sha',
    width: 553,
    height: 478,
    bytes: 133721,
    sha256:
      '1d09d22bf417c6bd85e20259eb97fc5fdb854cffbe57ea20366b170e13a23000',
  },
  {
    name: 'after-hub-snake-card-desktop-1440x1000.png',
    phase: 'after',
    game: 'snake',
    width: 367,
    height: 685,
    bytes: 113604,
    sha256:
      '9a301ec88f8f248fa432b9341b5838e2a5763f072eb18b34e8e2d5bff0b62bca',
  },
  {
    name: 'after-hub-tetris-card-desktop-1440x1000.png',
    phase: 'after',
    game: 'tetris',
    width: 367,
    height: 685,
    bytes: 120936,
    sha256:
      '7aa6439501227d1b6284de0a6a6856d250330aed6ac18833befb5007b17064b8',
  },
  {
    name: 'after-hub-2048-card-desktop-1440x1000.png',
    phase: 'after',
    game: '2048',
    width: 367,
    height: 685,
    bytes: 109248,
    sha256:
      '8bc37b8c9b7f505b5bc44cbfa07501f11eb1c89f725a322af6c2b8ab9913fa8d',
  },
  {
    name: 'after-hub-breakout-card-desktop-1440x1000.png',
    phase: 'after',
    game: 'breakout',
    width: 367,
    height: 685,
    bytes: 108690,
    sha256:
      '95c44402bc0e58ad81e4b99cebdf9a8a74c51621bca9693dff3684fde06125e0',
  },
  {
    name: 'after-hub-minesweeper-card-desktop-1440x1000.png',
    phase: 'after',
    game: 'minesweeper',
    width: 367,
    height: 639,
    bytes: 118758,
    sha256:
      '089a796a570d42d97e83576568d27f973ba50b79715387dc487be7778c16aaaf',
  },
  {
    name: 'after-hub-zhen-sha-card-desktop-1440x1000.png',
    phase: 'after',
    game: 'zhen-sha',
    width: 553,
    height: 501,
    bytes: 143007,
    sha256:
      '6996d1a2871c573c3c01e3b6585d67e373991af0575b1a3c59c162bd4a005777',
  },
] as const;

const EVIDENCE_FILES = [
  'README.md',
  AFTER_PATCH_FILE,
  'capture-report.json',
  'capture.mjs',
  ...EXPECTED_PNGS.map((png) => png.name),
].sort();

const README = read(`${EVIDENCE_DIR}/README.md`);
const CAPTURE_SOURCE = read(`${EVIDENCE_DIR}/capture.mjs`);
const REPORT = JSON.parse(read(`${EVIDENCE_DIR}/capture-report.json`)) as {
  title: string;
  baselineCommit: string;
  baselineShort: string;
  afterCommit: string;
  afterShort: string;
  afterPatch: string;
  afterPatchSha256: string;
  provenance: {
    before: {
      commit: string;
      productTreeSha256: string;
      fileCount: number;
      indices: Record<string, string>;
      hubSha256: string;
      gamepadControlsSha256: string;
    };
    after: {
      commit: string;
      productTreeSha256: string;
      fileCount: number;
      indices: Record<string, string>;
      hubSha256: string;
      gamepadControlsSha256: string;
    };
  };
  captureCommand: string;
  engine: string;
  browserVersion: string;
  theme: string;
  reducedMotion: string;
  locale: string;
  timezone: string;
  page: string;
  cardTopOffset: number;
  beforePort: number;
  afterPort: number;
  viewports: readonly {
    kind: string;
    name: string;
    width: number;
    height: number;
  }[];
  games: readonly {
    id: string;
    title: string;
    hint: string;
    expectedCardGenre: { before: string; after: string };
  }[];
  records: readonly {
    name: string;
    phase: 'before' | 'after';
    game: string;
    title: string;
    viewport: string;
    viewportPixels: { width: number; height: number };
    clip: { x: number; y: number; width: number; height: number };
    dpr: number;
    png: { width: number; height: number };
    sha256: string;
    expectedGenre: string;
    state: {
      title: string;
      h1: string;
      cardHref: string | null;
      cardGenre: string;
      cardText: string;
      cardRect: {
        top: number;
        bottom: number;
        left: number;
        right: number;
        width: number;
        height: number;
      } | null;
      viewport: { width: number; height: number };
      overflow: { scrollWidth: number; clientWidth: number };
    };
    assertions: {
      cardVisible: boolean;
      cardFullyInViewport: boolean;
      controlsBefore: boolean;
      controlsAfter: boolean;
      gamepadHintBefore: boolean;
      gamepadHintAfter: boolean;
      noHorizontalOverflow: boolean;
      pageErrors: number;
    };
  }[];
};

function headingLevel(line: string): number | null {
  const match = /^(#{1,6})\s+\S/u.exec(line.trim());
  return match?.[1] === undefined ? null : match[1].length;
}

function sectionBody(text: string, heading: string): string | null {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) return null;
  const level = headingLevel(heading);
  if (level === null) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const candidate = headingLevel(lines[index] ?? '');
    if (candidate !== null && candidate <= level) {
      end = index;
      break;
    }
  }
  return lines.slice(start + 1, end).join('\n').trim();
}

function recordFor(name: string) {
  const record = REPORT.records.find((candidate) => candidate.name === name);
  if (record === undefined) {
    throw new Error(`missing report record ${name}`);
  }
  return record;
}

function expectImmutableGithubLinks(markdown: string): void {
  const urls = [...markdown.matchAll(/\]\((https:\/\/[^)]+)\)/gu)].map(
    (match) => match[1] ?? '',
  );
  expect(urls.length).toBeGreaterThan(0);
  // The evidence README links several files at the same pinned commit.
  // Resolve each unique ref's origin/main reachability once instead of
  // spawning the same git queries again for every file link; every URL still
  // goes through the immutable-ref and historical-commit assertions below.
  const reachabilityByRef = new Map<string, string>();
  for (const url of urls) {
    const match =
      /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//u.exec(
        url,
      );
    expect(match, `unexpected GitHub URL ${url}`).not.toBeNull();
    const ref = match?.[1] ?? '';
    expect(
      ref === 'main' || /^[0-9a-f]{7,40}$/u.test(ref),
      `non-immutable evidence ref ${ref} in ${url}`,
    ).toBe(true);
    expect(
      url.includes(HISTORICAL_AFTER_COMMIT),
      `historical After commit must not be a source link: ${url}`,
    ).toBe(false);
    if (ref === 'main') {
      continue;
    }
    let reachability = reachabilityByRef.get(ref);
    if (reachability === undefined) {
      reachability = checkEvidenceReproPin(ref, { root: ROOT }).status;
      reachabilityByRef.set(ref, reachability);
    }
    expect(reachability, `README link commit ${ref}`).not.toBe('unreachable');
  }
  expect(markdown).not.toContain('blob/agent/');
}

function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    }).status === 0
  );
}

const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  checkEvidenceReproPin(BASELINE_COMMIT, { root: ROOT }).status === 'reachable' &&
  gitSucceeds(['cat-file', '-e', `${BASELINE_COMMIT}^{commit}`]) &&
  gitSucceeds(['archive', '--format=tar', BASELINE_COMMIT]);

describe('evidence/plan-1879 inventory and provenance', () => {
  it('keeps the complete evidence directory and no copied screenshots', () => {
    const files = readdirSync(join(ROOT, EVIDENCE_DIR)).sort();
    expect(files).toEqual(EVIDENCE_FILES);
    for (const png of EXPECTED_PNGS) {
      expect(exists(`${EVIDENCE_DIR}/${png.name}`)).toBe(true);
    }
    const docsPngs = readdirSync(join(ROOT, 'docs', 'screenshots')).filter(
      (name) => name.endsWith('.png'),
    );
    for (const png of EXPECTED_PNGS) {
      expect(docsPngs).not.toContain(png.name);
    }
    for (const name of readdirSync(join(ROOT, 'docs', 'screenshots'))) {
      if (!name.startsWith('capture-sha256-manifest') || !name.endsWith('.json')) {
        continue;
      }
      const manifest = read(`docs/screenshots/${name}`);
      for (const png of EXPECTED_PNGS) {
        expect(manifest).not.toContain(png.name);
      }
    }
  });

  it('commits the reproducible After patch with its recorded sha256', () => {
    const bytes = readFileSync(join(ROOT, AFTER_PATCH));
    expect(
      createHash('sha256').update(bytes).digest('hex'),
      `${AFTER_PATCH_FILE} sha256`,
    ).toBe(AFTER_PATCH_SHA256);
    expect(README, 'README documents the patch path').toContain(AFTER_PATCH);
    expect(README, 'README documents the patch sha256').toContain(
      AFTER_PATCH_SHA256,
    );
    expect(CAPTURE_SOURCE).toContain(`'${AFTER_PATCH}'`);
    expect(CAPTURE_SOURCE).toContain(`'${AFTER_PATCH_SHA256}'`);
  });

  it('pins the fixed Before and After commits and every source hash', () => {
    expect(REPORT.baselineCommit).toBe(BASELINE_COMMIT);
    expect(REPORT.baselineShort).toBe(BASELINE_COMMIT.slice(0, 8));
    expect(REPORT.afterCommit).toBe(AFTER_COMMIT);
    expect(REPORT.afterShort).toBe(AFTER_COMMIT.slice(0, 8));
    expect(REPORT.afterPatch).toBe(AFTER_PATCH);
    expect(REPORT.afterPatchSha256).toBe(AFTER_PATCH_SHA256);
    expect(REPORT.provenance.before.commit).toBe(BASELINE_COMMIT);
    expect(REPORT.provenance.after.commit).toBe(AFTER_COMMIT);
    expect(REPORT.provenance.before.productTreeSha256).toBe(
      BEFORE_PRODUCT_TREE_SHA256,
    );
    expect(REPORT.provenance.after.productTreeSha256).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    expect(REPORT.provenance.before.fileCount).toBe(PRODUCT_FILE_COUNT);
    expect(REPORT.provenance.after.fileCount).toBe(PRODUCT_FILE_COUNT);
    expect(REPORT.provenance.before.indices).toEqual(INDEX_SHA256.before);
    expect(REPORT.provenance.after.indices).toEqual(INDEX_SHA256.after);
    expect(REPORT.provenance.before.hubSha256).toBe(HUB_SHA256);
    expect(REPORT.provenance.after.hubSha256).toBe(HUB_SHA256);
    expect(REPORT.provenance.before.gamepadControlsSha256).toBe(
      GAMEPAD_CONTROLS_SHA256,
    );
    expect(REPORT.provenance.after.gamepadControlsSha256).toBe(
      GAMEPAD_CONTROLS_SHA256,
    );
    expect(CAPTURE_SOURCE).toContain(`'${BASELINE_COMMIT}'`);
    expect(CAPTURE_SOURCE).toContain(`'${AFTER_COMMIT}'`);
    expect(CAPTURE_SOURCE).toContain(`'${BEFORE_PRODUCT_TREE_SHA256}'`);
    expect(CAPTURE_SOURCE).toContain(`'${AFTER_PRODUCT_TREE_SHA256}'`);
    expect(CAPTURE_SOURCE).toContain(`${PRODUCT_FILE_COUNT}`);
    expect(CAPTURE_SOURCE).toContain(`'${HUB_SHA256}'`);
    expect(CAPTURE_SOURCE).toContain(`'${GAMEPAD_CONTROLS_SHA256}'`);
    expect(CAPTURE_SOURCE).not.toContain(
      `const AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}';`,
    );
    expect(CAPTURE_SOURCE).not.toContain(
      `git archive ${HISTORICAL_AFTER_COMMIT}`,
    );
    expect(CAPTURE_SOURCE).toContain(
      `git apply --unidiff-zero --directory=.plan/plan-1879-after ${AFTER_PATCH}`,
    );
    expect(CAPTURE_SOURCE).toContain(
      'git apply --unidiff-zero --directory=${root} ${AFTER_PATCH}',
    );
    for (const hash of Object.values(INDEX_SHA256.before)) {
      expect(CAPTURE_SOURCE).toContain(hash);
    }
    for (const hash of Object.values(INDEX_SHA256.after)) {
      expect(CAPTURE_SOURCE).toContain(hash);
    }
    expect(README).toContain(BASELINE_COMMIT);
    expect(README).toContain(AFTER_COMMIT);
    expect(README).toContain(HISTORICAL_AFTER_COMMIT);
    expect(README).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(README).toContain(AFTER_PRODUCT_TREE_SHA256);
    for (const hash of Object.values(INDEX_SHA256.before)) {
      expect(README).toContain(hash);
    }
    for (const hash of Object.values(INDEX_SHA256.after)) {
      expect(README).toContain(hash);
    }
    expect(README).toContain(HUB_SHA256);
    expect(README).toContain(GAMEPAD_CONTROLS_SHA256);
  });

  it('keeps every README reproduction pin reachable from origin/main', () => {
    const archivePins = extractEvidenceReproPins(README);
    expect(archivePins.map((pin) => pin.commit)).toEqual([BASELINE_COMMIT]);
    const pins = extractAllEvidenceReproPins(README);
    expect(pins.map((pin) => pin.commit)).toEqual([BASELINE_COMMIT]);
    expect(pins.every((pin) => pin.kind === 'git-archive')).toBe(true);
    expect(README).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(README).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
    expect(README).not.toContain(`--after-commit=${HISTORICAL_AFTER_COMMIT}`);
    expect(README).toContain(
      `git apply --unidiff-zero --directory=.plan/plan-1879-after ${AFTER_PATCH}`,
    );
    // `unknown` (shallow / missing history) is skipped; an unreachable pin
    // throws inside the helper and fails this guard.
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  }, 20_000);

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'applies after-product.patch to the pinned baseline and reproduces the historical product tree',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-1879-'));
      try {
        const extracted = spawnSync(
          'sh',
          [
            '-c',
            `git archive ${BASELINE_COMMIT} | tar -x -C ${JSON.stringify(temp)}`,
          ],
          { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
        );
        expect(extracted.status, extracted.stderr).toBe(0);
        const beforeDigest = computeProductTreeDigest(temp);
        expect(beforeDigest.sha256).toBe(BEFORE_PRODUCT_TREE_SHA256);
        expect(Object.keys(beforeDigest.files)).toHaveLength(
          PRODUCT_FILE_COUNT,
        );
        const applied = spawnSync(
          'git',
          ['apply', '--unidiff-zero', join(ROOT, AFTER_PATCH)],
          { cwd: temp, encoding: 'utf8', timeout: 120_000 },
        );
        expect(applied.status, applied.stderr).toBe(0);
        const digest = computeProductTreeDigest(temp);
        expect(digest.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
        expect(Object.keys(digest.files)).toHaveLength(PRODUCT_FILE_COUNT);
        for (const [gameId, expected] of Object.entries(INDEX_SHA256.after)) {
          expect(
            createHash('sha256')
              .update(readFileSync(join(temp, 'src', 'games', gameId, 'index.ts')))
              .digest('hex'),
            `${gameId} patched index.ts sha256`,
          ).toBe(expected);
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it('uses the same hub scene and shared gamepad hints for all six games', () => {
    expect(REPORT.page).toBe('#/');
    expect(REPORT.cardTopOffset).toBe(96);
    expect(REPORT.engine).toBe('chromium');
    expect(REPORT.browserVersion).toBe('156.0.8078.80');
    expect(REPORT.theme).toBe('dark');
    expect(REPORT.reducedMotion).toBe('reduce');
    expect(REPORT.locale).toBe('zh-CN');
    expect(REPORT.timezone).toBe('UTC');
    expect(REPORT.viewports).toEqual([
      {
        kind: 'desktop',
        name: 'desktop-1440x1000',
        width: 1440,
        height: 1000,
      },
    ]);
    expect(REPORT.captureCommand).toBe(CAPTURE_COMMAND);
    expect(README).toContain(CAPTURE_COMMAND);
    expect(README).toContain(REPORT.browserVersion);
    expect(README).toContain('不是 mockup');
    expect(CAPTURE_SOURCE).toContain('page.screenshot');
    expect(CAPTURE_SOURCE).toContain('clip');
    expect(REPORT.games.map((game) => game.id)).toEqual([
      ...GAMEPAD_GAME_IDS,
    ]);
    for (const game of REPORT.games) {
      expect(game.title).toBe(GAME_TITLES[game.id]);
      expect(game.hint).toBe(GAMEPAD_HINTS[game.id as keyof typeof GAMEPAD_HINTS]);
      expect(game.expectedCardGenre.before).not.toContain('手柄：');
      expect(game.expectedCardGenre.after).toContain(`手柄：${game.hint}`);
      expect(README).toContain(game.hint);
    }
    const hintsTable = sectionBody(README, '## 六款游戏 After 追加的手柄提示');
    expect(hintsTable).not.toBeNull();
    for (const gameId of GAMEPAD_GAME_IDS) {
      expect(hintsTable).toContain(`（\`${gameId}\`）`);
      expect(hintsTable).toContain(GAMEPAD_HINTS[gameId]);
    }
    expect(REPORT.records.map((record) => record.phase)).toEqual([
      ...Array.from({ length: 6 }, () => 'before'),
      ...Array.from({ length: 6 }, () => 'after'),
    ]);
    expect(REPORT.records.slice(0, 6).map((record) => record.game)).toEqual([
      ...GAMEPAD_GAME_IDS,
    ]);
    expect(REPORT.records.slice(6).map((record) => record.game)).toEqual([
      ...GAMEPAD_GAME_IDS,
    ]);
  });
});

describe('evidence/plan-1879 PNGs and page assertions', () => {
  it('pins every PNG, clip, hash and README row', () => {
    for (const expected of EXPECTED_PNGS) {
      const path = `${EVIDENCE_DIR}/${expected.name}`;
      const buffer = readFileSync(join(ROOT, path));
      expect(buffer.readUInt32BE(16), `${expected.name} width`).toBe(
        expected.width,
      );
      expect(buffer.readUInt32BE(20), `${expected.name} height`).toBe(
        expected.height,
      );
      expect(statSync(join(ROOT, path)).size, `${expected.name} bytes`).toBe(
        expected.bytes,
      );
      expect(
        createHash('sha256').update(buffer).digest('hex'),
        `${expected.name} sha256`,
      ).toBe(expected.sha256);
      expect(README).toContain(`\`${expected.name}\``);
      expect(README).toContain(`${expected.width}×${expected.height}`);
      expect(README).toContain(String(expected.bytes));
      expect(README).toContain(expected.sha256);
      expect(README).toContain(`](${expected.name})`);

      const record = recordFor(expected.name);
      expect(record.phase).toBe(expected.phase);
      expect(record.game).toBe(expected.game);
      expect(record.title).toBe(GAME_TITLES[expected.game]);
      expect(record.viewport).toBe('desktop-1440x1000');
      expect(record.viewportPixels).toEqual({ width: 1440, height: 1000 });
      expect(record.dpr).toBe(1);
      expect(record.png).toEqual({
        width: expected.width,
        height: expected.height,
      });
      expect(record.sha256).toBe(expected.sha256);
      expect(record.clip.x).toBeGreaterThanOrEqual(0);
      expect(record.clip.y).toBeGreaterThanOrEqual(0);
      expect(record.clip.width).toBeGreaterThan(0);
      expect(record.clip.height).toBeGreaterThan(0);
      expect(record.clip.x + record.clip.width).toBeLessThanOrEqual(1440);
      expect(record.clip.y + record.clip.height).toBeLessThanOrEqual(1000);
      expect(record.clip.width).toBe(expected.width);
      expect(record.clip.height).toBe(expected.height);
      expect(record.state.cardHref).toBe(`#/games/${expected.game}`);
      expect(record.state.cardGenre).toBe(record.expectedGenre);
      expect(record.state.viewport).toEqual({ width: 1440, height: 1000 });
      expect(record.state.overflow.scrollWidth).toBeLessThanOrEqual(
        record.state.overflow.clientWidth,
      );
      const rect = record.state.cardRect;
      expect(rect, `${expected.name} cardRect`).not.toBeNull();
      if (rect === null) continue;
      expect(rect.left).toBeGreaterThanOrEqual(record.clip.x);
      expect(rect.top).toBeGreaterThanOrEqual(record.clip.y);
      expect(rect.right).toBeLessThanOrEqual(record.clip.x + record.clip.width);
      expect(rect.bottom).toBeLessThanOrEqual(
        record.clip.y + record.clip.height,
      );
      expect(rect.top).toBeGreaterThanOrEqual(0);
      expect(rect.bottom).toBeLessThanOrEqual(1001);
      expect(record.assertions).toMatchObject({
        cardVisible: true,
        cardFullyInViewport: true,
        controlsBefore: expected.phase === 'before',
        controlsAfter: expected.phase === 'after',
        gamepadHintBefore: expected.phase === 'before',
        gamepadHintAfter: expected.phase === 'after',
        noHorizontalOverflow: true,
        pageErrors: 0,
      });
      const hint = GAMEPAD_HINTS[expected.game as keyof typeof GAMEPAD_HINTS];
      if (expected.phase === 'before') {
        expect(record.state.cardGenre).not.toContain('手柄：');
        expect(record.state.cardText).not.toContain(`手柄：${hint}`);
      } else {
        expect(record.state.cardGenre).toContain(`手柄：${hint}`);
        expect(record.state.cardText).toContain(`手柄：${hint}`);
        expect(record.expectedGenre.endsWith(` · 手柄：${hint}`)).toBe(true);
      }
    }
  });

  it('derives card assertion flags from probed state instead of phase constants', () => {
    for (const record of REPORT.records) {
      const game = REPORT.games.find((candidate) => candidate.id === record.game);
      expect(game, `report game ${record.game}`).toBeDefined();
      if (game === undefined) continue;
      const hint = GAMEPAD_HINTS[record.game as keyof typeof GAMEPAD_HINTS];
      expect(
        record.assertions.controlsBefore,
        `${record.name} controlsBefore`,
      ).toBe(record.state.cardGenre === game.expectedCardGenre.before);
      expect(record.assertions.controlsAfter, `${record.name} controlsAfter`).toBe(
        record.state.cardGenre === game.expectedCardGenre.after,
      );
      expect(
        record.assertions.gamepadHintBefore,
        `${record.name} gamepadHintBefore`,
      ).toBe(
        !record.state.cardGenre.includes('手柄：') &&
          !record.state.cardText.includes('手柄：'),
      );
      expect(
        record.assertions.gamepadHintAfter,
        `${record.name} gamepadHintAfter`,
      ).toBe(
        record.state.cardGenre.includes(`手柄：${hint}`) &&
          record.state.cardText.includes(`手柄：${hint}`),
      );
    }
    expect(CAPTURE_SOURCE).not.toMatch(/controlsBefore:\s*phase\s*===/u);
    expect(CAPTURE_SOURCE).not.toMatch(/controlsAfter:\s*phase\s*===/u);
    expect(CAPTURE_SOURCE).not.toMatch(/gamepadHintBefore:\s*phase\s*===/u);
    expect(CAPTURE_SOURCE).not.toMatch(/gamepadHintAfter:\s*phase\s*===/u);
  });

  // Resolving the README's pinned source links against origin/main needs git
  // in the repository root; on a loaded host that can overrun Vitest's 5000ms
  // default even though the links are valid, so this guard gets explicit
  // headroom like the other evidence reachability guards.
  it('keeps README image links resolvable and source links immutable', () => {
    const imageTargets = [
      ...README.matchAll(/!\[[^\]]*\]\(([^)]+)\)/gu),
    ].map((match) => match[1] ?? '');
    expect(imageTargets.sort()).toEqual(
      EXPECTED_PNGS.map((png) => png.name).sort(),
    );
    for (const target of imageTargets) {
      expect(exists(`${EVIDENCE_DIR}/${target}`)).toBe(true);
    }
    expect(exists(`${EVIDENCE_DIR}/capture-report.json`)).toBe(true);
    expect(README).toContain('../../tests/unit/evidence-plan-1879.test.ts');
    expect(README).toContain(`./${AFTER_PATCH_FILE}`);
    expect(README).toContain(AFTER_PATCH);
    expect(README).not.toContain(`blob/${HISTORICAL_AFTER_COMMIT}`);
    expectImmutableGithubLinks(README);
    for (const match of README.matchAll(/\]\(([^)]+)\)/gu)) {
      const target = match[1] ?? '';
      if (/^[a-z][a-z0-9+.-]*:/iu.test(target) || target.startsWith('#')) {
        continue;
      }
      const path = target.split('#')[0] ?? '';
      if (path.length === 0) {
        continue;
      }
      expect(
        existsSync(resolve(ROOT, EVIDENCE_DIR, path)),
        `README link ${target}`,
      ).toBe(true);
    }
    for (const gameId of GAMEPAD_GAME_IDS) {
      expect(README).toContain(
        `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/games/${gameId}/index.ts`,
      );
    }
    expect(README).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/app/hub.ts`,
    );
    expect(README).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/share/gamepad-controls.ts`,
    );
  }, 60_000);
});
