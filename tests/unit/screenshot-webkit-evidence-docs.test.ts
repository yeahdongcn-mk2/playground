import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROOT_README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const SCREENSHOTS_README = readFileSync(
  join(ROOT, 'docs', 'screenshots', 'README.md'),
  'utf8',
);

const HISTORICAL_HEADING = '## 历史 After 证据与当前构建不一致（Issue #137）';
const WEBKIT_PHONE_HEADING =
  '## webkit-phone：t1–t3 稳定场景的 WebKit 手机端截图（Issue #100 / t4）';
const WEBKIT_NARROW_HEADING =
  '## webkit-narrow：扫雷窄屏首屏契约的 WebKit 矩阵（Issue #83 / 子任务 1）';
const WEBKIT_HISTORICAL_TITLE = 'WebKit 历史证据（Issue #137 / #120）';
const WEBKIT_HISTORICAL_HEADING = `### ${WEBKIT_HISTORICAL_TITLE}`;
const CAPTURE_COMMIT = '498a14f';
const ISSUE_199_URL = 'https://github.com/yeahdongcn-mk2/playground/issues/199';
const CONTAINER_IMAGE = 'mcr.microsoft.com/playwright:v1.64.1-noble';

/** The text of one level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** The text of one level-3 subsection, up to the next level-2/3 heading. */
function subsection(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing subsection: ${heading}`);
  }
  const nextLevel2 = text.indexOf('\n## ', start + heading.length);
  const nextLevel3 = text.indexOf('\n### ', start + heading.length);
  const candidates = [nextLevel2, nextLevel3].filter((index) => index >= 0);
  const end = candidates.length === 0 ? text.length : Math.min(...candidates);
  return text.slice(start, end);
}

/** The text of one top-level bullet, up to the next top-level bullet. */
function topLevelBullet(text: string, prefix: string): string {
  const start = text.indexOf(prefix);
  if (start < 0) {
    throw new Error(`missing top-level bullet: ${prefix}`);
  }
  const end = text.indexOf('\n- ', start + prefix.length);
  return text.slice(start, end === -1 ? undefined : end);
}

const HISTORICAL = section(SCREENSHOTS_README, HISTORICAL_HEADING);
const WEBKIT_PHONE = section(SCREENSHOTS_README, WEBKIT_PHONE_HEADING);
const WEBKIT_NARROW = section(SCREENSHOTS_README, WEBKIT_NARROW_HEADING);
const WEBKIT_HISTORICAL = subsection(WEBKIT_PHONE, WEBKIT_HISTORICAL_HEADING);

const BREAKOUT_COLLECTED = [
  'after-breakout-ready-webkit.png',
  'after-breakout-levelclear-webkit.png',
  'after-breakout-gameover-webkit.png',
];
const BREAKOUT_COLLECTED_SHA256 = new Map([
  [
    'after-breakout-ready-webkit.png',
    '5d4bc49262d3f0ca8c7a889a6b96c173a7dde01f584dd23d69aab89f7b8b2471',
  ],
  [
    'after-breakout-levelclear-webkit.png',
    '1b9b358396397a4c7bdec2c15ce092e437adf026bb508708701008acb71e06d5',
  ],
  [
    'after-breakout-gameover-webkit.png',
    '7ea0a97a63d22859fb6c5c27b7af26425516330bbb7768fe9ec9659b5ae9c761',
  ],
]);
const BREAKOUT_CAPTURE_COMMIT = 'e879bfd5ed7955bc53acb68bfbb00b890dcdc830';
const MINESWEEPER_COLLECTED = [
  'after-minesweeper-ready-webkit.png',
  'after-minesweeper-playing-webkit.png',
  'after-minesweeper-lost-webkit.png',
  'after-minesweeper-won-webkit.png',
];
const MINESWEEPER_COLLECTED_SHA256 = new Map([
  [
    'after-minesweeper-ready-webkit.png',
    '56c3f68d51c643d9e23a3e5a17d99b44b9da47c52d0cca451080ec3dc878fe0a',
  ],
  [
    'after-minesweeper-playing-webkit.png',
    'b64d959f12a3b8a08a0757d8cf1ae4875a21a3d96a6df8a28c4a81ca9290d9fb',
  ],
  [
    'after-minesweeper-lost-webkit.png',
    'a17e0dc97a7e618c414e9c1974ce312dcc894e0cc0fd8b090ac68dd612df6c4b',
  ],
  [
    'after-minesweeper-won-webkit.png',
    '6f39d5d1d4118d87e310f6497f524682400c3433392840fe27dfee7c1eb59eeb',
  ],
]);
/**
 * Capture commits per state (Issue #825): ready / playing kept their #318 t1
 * bytes, while the fixed terminal layer (#826) changed lost / won, so those
 * two were recaptured from the new baseline build.
 */
const MINESWEEPER_READY_PLAYING_CAPTURE_COMMIT =
  '5115db16d93a75636de679102a65f83e50c4cf6b';
const MINESWEEPER_TERMINAL_CAPTURE_COMMIT =
  '9c3a7c520d016db3f781a567ec5b3e3ac7aa3f58';
const MINESWEEPER_CAPTURE_COMMITS = new Map([
  [
    'after-minesweeper-ready-webkit.png',
    MINESWEEPER_READY_PLAYING_CAPTURE_COMMIT,
  ],
  [
    'after-minesweeper-playing-webkit.png',
    MINESWEEPER_READY_PLAYING_CAPTURE_COMMIT,
  ],
  ['after-minesweeper-lost-webkit.png', MINESWEEPER_TERMINAL_CAPTURE_COMMIT],
  ['after-minesweeper-won-webkit.png', MINESWEEPER_TERMINAL_CAPTURE_COMMIT],
]);
const NARROW_DRIFT = [
  'after-minesweeper-webkit-narrow-320x640.png',
  'after-minesweeper-webkit-narrow-360x640.png',
  'after-minesweeper-webkit-narrow-375x667.png',
  'after-minesweeper-webkit-narrow-412x839.png',
];
const DRIFTED = [...NARROW_DRIFT];
const DETERMINISTIC = [
  'after-breakout-playing-webkit.png',
  'after-2048-playing-webkit.png',
  'after-2048-gameover-webkit.png',
  'after-hub-webkit.png',
  'after-snake-webkit.png',
];
const HUB = 'after-hub-webkit.png';
const HUB_SHA256 =
  '9f34bbd572baff94e78da26e2f8bee3012cac58687049d497d136d2bd9f304fe';
const HUB_CAPTURE_COMMIT =
  'e879bfd5ed7955bc53acb68bfbb00b890dcdc830';
const SNAKE = 'after-snake-webkit.png';
const SNAKE_SHA256 =
  '17f5b15af8a9967f265681e7b85b317715783530f37ac5e7ab89f4323f369263';
const SNAKE_CAPTURE_COMMIT =
  'e879bfd5ed7955bc53acb68bfbb00b890dcdc830';
const MINESWEEPER_SCORES = 'after-minesweeper-scores-webkit.png';
const MINESWEEPER_SCORES_SHA256 =
  'b96cd4e713a53795bed7e048678246fbc70f93ecc084a2f71191ded4dc8cbe61';
const MINESWEEPER_SCORES_CAPTURE_COMMIT =
  'e879bfd5ed7955bc53acb68bfbb00b890dcdc830';
const SNAKE_CONTAINER_COMMAND =
  'npm run screenshots:container -- screenshots:snake:webkit';
const SNAKE_ACCEPTANCE = topLevelBullet(
  WEBKIT_HISTORICAL,
  '- 贪食蛇并发负载验收（Issue #342 t1）',
);

/**
 * The indented children of one top-level bullet.
 *
 * Collecting every `  - ` line cannot tell which parent a child belongs to,
 * so a new top-level bullet inserted between the drift parent and its children
 * would silently reparent them. This helper stops at the next top-level bullet
 * and is what the drift assertions use.
 */
function childBullets(text: string, parentPrefix: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`- ${parentPrefix}`));
  if (start < 0) {
    throw new Error(`missing parent bullet: ${parentPrefix}`);
  }
  const children: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('  - ')) {
      children.push(line);
      continue;
    }
    if (line.trim() === '') {
      continue;
    }
    break;
  }
  return children.join('\n');
}

describe('WebKit historical evidence docs (Issue #137)', () => {
  it('records the #120 capture commit and the reviewed t2/t3/t4 re-shots', () => {
    expect(WEBKIT_HISTORICAL).toContain(CAPTURE_COMMIT);
    expect(WEBKIT_HISTORICAL).toContain('#120');
    expect(WEBKIT_HISTORICAL).toContain(
      'https://github.com/yeahdongcn-mk2/playground/commit/498a14fb2c7faf426ae79381f433b64f2a18586e',
    );
    expect(WEBKIT_HISTORICAL).toContain('9c39e68');
    expect(WEBKIT_HISTORICAL).toContain('重新捕获');
    expect(WEBKIT_HISTORICAL).toContain('t1 只重拍扫雷');
    expect(WEBKIT_HISTORICAL).toContain('只重拍扫雷最高用时榜');
    expect(WEBKIT_HISTORICAL).toContain('t3 只重拍大厅与贪食蛇');
    expect(WEBKIT_HISTORICAL).toContain('t4 只重拍打砖块');
    expect(WEBKIT_HISTORICAL).toContain('ready 增加首屏重绘接缝');
    expect(WEBKIT_HISTORICAL).toContain('其余已提交 PNG 不改动');
  });

  it('lists the drifted webkit-narrow artifacts', () => {
    for (const file of DRIFTED) {
      expect(WEBKIT_HISTORICAL).toContain(file);
      expect(childBullets(WEBKIT_HISTORICAL, '已报告的漂移产物')).toContain(file);
    }
    expect(WEBKIT_HISTORICAL).toContain('已报告的漂移产物');
    // The breakout READY / levelclear / gameover re-shots are collected, so they
    // must leave the drift list instead of being reported twice.
    for (const file of BREAKOUT_COLLECTED) {
      expect(childBullets(WEBKIT_HISTORICAL, '已报告的漂移产物')).not.toContain(file);
    }
    // The four minesweeper WebKit phone states are collected by Issue #318 t1,
    // so they must leave the drift bullet instead of being reported twice.
    for (const file of MINESWEEPER_COLLECTED) {
      expect(childBullets(WEBKIT_HISTORICAL, '已报告的漂移产物')).not.toContain(file);
    }
  });

  it('keeps the fixed 2048 drift out of the still-drifted parent', () => {
    // The three drifted bullets must stay under "已报告的漂移产物"; the fixed
    // 2048 ready note is a separate top-level bullet after them. Slicing from
    // the parent to the fixed note proves the children were not reparented,
    // even if the prose inside a child changes.
    const parent = WEBKIT_HISTORICAL.indexOf('- 已报告的漂移产物');
    const fixed = WEBKIT_HISTORICAL.indexOf(
      '- 曾修复但负载下仍会漂移、现已移出清单',
    );
    expect(parent).toBeGreaterThan(-1);
    expect(fixed).toBeGreaterThan(parent);
    const between = WEBKIT_HISTORICAL.slice(parent, fixed);
    for (const file of DRIFTED) {
      expect(between).toContain(file);
    }
    expect(
      childBullets(WEBKIT_HISTORICAL, '曾修复但负载下仍会漂移、现已移出清单'),
    ).toBe('');
  });

  it('keeps the same-environment deterministic WebKit captures out of the drift list', () => {
    expect(WEBKIT_HISTORICAL).toContain('不在');
    expect(WEBKIT_HISTORICAL).toContain('确定性接缝');
    const reported = childBullets(WEBKIT_HISTORICAL, '已报告的漂移产物');
    for (const file of DETERMINISTIC) {
      expect(WEBKIT_HISTORICAL).toContain(file);
      expect(reported).not.toContain(file);
    }
    expect(WEBKIT_HISTORICAL).toContain('ac0ae4cb');
    expect(WEBKIT_HISTORICAL).toContain('4d235d6d');
    // The #1208 t3 values remain labelled as the earlier record.
    expect(WEBKIT_HISTORICAL).toContain('94b72d51');
    expect(WEBKIT_HISTORICAL).toContain('286bf7da');
  });

  it('records the #1358 t2 2048 settlement recapture in the manifest and committed PNGs', () => {
    expect(WEBKIT_HISTORICAL).toContain('#1358');
    expect(WEBKIT_HISTORICAL).toContain(
      '53d9038d35cebea278cbe07ace101cc99d2ffc49',
    );
    const manifest = JSON.parse(
      readFileSync(
        join(ROOT, 'docs', 'screenshots', 'capture-sha256-manifest.json'),
        'utf8',
      ),
    ) as {
      captures: Array<{
        file: string;
        sha256: string;
        command: string;
        provenance: { captureCommit: string };
      }>;
    };
    const expected = [
      [
        'after-2048-playing-webkit.png',
        'ac0ae4cbee6da268245ac7d5db327deb0f2fa6177a23210db49c77d1fdaf9208',
      ],
      [
        'after-2048-gameover-webkit.png',
        '4d235d6dfaf10bd8c63ea544759e8c71d381a9ee807017aec2ac1fd988c4a0a1',
      ],
    ] as const;
    for (const [file, sha256] of expected) {
      const committed = createHash('sha256')
        .update(readFileSync(join(ROOT, 'docs', 'screenshots', file)))
        .digest('hex');
      expect(committed, `${file} committed bytes`).toBe(sha256);
      const capture = manifest.captures.find((entry) => entry.file === file);
      expect(capture, `missing manifest entry for ${file}`).toBeDefined();
      expect(capture?.sha256, `${file} manifest bytes`).toBe(sha256);
      expect(capture?.command).toBe(
        'npm run screenshots:container -- screenshots:2048:webkit',
      );
      expect(capture?.provenance.captureCommit).toBe(
        '53d9038d35cebea278cbe07ace101cc99d2ffc49',
      );
      expect(WEBKIT_HISTORICAL).toContain(sha256);
    }
  });

  it('records the fixed-then-load-dependent 2048 ready drift and its exclusion', () => {
    expect(WEBKIT_HISTORICAL).toContain(
      '曾修复但负载下仍会漂移、现已移出清单',
    );
    expect(WEBKIT_HISTORICAL).toContain('after-2048-ready-webkit.png');
    expect(WEBKIT_HISTORICAL).toContain('4f488a3e');
    expect(WEBKIT_HISTORICAL).toContain('1833 像素');
    expect(WEBKIT_HISTORICAL).toContain('每通道最大 1');
    expect(WEBKIT_HISTORICAL).toContain('sticky 站点页眉文字带');
    expect(WEBKIT_HISTORICAL).toContain('滚动往返');
    expect(WEBKIT_HISTORICAL).toContain(
      'b22ab6a22c451d695eb0a82194b1e91bb5e285eaea14b0e0ef52ebb7a8dc342e',
    );
    // #1208 t3's ready hash stays in the labelled historical record.
    expect(WEBKIT_HISTORICAL).toContain(
      '4f3647d84c71ce7405d54a2c52d48b85294f9cf646d54185af78d8725ff33a04',
    );
    expect(WEBKIT_HISTORICAL).toContain('移出 sha256 清单');
    expect(WEBKIT_HISTORICAL).toContain('20 页 fresh-page 重采样');
    expect(WEBKIT_HISTORICAL).toContain('672285de');
    expect(WEBKIT_HISTORICAL).toContain('d8a808b0');
    expect(WEBKIT_HISTORICAL).toContain('1f45d828');
    expect(WEBKIT_HISTORICAL).toContain('单页 `{ stable: true }` 两帧门禁');
    expect(WEBKIT_HISTORICAL).toContain('playing 条目');
    expect(WEBKIT_HISTORICAL).toContain('capture-sha256-manifest.json');
    expect(WEBKIT_HISTORICAL).not.toContain('不再是历史漂移证据');
    expect(childBullets(WEBKIT_HISTORICAL, '已报告的漂移产物')).not.toContain(
      'after-2048-ready-webkit.png',
    );
  });

  it('documents the local EGL requirement and the Playwright container recheck', () => {
    expect(WEBKIT_HISTORICAL).toContain('__EGL_VENDOR_LIBRARY_FILENAMES');
    expect(WEBKIT_HISTORICAL).toContain('EGL_PLATFORM=surfaceless');
    expect(WEBKIT_HISTORICAL).toContain('LIBGL_ALWAYS_SOFTWARE=1');
    expect(WEBKIT_HISTORICAL).toContain(CONTAINER_IMAGE);
    expect(WEBKIT_HISTORICAL).toContain('ready 0.0113%（113 px）');
    expect(WEBKIT_HISTORICAL).toContain('ready 还会出现 1.1264%（11270 px）');
    expect(WEBKIT_HISTORICAL).toContain('574 px');
    expect(WEBKIT_HISTORICAL).toContain('210 px');
    expect(WEBKIT_HISTORICAL).toContain('236 px');
    expect(WEBKIT_HISTORICAL).toContain('playing 0.06%');
    expect(WEBKIT_HISTORICAL).toContain('lost 0.02%');
    expect(WEBKIT_HISTORICAL).toContain('won 0.02%');
    expect(WEBKIT_HISTORICAL).toContain('10 / 14 / 12 / 12');
    expect(WEBKIT_HISTORICAL).toContain('两种结果互差 11157 px（每通道最大 1）');
    expect(WEBKIT_HISTORICAL).toContain('返工后');
    expect(WEBKIT_HISTORICAL).toContain('连续 3 跑');
    expect(WEBKIT_HISTORICAL).toContain('跨进程变体');
    expect(WEBKIT_HISTORICAL).toContain('待重绘帧');
    expect(WEBKIT_HISTORICAL).not.toContain('扫雷这 4 张在容器内两跑 sha256 相同');
    expect(WEBKIT_HISTORICAL).toContain(
      '2048 ready 的空闲 / 跨环境两跑漂移已由 #199 t1',
    );
  });

  it('records the reviewed minesweeper scores capture in the fixed manifest', () => {
    expect(WEBKIT_HISTORICAL).toContain(MINESWEEPER_SCORES);
    expect(WEBKIT_HISTORICAL).toContain(MINESWEEPER_SCORES_SHA256);
    expect(WEBKIT_HISTORICAL).toContain(MINESWEEPER_SCORES_CAPTURE_COMMIT);
    expect(WEBKIT_HISTORICAL).toContain('连续两跑 sha256 相同');
    expect(WEBKIT_HISTORICAL).toContain('5687');
    expect(WEBKIT_HISTORICAL).toContain('0.2143%');
    expect(WEBKIT_HISTORICAL).toContain(
      'screenshots:minesweeper:scores:webkit',
    );
    expect(WEBKIT_HISTORICAL).toContain('#318 t2');
    // The reviewed capture must not be re-reported as drifted: assert on the
    // drift bullet's own children so re-adding this file fails the test.
    expect(
      childBullets(WEBKIT_HISTORICAL, '已报告的漂移产物'),
    ).not.toContain(MINESWEEPER_SCORES);

    const manifest = JSON.parse(
      readFileSync(
        join(ROOT, 'docs', 'screenshots', 'capture-sha256-manifest.json'),
        'utf8',
      ),
    ) as {
      captures: Array<{
        file: string;
        sha256: string;
        command: string;
        provenance: { captureCommit: string };
      }>;
    };
    const capture = manifest.captures.find(
      (entry) => entry.file === MINESWEEPER_SCORES,
    );
    expect(capture).toBeDefined();
    expect(capture?.sha256).toBe(MINESWEEPER_SCORES_SHA256);
    expect(capture?.command).toBe(
      'npm run screenshots:container -- screenshots:minesweeper:scores:webkit',
    );
    expect(capture?.provenance.captureCommit).toBe(
      MINESWEEPER_SCORES_CAPTURE_COMMIT,
    );
  });

  it('records the reviewed hub and snake captures in the fixed manifest', () => {
    expect(WEBKIT_HISTORICAL).toContain(HUB);
    expect(WEBKIT_HISTORICAL).toContain(HUB_SHA256);
    expect(WEBKIT_HISTORICAL).toContain(SNAKE);
    expect(WEBKIT_HISTORICAL).toContain(SNAKE_SHA256);
    expect(WEBKIT_HISTORICAL).toContain(SNAKE_CAPTURE_COMMIT);
    expect(WEBKIT_HISTORICAL).toContain('连续两跑 sha256 相同');
    expect(WEBKIT_HISTORICAL).toContain('#318 t3');
    expect(WEBKIT_HISTORICAL).toContain('740211');
    expect(WEBKIT_HISTORICAL).toContain('73.9841%');
    expect(WEBKIT_HISTORICAL).toContain('158');
    expect(WEBKIT_HISTORICAL).toContain('0.0158%');
    expect(WEBKIT_HISTORICAL).toContain('transition: none');
    expect(WEBKIT_HISTORICAL).toContain('getAnimations()');
    expect(WEBKIT_HISTORICAL).toContain('连续四跑');
    expect(WEBKIT_HISTORICAL).toContain('7092');
    expect(WEBKIT_HISTORICAL).toContain('0.7088%');
    expect(WEBKIT_HISTORICAL).toContain('8e9e845e');
    // Issue #342 rework: the cold-start drift and its fixed-container evidence
    // are recorded next to the t3 title fix; keep that prose from rotting.
    expect(WEBKIT_HISTORICAL).toContain('#342');
    expect(WEBKIT_HISTORICAL).toContain('3d595ea5');
    expect(WEBKIT_HISTORICAL).toContain('9138');
    expect(WEBKIT_HISTORICAL).toContain('verify:screenshots:repro');
    expect(WEBKIT_HISTORICAL).toContain('清单与已提交 PNG 均未改变');

    const manifest = JSON.parse(
      readFileSync(
        join(ROOT, 'docs', 'screenshots', 'capture-sha256-manifest.json'),
        'utf8',
      ),
    ) as {
      captures: Array<{
        file: string;
        sha256: string;
        command: string;
        provenance: { captureCommit: string };
      }>;
    };
    const expected = [
      [
        HUB,
        HUB_SHA256,
        'npm run screenshots:container -- screenshots:webkit',
        HUB_CAPTURE_COMMIT,
      ],
      [
        SNAKE,
        SNAKE_SHA256,
        'npm run screenshots:container -- screenshots:snake:webkit',
        SNAKE_CAPTURE_COMMIT,
      ],
    ] as const;
    for (const [file, sha256, command, captureCommit] of expected) {
      const capture = manifest.captures.find((entry) => entry.file === file);
      expect(capture, `missing manifest entry for ${file}`).toBeDefined();
      expect(capture?.sha256).toBe(sha256);
      expect(capture?.command).toBe(command);
      expect(capture?.provenance.captureCommit).toBe(captureCommit);
    }
  });

  it('keeps the snake README, manifest and committed PNG in agreement', () => {
    // The acceptance record must describe the four settle stages in execution
    // order and the measured 4-run evidence, not just name the file.
    expect(SNAKE_ACCEPTANCE).toContain(SNAKE_CONTAINER_COMMAND);
    expect(WEBKIT_HISTORICAL).toContain(SNAKE_SHA256);
    const orderedSeams = [
      'waitForSnakeReady',
      'settleWebkitReadyPaint',
      'repaintWebkitReadyOverlay',
      '{ stable: true }',
    ];
    let cursor = -1;
    for (const seam of orderedSeams) {
      const next = SNAKE_ACCEPTANCE.indexOf(seam, cursor + 1);
      expect(next, `missing or out-of-order seam: ${seam}`).toBeGreaterThan(
        cursor,
      );
      cursor = next;
    }
    expect(SNAKE_ACCEPTANCE).toContain('连续两帧');
    expect(SNAKE_ACCEPTANCE).toContain('原子落盘');
    expect(SNAKE_ACCEPTANCE).toContain('抛错');
    expect(SNAKE_ACCEPTANCE).toContain('连续 4 跑');
    expect(SNAKE_ACCEPTANCE).toContain('宿主 CPU 占用进程');
    expect(SNAKE_ACCEPTANCE).toContain('3.16');
    expect(SNAKE_ACCEPTANCE).toContain('5.70');
    expect(SNAKE_ACCEPTANCE).toContain('--log');
    expect(SNAKE_ACCEPTANCE).toContain('退出 0');
    expect(SNAKE_ACCEPTANCE).toContain('capture-env 指纹');

    // README manifest table, manifest entry and committed PNG agree byte for
    // byte; a stale sha in either document or a re-captured PNG fails here.
    const committedSha256 = createHash('sha256')
      .update(readFileSync(join(ROOT, 'docs', 'screenshots', SNAKE)))
      .digest('hex');
    expect(committedSha256).toBe(SNAKE_SHA256);

    const manifest = JSON.parse(
      readFileSync(
        join(ROOT, 'docs', 'screenshots', 'capture-sha256-manifest.json'),
        'utf8',
      ),
    ) as {
      captures: Array<{
        file: string;
        sha256: string;
        command: string;
        provenance: { captureCommit: string };
      }>;
    };
    const capture = manifest.captures.find((entry) => entry.file === SNAKE);
    expect(capture, `missing manifest entry for ${SNAKE}`).toBeDefined();
    expect(capture?.sha256).toBe(committedSha256);
    expect(capture?.command).toBe(SNAKE_CONTAINER_COMMAND);
    expect(capture?.provenance.captureCommit).toBe(SNAKE_CAPTURE_COMMIT);

    const manifestRow = SCREENSHOTS_README.split('\n').find(
      (line) =>
        line.startsWith('|') &&
        line.includes(`\`${SNAKE}\``) &&
        line.includes(`\`${SNAKE_SHA256}\``),
    );
    expect(
      manifestRow,
      'missing docs/screenshots/README.md manifest row for the snake PNG',
    ).toBeDefined();
    expect(manifestRow).toContain(`\`${SNAKE_CONTAINER_COMMAND}\``);
    expect(manifestRow).toContain(`\`${SNAKE_CAPTURE_COMMIT}\``);

    // The root README command line documents the same command and seams.
    const commandRow = ROOT_README.split('\n').find((line) =>
      line.startsWith('| `npm run screenshots:snake:webkit`'),
    );
    expect(
      commandRow,
      'missing README.md screenshots:snake:webkit command row',
    ).toBeDefined();
    expect(commandRow).toContain(SNAKE_CONTAINER_COMMAND);
    for (const seam of [
      'settleWebkitReadyPaint',
      'repaintWebkitReadyOverlay',
      '{ stable: true }',
      '连续两帧',
    ]) {
      expect(commandRow).toContain(seam);
    }
  });

  it('records the reviewed breakout ready / levelclear / gameover captures', () => {
    expect(WEBKIT_HISTORICAL).toContain('#318 t4');
    expect(WEBKIT_HISTORICAL).toContain('settleReadyBackdrop');
    expect(WEBKIT_HISTORICAL).toContain('首屏重绘接缝');
    expect(WEBKIT_HISTORICAL).toContain('d094461d');
    expect(WEBKIT_HISTORICAL).toContain('443830');
    expect(WEBKIT_HISTORICAL).toContain('44.3608%');
    expect(WEBKIT_HISTORICAL).toContain('1782');
    expect(WEBKIT_HISTORICAL).toContain('0.1781%');
    expect(WEBKIT_HISTORICAL).toContain('278');
    expect(WEBKIT_HISTORICAL).toContain('0.0278%');
    expect(WEBKIT_HISTORICAL).toContain('310');
    expect(WEBKIT_HISTORICAL).toContain('0.0310%');
    expect(WEBKIT_HISTORICAL).toContain('字节未变');

    const manifest = JSON.parse(
      readFileSync(
        join(ROOT, 'docs', 'screenshots', 'capture-sha256-manifest.json'),
        'utf8',
      ),
    ) as {
      captures: Array<{
        file: string;
        sha256: string;
        command: string;
        provenance: { captureCommit: string };
      }>;
    };
    for (const file of BREAKOUT_COLLECTED) {
      const capture = manifest.captures.find((entry) => entry.file === file);
      expect(capture, `missing manifest entry for ${file}`).toBeDefined();
      expect(capture?.sha256).toBe(BREAKOUT_COLLECTED_SHA256.get(file));
      expect(capture?.command).toBe(
        'npm run screenshots:container -- screenshots:breakout:webkit',
      );
      expect(capture?.provenance.captureCommit).toBe(BREAKOUT_CAPTURE_COMMIT);
    }
  });

  it('records the reviewed minesweeper four-state captures in the fixed manifest', () => {
    expect(WEBKIT_HISTORICAL).toContain('#318 t1');
    expect(WEBKIT_HISTORICAL).toContain('一次性预热页');
    expect(WEBKIT_HISTORICAL).toContain('滚动往返');
    expect(WEBKIT_HISTORICAL).toContain('整幅连续两帧');
    expect(WEBKIT_HISTORICAL).toContain('c463b380');
    expect(WEBKIT_HISTORICAL).toContain('105 px');
    expect(WEBKIT_HISTORICAL).toContain('连续 3 跑');
    for (const file of MINESWEEPER_COLLECTED) {
      // Present in the section, but only in the collected prose/table, never in
      // the drift bullet itself.
      expect(WEBKIT_HISTORICAL).toContain(file);
      expect(childBullets(WEBKIT_HISTORICAL, '已报告的漂移产物')).not.toContain(file);
    }

    const manifest = JSON.parse(
      readFileSync(
        join(ROOT, 'docs', 'screenshots', 'capture-sha256-manifest.json'),
        'utf8',
      ),
    ) as {
      captures: Array<{
        file: string;
        sha256: string;
        command: string;
        provenance: { captureCommit: string };
      }>;
    };
    for (const file of MINESWEEPER_COLLECTED) {
      const capture = manifest.captures.find((entry) => entry.file === file);
      expect(capture, `missing manifest entry for ${file}`).toBeDefined();
      expect(capture?.sha256).toBe(MINESWEEPER_COLLECTED_SHA256.get(file));
      expect(capture?.command).toBe(
        'npm run screenshots:container -- screenshots:minesweeper:webkit',
      );
      expect(capture?.provenance.captureCommit).toBe(
        MINESWEEPER_CAPTURE_COMMITS.get(file),
      );
    }
  });

  it('records the #825 recapture of the fixed terminal layer without changing ready / playing bytes', () => {
    expect(WEBKIT_HISTORICAL).toContain('#825');
    expect(WEBKIT_HISTORICAL).toContain('--allow-new-bytes');
    expect(WEBKIT_HISTORICAL).toContain('position: fixed');
    expect(WEBKIT_HISTORICAL).toContain('inset: 0');
    expect(WEBKIT_HISTORICAL).toContain('750×1334');
    expect(WEBKIT_HISTORICAL).toContain('verify:screenshots:repro');
    expect(WEBKIT_HISTORICAL).toContain('--runs 2');
    // The #318 review keeps its old numbers but is labelled as the pre-#825
    // baseline, so the README cannot read as if current lost / won still
    // matched the old hashes.
    expect(WEBKIT_HISTORICAL).toContain('#825 重采前的当时口径');
    expect(WEBKIT_HISTORICAL).toContain(
      '6b888d338c7cea61d82578e3ce7e75e5b29620f3fdfc7f25a848a84fea12f3b4',
    );
    expect(WEBKIT_HISTORICAL).toContain(
      '77e7b244607dbdec71ff31df1a991a6744d813fa800c254eb1ebbaf8567f12a2',
    );

    const manifest = JSON.parse(
      readFileSync(
        join(ROOT, 'docs', 'screenshots', 'capture-sha256-manifest.json'),
        'utf8',
      ),
    ) as {
      captures: Array<{
        file: string;
        sha256: string;
        provenance: { captureCommit: string };
      }>;
    };

    for (const file of MINESWEEPER_COLLECTED) {
      const committedSha256 = createHash('sha256')
        .update(readFileSync(join(ROOT, 'docs', 'screenshots', file)))
        .digest('hex');
      // ready / playing still carry their #318 t1 bytes; the terminal states
      // now match the manifest the #825 capture wrote.
      expect(committedSha256, `${file} committed bytes`).toBe(
        MINESWEEPER_COLLECTED_SHA256.get(file),
      );
      const capture = manifest.captures.find((entry) => entry.file === file);
      expect(capture, `missing manifest entry for ${file}`).toBeDefined();
      expect(capture?.sha256, `${file} manifest bytes`).toBe(committedSha256);
      expect(capture?.provenance.captureCommit, `${file} capture commit`).toBe(
        MINESWEEPER_CAPTURE_COMMITS.get(file),
      );

      const row = SCREENSHOTS_README.split('\n').find(
        (line) => line.startsWith('|') && line.includes(`\`${file}\``),
      );
      expect(row, `missing README manifest row for ${file}`).toBeDefined();
      expect(row).toContain(`\`${committedSha256}\``);
      expect(row).toContain(`\`${capture?.provenance.captureCommit}\``);
    }

    // Pin the unchanged half explicitly instead of relying only on the map
    // lookup above, so a future shared edit cannot silently rotate them.
    expect(
      MINESWEEPER_COLLECTED_SHA256.get('after-minesweeper-ready-webkit.png'),
    ).toBe(
      '56c3f68d51c643d9e23a3e5a17d99b44b9da47c52d0cca451080ec3dc878fe0a',
    );
    expect(
      MINESWEEPER_COLLECTED_SHA256.get('after-minesweeper-playing-webkit.png'),
    ).toBe(
      'b64d959f12a3b8a08a0757d8cf1ae4875a21a3d96a6df8a28c4a81ca9290d9fb',
    );
  });

  it('makes the CI manifest, not sha256, the authoritative webkit-narrow check', () => {
    expect(WEBKIT_HISTORICAL).toContain('不是 sha256');
    expect(WEBKIT_HISTORICAL).toContain('ci-webkit-narrow-manifest.json');
    expect(WEBKIT_HISTORICAL).toContain('WebKit narrow screenshot smoke test');
    expect(WEBKIT_HISTORICAL).toContain('npm run verify:screenshots:webkit');
    expect(WEBKIT_HISTORICAL).toContain('内置的 23 个');
    expect(WEBKIT_HISTORICAL).toContain('不带 `--log` 时不校验');
    expect(WEBKIT_HISTORICAL).toContain('--log');
    expect(WEBKIT_HISTORICAL).toContain('engine=webkit');
    expect(WEBKIT_HISTORICAL).toContain('视口');
    expect(WEBKIT_HISTORICAL).toContain('不作为「重跑必须等于已提交 PNG」的验收基准');
  });

  it('points hash-level reproduction at the fixed-capture-environment follow-up #199', () => {
    expect(WEBKIT_HISTORICAL).toContain(ISSUE_199_URL);
    expect(WEBKIT_HISTORICAL).toContain('#199');
    expect(WEBKIT_HISTORICAL).toContain('固定捕获环境');
  });

  it('cross-references the WebKit subsection from the narrow matrix and shared historical section', () => {
    expect(WEBKIT_HISTORICAL_TITLE).toBeTruthy();
    expect(WEBKIT_NARROW).toContain('不是与已提交 PNG 的 sha256 比对');
    expect(WEBKIT_NARROW).toContain('ci-webkit-narrow-manifest.json');
    expect(WEBKIT_NARROW).toContain('按内置 23 个 WebKit 产物清单');
    expect(WEBKIT_NARROW).toContain('不校验日志中的');
    expect(WEBKIT_NARROW).toContain(WEBKIT_HISTORICAL_TITLE);
    expect(HISTORICAL).toContain(WEBKIT_HISTORICAL_TITLE);
    expect(HISTORICAL).toContain('#199');
  });

  it('keeps the webkit-phone and webkit-narrow tables and their commands intact', () => {
    for (const file of [
      ...BREAKOUT_COLLECTED,
      ...MINESWEEPER_COLLECTED,
      'after-2048-ready-webkit.png',
      ...DETERMINISTIC,
    ]) {
      const row = WEBKIT_PHONE.split('\n').find(
        (line) => line.startsWith('|') && line.includes(`\`${file}\``),
      );
      expect(row, `missing webkit-phone table row for ${file}`).toBeDefined();
    }
    for (const file of NARROW_DRIFT) {
      const row = WEBKIT_NARROW.split('\n').find(
        (line) => line.startsWith('|') && line.includes(`\`${file}\``),
      );
      expect(row, `missing webkit-narrow table row for ${file}`).toBeDefined();
    }
    // The manifest-recorded rows must advertise the container command; a host
    // command would be refused by the write-time guard.
    const containerCommands = new Map([
      ['after-blank-webkit.png', 'screenshots:container -- screenshots:webkit'],
      [HUB, 'screenshots:container -- screenshots:webkit'],
      [SNAKE, 'screenshots:container -- screenshots:snake:webkit'],
      ['after-2048-ready-webkit.png', 'screenshots:container -- screenshots:2048:webkit'],
      ['after-2048-playing-webkit.png', 'screenshots:container -- screenshots:2048:webkit'],
      ['after-2048-gameover-webkit.png', 'screenshots:container -- screenshots:2048:webkit'],
      ['after-breakout-playing-webkit.png', 'screenshots:container -- screenshots:breakout:webkit'],
      ['after-breakout-ready-webkit.png', 'screenshots:container -- screenshots:breakout:webkit'],
      ['after-breakout-levelclear-webkit.png', 'screenshots:container -- screenshots:breakout:webkit'],
      ['after-breakout-gameover-webkit.png', 'screenshots:container -- screenshots:breakout:webkit'],
      [
        'after-minesweeper-ready-webkit.png',
        'screenshots:container -- screenshots:minesweeper:webkit',
      ],
      [
        'after-minesweeper-playing-webkit.png',
        'screenshots:container -- screenshots:minesweeper:webkit',
      ],
      [
        'after-minesweeper-lost-webkit.png',
        'screenshots:container -- screenshots:minesweeper:webkit',
      ],
      [
        'after-minesweeper-won-webkit.png',
        'screenshots:container -- screenshots:minesweeper:webkit',
      ],
      [
        MINESWEEPER_SCORES,
        'screenshots:container -- screenshots:minesweeper:scores:webkit',
      ],
    ]);
    for (const [file, command] of containerCommands) {
      const row = WEBKIT_PHONE.split('\n').find(
        (line) => line.startsWith('|') && line.includes(`\`${file}\``),
      );
      expect(row, `missing webkit-phone table row for ${file}`).toContain(
        `\`npm run ${command}\``,
      );
    }
    expect(WEBKIT_PHONE).toContain('会在写出这些文件前被写前护栏拒绝');
  });

  it('keeps ready described as a manifest-external single-page capture in the older sections', () => {
    const sharedSeam = subsection(
      SCREENSHOTS_README,
      '### 2048 playing/gameover 与扫雷 lost 等状态的共享 header 接缝（Issue #341 t3）',
    );
    const readyOutside = subsection(
      SCREENSHOTS_README,
      '### 2048 ready 的负载相关栅格与清单外口径（Issue #374 t1）',
    );
    const deterministic = subsection(
      SCREENSHOTS_README,
      '### 确定性重截（ready / playing / gameover）',
    );

    // The shared-header section must describe the shipped READY path: one
    // warm-up page, both seams and a single-page two-frame gate, environment
    // checked against the manifested playing entry, and no manifest resample.
    expect(sharedSeam).toContain('一次性预热页');
    expect(sharedSeam).toContain('单页落盘');
    expect(sharedSeam).toContain('checkOnly');
    expect(sharedSeam).toContain('after-2048-playing-webkit.png');
    expect(sharedSeam).toContain('不参与 fresh-page 清单字节重采样');
    expect(sharedSeam).not.toContain('每个 fresh page 上重跑');
    expect(sharedSeam).not.toMatch(/ready[\s\S]{0,160}按清单 sha256 重采样/);

    // The t4 recapture section must not keep the migration-era claims: ready
    // is outside the manifest / resampler and its four load captures are not
    // 4/4 canonical bytes.
    expect(deterministic).toContain('移出逐字节清单');
    expect(deterministic).toContain('playing 条目环境校验');
    expect(deterministic).toContain('不参与 fresh-page 清单字节重采样');
    expect(deterministic).toContain('`d8a808b0`');
    expect(deterministic).toContain('`672285de`');
    expect(deterministic).not.toContain(
      'Issue #374 在此基础上为 ready 增加一次性预热页与清单字节 fresh-page 重采样',
    );
    expect(deterministic).not.toContain(
      'ready / playing / gameover 再从 fresh page 有界重采样',
    );
    expect(deterministic).not.toContain('并纳入固定环境 sha256 清单。');

    // The dedicated #374 section remains the canonical explanation the older
    // sections cross-reference.
    expect(readyOutside).toContain('单页写入');
    expect(readyOutside).toContain('不再进入');

    // The recorded E3 wait experiment must match the retained log: both 1 s
    // samples were canonical + 672285de, and both 3 s samples were d8a808b0.
    expect(readyOutside).toContain('等待 1 s 的 2 次样本为 `0ea38c8d…`（CANONICAL）/ `672285de…`');
    expect(readyOutside).toContain('等待 3 s 的 2 次样本均为 `d8a808b0…`');
    expect(readyOutside).not.toContain('等待 1 s 的 2 次样本里仍有 1 次 `d8a808b0');

    // The deterministic recapture command must keep ready out of the sha256
    // comparison, which covers only the six playing / gameover files. Pin the
    // whole invocation list so an inline or continuation re-add of ready (or a
    // second sha256sum command) cannot slip through.
    const recaptureSumLines = deterministic
      .split('\n')
      .filter((line) => line.trimStart().startsWith('sha256sum'))
      .map((line) => line.trim());
    expect(recaptureSumLines).toEqual([
      'sha256sum docs/screenshots/after-2048-{playing,gameover}-{desktop,mobile,webkit}.png',
    ]);
    expect(deterministic).toContain('两次运行的 6 个 sha256 应完全一致');
    expect(deterministic).not.toContain('两次运行的 7 个 sha256 应完全一致');

    const manifest = JSON.parse(
      readFileSync(
        join(ROOT, 'docs', 'screenshots', 'capture-sha256-manifest.json'),
        'utf8',
      ),
    ) as { captures: { file: string }[] };
    expect(manifest.captures).toHaveLength(14);
    expect(manifest.captures.map((entry) => entry.file)).not.toContain(
      'after-2048-ready-webkit.png',
    );
  });
});
