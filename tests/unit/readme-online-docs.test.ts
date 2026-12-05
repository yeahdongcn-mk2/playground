import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const PACKAGE = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  scripts?: Record<string, string>;
};
const SCRIPTS = PACKAGE.scripts ?? {};
const APP = readFileSync(join(ROOT, 'src', 'app', 'app.ts'), 'utf8');
const ROOM_VIEW = readFileSync(
  join(ROOT, 'src', 'games', 'minesweeper', 'online', 'client', 'room-view.ts'),
  'utf8',
);
const EVIDENCE_PLAN_555 = readFileSync(join(ROOT, 'evidence', 'plan-555', 'README.md'), 'utf8');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');

/** The body of one level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`找不到小节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** One npm script's exact command line from package.json. */
function script(name: string): string {
  const command = SCRIPTS[name];
  if (command === undefined) {
    throw new Error(`package.json 的 scripts 缺少 ${name}`);
  }
  return command;
}

/**
 * The one command-table row for an npm script. Exactly one row is required so
 * the docs cannot keep a stale duplicate next to the current description.
 */
function commandRow(command: string): string {
  const prefix = `| \`${command}\` |`;
  const rows = README.split('\n').filter((line) => line.startsWith(prefix));
  expect(rows, `README.md 的命令表应恰好有一行以 ${prefix} 开头`).toHaveLength(1);
  const [row] = rows;
  if (row === undefined) {
    throw new Error(`README.md 的命令表缺少 ${command}`);
  }
  return row;
}

/** Relative Markdown link targets in a chunk of README text. */
function localLinkTargets(markdown: string): string[] {
  const targets: string[] = [];
  for (const match of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1];
    if (target === undefined || target === '') {
      continue;
    }
    if (target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
      continue;
    }
    const [path] = target.split('#');
    if (path !== undefined && path !== '') {
      targets.push(path);
    }
  }
  return targets;
}

describe('README online Minesweeper documentation', () => {
  const online = section(README, '## 联机扫雷');
  const demoCommand = script('demo');
  const roomCommand = script('server:room');

  it('places 联机扫雷 between 扫雷玩法 and 空白画布', () => {
    const singlePlayer = README.indexOf('## 扫雷玩法');
    const onlineHeading = README.indexOf('## 联机扫雷');
    const blankCanvas = README.indexOf('## 空白画布');

    expect(singlePlayer, 'README 缺少「扫雷玩法」小节').toBeGreaterThanOrEqual(0);
    expect(onlineHeading, 'README 缺少「联机扫雷」小节').toBeGreaterThan(singlePlayer);
    expect(blankCanvas, 'README 缺少「空白画布」小节').toBeGreaterThan(onlineHeading);
  });

  it('documents the demo command exactly as package.json runs it', () => {
    expect(demoCommand).toBe('node scripts/run-demo.mjs');
    expect(roomCommand).toBe('tsx server/room/main.ts');

    expect(online).toContain('`npm run demo`');
    expect(online).toContain(demoCommand);
    expect(online).toContain('`npm run server:room`');
    expect(online).toContain(roomCommand);
  });

  it('lists both online commands in the command table with their ports', () => {
    const demoRow = commandRow('npm run demo');
    expect(demoRow).toContain(demoCommand);
    expect(demoRow).toContain('8080');
    expect(demoRow).toContain('8787');

    const roomRow = commandRow('npm run server:room');
    expect(roomRow).toContain(roomCommand);
    expect(roomRow).toContain('8787');
  });

  it('documents the compose equivalent with the same default ports', () => {
    expect(online).toContain('docker compose up -d --build');
    expect(online).toContain('compose.yaml');
    expect(online).toContain('8080');
    expect(online).toContain('8787');
  });

  it('describes the room entry, invite link and best-of-three rule', () => {
    for (const marker of [
      '#/online/minesweeper',
      '#/online/minesweeper?room=<roomId>',
      '创建',
      '加入',
      '分享链接',
      '邀请',
      '三局两胜',
      '先手',
      '第 1 局',
      '先到 2 胜',
      '最多打满 3 局',
    ]) {
      expect(online, `README 的「联机扫雷」小节缺少：${marker}`).toContain(marker);
    }
  });

  it('links the series design contract and only files that exist', () => {
    expect(online).toContain('docs/minesweeper-online-design.md');
    expect(online).toContain('design:series');

    const localLinks = localLinkTargets(online);
    expect(localLinks, '「联机扫雷」小节应至少有一个仓库内链接').not.toHaveLength(0);
    for (const link of localLinks) {
      expect(existsSync(join(ROOT, link)), `README「联机扫雷」链接目标不存在：${link}`).toBe(true);
    }
  });

  it('describes invite links as prefilling the room id, not joining on open', () => {
    expect(online).toContain('房间号已预填');
    expect(online).toContain('填入昵称');
    expect(online).toContain('「加入房间」');
    expect(online).not.toContain('打开链接即');
    expect(online).not.toContain('即按房间号加入');
  });

  it('documents the demo build as happening only when dist/ is missing', () => {
    expect(online).toContain('`dist/` 不存在时');
    expect(online).toContain('已有 `dist/` 时直接复用');
    const demoRow = commandRow('npm run demo');
    expect(demoRow).toContain('`dist/` 不存在时');
    expect(online).not.toContain('：先构建');
    expect(demoRow).not.toContain('构建后同时启动');
  });

  it('records the known limits', () => {
    for (const marker of [
      '仅支持 2 人',
      '没有账号',
      '排行榜',
      '持久化',
      '公网发布',
      '真人试玩',
      '#542',
      '#557',
    ]) {
      expect(online, `README 的「联机扫雷」小节缺少已知限制：${marker}`).toContain(marker);
    }
  });

  it('marks the online entry and series score UI as wired in main', () => {
    // The stale placeholder wording must not come back.
    expect(online).not.toContain('联机房间入口尚未接入');
    expect(online).not.toMatch(/入口仍在接入/);
    expect(online).not.toContain('暂时还不能从站点实际创建房间');
    expect(online).not.toContain('比分 UI 接入尚未完成');

    expect(online).toContain('已合入 main');
    expect(online).toContain("route.kind === 'online'");
    expect(online).toContain('src/app/app.ts');

    // README claims must match the code that actually wires the entry and the series UI.
    expect(APP, 'app.ts 应通过 route.kind === \'online\' 挂载联机入口').toContain(
      "route.kind === 'online'",
    );
    expect(APP).toContain('openOnlineRoute');
    for (const testId of ['series-score', 'series-round', 'series-status']) {
      expect(ROOM_VIEW, `room-view.ts 应渲染 ${testId}`).toContain(`data-testid="${testId}"`);
      expect(online, `README 应说明房间页渲染 ${testId}`).toContain(testId);
    }
    expect(online).toContain('src/games/minesweeper/online/client/room-view.ts');

    // The evidence index and the framework doc must tell the same story.
    expect(EVIDENCE_PLAN_555).toContain('系列比分 UI 已随 #640 合入 main');
    expect(EVIDENCE_PLAN_555).toContain('room-view.ts');
    expect(FRAMEWORK).toContain('联机扫雷已纳入范围');
  });

  it('makes no unverified shipped or playtested claims', () => {
    for (const claim of ['已上线', '已试玩', '公网可玩']) {
      expect(online, `README 不应声称：${claim}`).not.toContain(claim);
    }
  });
});
