import { spawnSync as nodeSpawnSync } from 'node:child_process';
import type { SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dprForCaptureTarget } from '../../scripts/lib/capture-env.mjs';
import { captureTargetLogSlug } from '../../scripts/lib/capture-script-target.mjs';
import {
  readPackageScripts,
  resolveCaptureTargets,
} from '../../scripts/run-container-capture.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCREENSHOTS_README = readFileSync(
  join(ROOT, 'docs', 'screenshots', 'README.md'),
  'utf8',
);
const SCREENSHOT_DIR = join(ROOT, 'docs', 'screenshots');
const SCRIPTS = readPackageScripts({ packagePath: join(ROOT, 'package.json') });
const DECLARATION_CACHE = new Map<string, string[]>();

/**
 * Budgets for the declaration cases, in which the entry spawns the real
 * `--print-capture-targets` capture scripts.
 *
 * Every spawn imports Playwright from disk, so the spawned child gets a 60 s
 * timeout. Each declaration case can run with a cold `DECLARATION_CACHE` (for
 * example when it is selected on its own), so its explicit Vitest budget must
 * cover the worst-case serial spawns in its body:
 *
 * - minesweeper container targets: 2 (minesweeper and touch-before)
 * - declaration examples: 3 (minesweeper, touch-before and webkit)
 * - documented evidence script example: 1 (direct resolve, bypasses the cache)
 * - mobile-touch fingerprint commands: 2 (minesweeper and touch-before)
 *
 * The slowest case therefore needs 3 × 60 s = 180 s; the shared 270 s budget
 * keeps 1.5× headroom for concurrent load and stays above the child timeout,
 * so a hung declaration process is killed and reported with the command it ran
 * instead of an opaque "Test timed out". Identical (target, passthrough)
 * lookups reuse the cached declaration and do not spawn again.
 */
const PRINT_MODE_TIMEOUT_MS = 60_000;
/** Worst-case serial declaration spawns per explicit-budget case, cold cache. */
const DECLARATION_CASE_MAX_SPAWNS = {
  minesweeperContainerTargets: 2,
  declarationExamples: 3,
  documentedEvidenceScriptExample: 1,
  mobileTouchFingerprintCommands: 2,
} as const;
/** Headroom over the worst-case serial spawn time under concurrent load. */
const SPAWN_CASE_HEADROOM = 1.5;
/** 3 serial spawns × 60 s × 1.5 headroom = 270 s. */
const SPAWN_CASE_TIMEOUT_MS = 270_000;

/** Worst-case wall-clock time of `spawnCount` serial declaration spawns. */
function declarationCaseMinimumTimeoutMs(spawnCount: number): number {
  return spawnCount * PRINT_MODE_TIMEOUT_MS;
}

/** Real declaration spawns, so a cached lookup can assert it spawned nothing. */
let declarationSpawns = 0;

/** The entry's `spawnSync` seam, bounded so a stuck child names its command. */
const spawnSyncWithTimeout = ((
  command: string,
  args: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => {
  declarationSpawns += 1;
  return nodeSpawnSync(command, args, {
    ...options,
    timeout: PRINT_MODE_TIMEOUT_MS,
  });
}) as unknown as typeof nodeSpawnSync;

const require = createRequire(import.meta.url);
const PLAYWRIGHT_CORE_DIR = dirname(require.resolve('playwright-core/package.json'));
const PLAYWRIGHT_BROWSERS = require(join(PLAYWRIGHT_CORE_DIR, 'browsers.json')) as {
  browsers: { name: string; browserVersion?: string }[];
};
/** The Chromium build shipped by the pinned Playwright version. */
const CHROMIUM_VERSION = PLAYWRIGHT_BROWSERS.browsers.find(
  (browser) => browser.name === 'chromium',
)?.browserVersion;

const FIXED_ENV_HEADING = '## 固定捕获环境（Issue #199）';
const TOUCH_SECTION_HEADING = '## t7：扫雷触屏与手机布局（Issue #33 / 子任务 2）';
const TOUCH_SCREENSHOTS = ['before', 'after'].flatMap((phase) =>
  ['ready', 'playing', 'lost', 'won'].map(
    (state) => `${phase}-minesweeper-${state}-mobile.png`,
  ),
);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The text of one level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** The first line that starts with the given prefix. */
function lineStartingWith(text: string, prefix: string): string {
  const line = text.split('\n').find((candidate) => candidate.startsWith(prefix));
  if (line === undefined) {
    throw new Error(`missing line: ${prefix}`);
  }
  return line;
}

/** The Markdown table row whose first cell names the given capture target. */
function targetRow(text: string, target: string): string {
  const row = text
    .split('\n')
    .find((line) => line.startsWith('|') && line.startsWith(`| \`${target}\``));
  if (row === undefined) {
    throw new Error(`missing capture target table row: ${target}`);
  }
  return row;
}

/** The targets a target's own script declaration reports for this argv. */
function declaredTargets(target: string, passthrough: readonly string[] = []): string[] {
  const key = JSON.stringify([target, passthrough]);
  const cached = DECLARATION_CACHE.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const { targets } = resolveCaptureTargets(target, [...passthrough], {
    scripts: SCRIPTS,
    spawnSync: spawnSyncWithTimeout,
  });
  DECLARATION_CACHE.set(key, targets);
  return targets;
}

/**
 * The backticked `targets` / `dprs` contract derived from the capture entry's
 * declaration resolver, so the docs cannot pin a hand-written target list that
 * drifts from the script declarations.
 */
function targetContract(script: string, passthrough: readonly string[] = []): string {
  const targets = declaredTargets(script, passthrough);
  const dprs = targets.map((target) => dprForCaptureTarget(target));
  return `\`${targets.join(',')}\` / \`${dprs.join(',')}\``;
}

/** Read the PNG IHDR width / height without decoding the image. */
function readPngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(join(SCREENSHOT_DIR, file));
  if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error(`${file}: invalid PNG signature`);
  }
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error(`${file}: first PNG chunk is not IHDR`);
  }
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

const FIXED_ENV = section(SCREENSHOTS_README, FIXED_ENV_HEADING);
const TOUCH_SECTION = section(SCREENSHOTS_README, TOUCH_SECTION_HEADING);
const CONTAINER_COMMAND = lineStartingWith(FIXED_ENV, '- 容器命令：');

/**
 * The repository-relative evidence script the container command documents.
 *
 * The docs test resolves this exact value through the entry instead of pinning
 * a hand-written target list, so a changed example cannot drift from what
 * `--print-capture-targets` actually declares.
 */
function documentedCaptureScriptExample(): string {
  const match = /`(evidence\/[^`\s]+\.mjs)`/.exec(CONTAINER_COMMAND);
  if (match?.[1] === undefined) {
    throw new Error('the container command documents no evidence .mjs example');
  }
  return match[1];
}

describe('capture target docs (Issue #209)', () => {
  it('lists mobile-touch at DPR 2.625 with the Pixel 7 412×839 touch evidence', () => {
    const row = targetRow(FIXED_ENV, 'mobile-touch');
    expect(row).toContain('2.625');
    expect(row).toContain('Pixel 7');
    expect(row).toContain('412×839');
  });

  it('keeps Pixel 7 out of the DPR-2 mobile target row', () => {
    const row = targetRow(FIXED_ENV, 'mobile');
    expect(row).not.toContain('Pixel 7');
    expect(row).not.toContain('2.625');
    expect(row).toContain('390×844');
    expect(row).toContain('320×640');
  });

  it('marks the minesweeper -mobile files as Pixel 7 DPR 2.625 in the engine note', () => {
    const note = lineStartingWith(SCREENSHOTS_README, '引擎标注：');
    expect(note).toContain('DPR 2.625');
    expect(note).toContain('mobile-touch');
    expect(note).toContain('Pixel 7 412×839');
  });

  it(
    'documents the container targets of the minesweeper after run and touch-before',
    () => {
      // Budget guard: every explicit-budget declaration case can start with a
      // cold DECLARATION_CACHE, so the shared budget must cover its worst-case
      // serial spawns with headroom over the child timeout.
      for (const [label, serialSpawns] of Object.entries(
        DECLARATION_CASE_MAX_SPAWNS,
      )) {
        const minimumMs = declarationCaseMinimumTimeoutMs(serialSpawns);
        expect(SPAWN_CASE_TIMEOUT_MS, label).toBeGreaterThanOrEqual(minimumMs);
        expect(SPAWN_CASE_TIMEOUT_MS, label).toBeGreaterThanOrEqual(
          Math.ceil(minimumMs * SPAWN_CASE_HEADROOM),
        );
      }
      expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThan(PRINT_MODE_TIMEOUT_MS);

      const command = lineStartingWith(FIXED_ENV, '- 容器命令：');
      expect(declaredTargets('screenshots:minesweeper')).toEqual([
        'desktop',
        'mobile-touch',
      ]);
      expect(declaredTargets('screenshots:minesweeper:touch-before')).toEqual([
        'mobile-touch',
      ]);
      expect(command).toContain('`screenshots:minesweeper`');
      expect(command).toContain(targetContract('screenshots:minesweeper'));
      expect(command).toContain('`screenshots:minesweeper:touch-before`');
      expect(command).toContain(targetContract('screenshots:minesweeper:touch-before'));

      // The identical (target, passthrough) lookup reuses the cached declaration.
      const spawnsBefore = declarationSpawns;
      expect(targetContract('screenshots:minesweeper')).toBe(
        targetContract('screenshots:minesweeper'),
      );
      expect(declarationSpawns).toBe(spawnsBefore);
    },
    SPAWN_CASE_TIMEOUT_MS,
  );

  it('documents that the container entry reads the target script declaration', () => {
    const command = lineStartingWith(FIXED_ENV, '- 容器命令：');
    expect(command).toContain('捕获目标不再由入口按脚本名或透传 flag 的手写映射推导');
    expect(command).toContain('执行目标脚本的声明');
    expect(command).toContain('`package.json`');
    expect(command).toContain('脚本自带参数');
    expect(command).toContain('容器透传参数');
    expect(command).toContain(
      '`<script> <脚本自带参数...> <透传参数...> --print-capture-targets`',
    );
    expect(command).toContain('不执行 `npm run build`');
    expect(command).toContain('唯一来源');
    expect(command).toContain('目标白名单与固定 DPR');
  });

  it(
    'documents declaration examples that match the target scripts',
    () => {
      const command = lineStartingWith(FIXED_ENV, '- 容器命令：');
      for (const target of [
        'screenshots:minesweeper',
        'screenshots:minesweeper:touch-before',
        'screenshots:webkit',
      ]) {
        expect(command, target).toContain(targetContract(target));
      }
      expect(command).toContain('透传参数会原样传给脚本');
    },
    SPAWN_CASE_TIMEOUT_MS,
  );

  it('documents the readable declaration failure paths', () => {
    const command = lineStartingWith(FIXED_ENV, '- 容器命令：');
    expect(command).toContain('无声明');
    expect(command).toContain('退出码非 0');
    expect(command).toContain('JSON 或目标非法');
    expect(command).toContain('可读错误');
  });

  it('documents that the runtime assertion compares against the declaration', () => {
    const command = lineStartingWith(FIXED_ENV, '- 容器命令：');
    expect(command).toContain('实际记录必须与声明一致');
    expect(command).toContain('多记或漏记');
    expect(command).not.toContain('实际记录的目标必须属于注入列表');
  });

  it('no longer documents a script-name / flag target mapping', () => {
    const command = lineStartingWith(FIXED_ENV, '- 容器命令：');
    for (const stale of [
      '入口按 target 脚本与透传参数共同推导并注入',
      '`--webkit` / `--webkit-narrow` / `--webkit-narrow-before` 对所有截图脚本生效并注入 `webkit`',
      '先于 `--touch-before` 把目标收紧为',
      '只在 target 为 `screenshots:minesweeper` 时把目标收紧为',
      '其他 target 会忽略这些参数、目标不变',
    ]) {
      expect(command, stale).not.toContain(stale);
    }
  });

  it('scopes the two-context Chromium note to the minesweeper after run', () => {
    expect(FIXED_ENV).toContain(
      '扫雷 After 的 Chromium 运行会同时创建桌面与 Pixel 7 触屏上下文',
    );
    expect(FIXED_ENV).toContain(
      '大厅证据只由 `npm run screenshots:container -- screenshots`',
    );
    expect(FIXED_ENV).toContain('不再由各游戏脚本顺带写出');
    expect(FIXED_ENV).not.toContain('大厅证据统一由 `npm run screenshots` 生成');
    expect(FIXED_ENV).toContain('其他 Chromium 截图脚本');
    expect(FIXED_ENV).toContain('不会出现 `mobile-touch` 行');
  });

  it('records the per-target fingerprint line and a real Chromium example', () => {
    expect(FIXED_ENV).toContain('`target=mobile-touch dpr=2.625`');
    expect(FIXED_ENV).toContain('`target=desktop dpr=1`');
    expect(FIXED_ENV).toContain('`target=mobile dpr=2`');
    expect(FIXED_ENV).toContain('每个目标一行');
    expect(CHROMIUM_VERSION).toBeDefined();
    const example = lineStartingWith(
      FIXED_ENV,
      '  capture-env: source=container target=mobile-touch dpr=2.625 ',
    );
    expect(example).toContain(`browser=${CHROMIUM_VERSION}`);
    expect(example).not.toContain('browser=27.2');
  });
});

describe('capture script target docs (Issue #647)', () => {
  it('documents both accepted container target forms', () => {
    expect(CONTAINER_COMMAND).toContain('两种形式');
    expect(CONTAINER_COMMAND).toContain('截图 npm script');
    expect(CONTAINER_COMMAND).toContain('`.mjs` 证据脚本路径');
    expect(CONTAINER_COMMAND).toContain(
      '`evidence/plan-579-series-ui/capture-series.mjs`',
    );
  });

  it('documents the rejected capture script path shapes', () => {
    expect(CONTAINER_COMMAND).toContain(
      '绝对路径、盘符、反斜杠、URL、`../` 越界与不存在的文件会被拒绝',
    );
  });

  it('documents the declaration contract shared by both target forms', () => {
    expect(CONTAINER_COMMAND).toContain('两种形式共用同一份 `--print-capture-targets` 声明契约');
    expect(CONTAINER_COMMAND).toContain('无声明（声明缺失）');
    expect(CONTAINER_COMMAND).toContain('退出码非 0');
    expect(CONTAINER_COMMAND).toContain('非 JSON');
    expect(CONTAINER_COMMAND).toContain('JSON 或目标非法');
    expect(CONTAINER_COMMAND).toContain('`script` 不匹配');
    expect(CONTAINER_COMMAND).toContain('`previewPort` 非法');
    expect(CONTAINER_COMMAND).toContain('非 0 退出并给出可读错误');
    expect(CONTAINER_COMMAND).toContain('不会启动容器');
  });

  it('documents script-path passthrough and the unchanged npm target semantics', () => {
    expect(CONTAINER_COMMAND).toContain('透传参数原样传给脚本');
    expect(CONTAINER_COMMAND).toContain(
      'npm target 的命令、DPR、镜像与既有截图命令语义不变',
    );
  });

  it('documents one log slug rule for both target forms', () => {
    expect(CONTAINER_COMMAND).toContain('同一 slug 规则');
    expect(CONTAINER_COMMAND).toContain(
      `${captureTargetLogSlug('screenshots:minesweeper')}-<timestamp>.log`,
    );
    expect(CONTAINER_COMMAND).toContain(
      `${captureTargetLogSlug(documentedCaptureScriptExample())}-<timestamp>.log`,
    );
  });

  it(
    'resolves the documented evidence script example through the entry',
    () => {
      const resolved = resolveCaptureTargets(documentedCaptureScriptExample(), [], {
        scripts: SCRIPTS,
        spawnSync: spawnSyncWithTimeout,
      });
      expect(resolved.targets).toEqual(['desktop', 'mobile']);
      expect(resolved.targets.map((target) => dprForCaptureTarget(target))).toEqual([
        1, 2,
      ]);
      expect(resolved.previewPort).toBe(4195);
    },
    SPAWN_CASE_TIMEOUT_MS,
  );
});

describe('minesweeper touch evidence docs and PNG contract', () => {
  it('keeps the Pixel 7 412×839 and PNG 1082×2202 record in the t7 section', () => {
    expect(TOUCH_SECTION).toContain('Pixel 7');
    expect(TOUCH_SECTION).toContain('412×839');
    expect(TOUCH_SECTION).toContain('DPR 2.625');
    expect(TOUCH_SECTION).toContain('1082×2202');
  });

  it(
    'documents the mobile-touch fingerprint and container reproduction commands',
    () => {
      expect(TOUCH_SECTION).toContain('`target=mobile-touch dpr=2.625`');
      expect(TOUCH_SECTION).toContain('每个目标一行');
      expect(TOUCH_SECTION).toContain(
        'npm run screenshots:container -- screenshots:minesweeper',
      );
      expect(TOUCH_SECTION).toContain(
        'npm run screenshots:container -- screenshots:minesweeper:touch-before',
      );
      expect(TOUCH_SECTION).toContain(targetContract('screenshots:minesweeper'));
      expect(TOUCH_SECTION).toContain(targetContract('screenshots:minesweeper:touch-before'));
    },
    SPAWN_CASE_TIMEOUT_MS,
  );

  it('keeps all eight committed before / after touch PNGs at 1082×2202', () => {
    expect(TOUCH_SCREENSHOTS).toHaveLength(8);
    for (const file of TOUCH_SCREENSHOTS) {
      expect({ file, ...readPngSize(file) }).toEqual({
        file,
        width: 1082,
        height: 2202,
      });
    }
  });

  it('references the eight-file IHDR guard in the t7 section', () => {
    expect(TOUCH_SECTION).toContain(
      '`before/after-minesweeper-{ready,playing,lost,won}-mobile.png`',
    );
    expect(TOUCH_SECTION).toContain('`tests/unit/screenshot-target-docs.test.ts`');
  });
});
