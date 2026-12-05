import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  REPORT_PAGE_ERROR_TITLE,
  resolveReportPageState,
} from '../../src/app/report-page';
import { GAME_2048_REPORT_ACCENT, GAME_2048_REPORT_TITLE } from '../../src/games/2048/report';
import { BREAKOUT_REPORT_ACCENT, BREAKOUT_REPORT_TITLE } from '../../src/games/breakout/report';
import {
  MINESWEEPER_REPORT_ACCENT,
  MINESWEEPER_REPORT_TITLE,
} from '../../src/games/minesweeper/report';
import { SNAKE_REPORT_SUMMARY_ACCENT, SNAKE_REPORT_SUMMARY_TITLE } from '../../src/games/snake/report';
import { TETRIS_REPORT_SUMMARY_ACCENT, TETRIS_REPORT_SUMMARY_TITLE } from '../../src/games/tetris/report';
import {
  ZHEN_SHA_REPORT_CARD_ACCENT,
  ZHEN_SHA_REPORT_CARD_TITLE,
} from '../../src/games/zhen-sha/report-card-adapter';
import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_KNOWN_GAME_IDS,
  REPORT_CARD_MAX_SECONDARY_NUMBERS,
  REPORT_CARD_RESULTS,
  REPORT_CARD_WIDTH,
  type ReportCard,
} from '../../src/share/report-card';
import {
  REPORT_CARD_PNG_MIME,
  drawReportCard,
  exportReportCardPng,
} from '../../src/share/report-card-renderer';
import {
  REPORT_LINK_MAX_CODE_LENGTH,
  REPORT_LINK_MAX_TEXT_LENGTH,
  REPORT_LINK_VERSION,
  decodeReportLink,
  encodeReportLink,
  reportHref,
} from '../../src/share/report-link';
import { REPORT_SUMMARY_GAME_IDS } from '../../src/share/report-summary';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

const FRAMEWORK = read('docs/framework.md');
const README = read('README.md');
const REPORT_CARD_SOURCE = read('src/share/report-card.ts');
const REPORT_LINK_SOURCE = read('src/share/report-link.ts');
const REPORT_PAGE_SOURCE = read('src/app/report-page.ts');

/** The body between one start marker and the next end marker. */
function section(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  if (from < 0) {
    throw new Error(`docs/framework.md is missing ${start}`);
  }
  const to = source.indexOf(end, from + start.length);
  if (to < 0) {
    throw new Error(`docs/framework.md is missing ${end} after ${start}`);
  }
  return source.slice(from, to);
}

/** The body of the final level-2 section starting at `start`. */
function tailSection(source: string, start: string): string {
  const from = source.indexOf(start);
  if (from < 0) {
    throw new Error(`docs/framework.md is missing ${start}`);
  }
  return source.slice(from);
}

/**
 * The one `### 战报卡与深链` subsection in `docs/framework.md`.
 *
 * The contract must live in one place so its module names, dimensions and
 * error enums can be checked against the source without matching prose from
 * unrelated sections.
 */
const CONTRACT = section(FRAMEWORK, '### 战报卡与深链', '\n## 10. ');

/** String-literal members of one exported union type in a source file. */
function typeUnionMembers(source: string, typeName: string): string[] {
  const pattern = new RegExp(`export type ${typeName}\\s*=([\\s\\S]*?);`);
  const match = pattern.exec(source);
  if (match?.[1] === undefined) {
    throw new Error(`source is missing the ${typeName} union`);
  }
  return Array.from(match[1].matchAll(/'([^']+)'/g), (member) => member[1] ?? '');
}

/** `readonly` field names of one exported interface in a source file. */
function interfaceFields(source: string, interfaceName: string): string[] {
  const pattern = new RegExp(
    `export interface ${interfaceName} \\{([\\s\\S]*?)\\n\\}`,
  );
  const match = pattern.exec(source);
  if (match?.[1] === undefined) {
    throw new Error(`source is missing the ${interfaceName} interface`);
  }
  return Array.from(match[1].matchAll(/readonly (\w+):/g), (field) => field[1] ?? '');
}

/** One page error, failing the test when the hash unexpectedly resolves. */
function pageError(hash: string): { readonly reason: string; readonly message: string } {
  const state = resolveReportPageState(hash);
  if (state.kind !== 'error') {
    throw new Error(`${hash} should resolve to an error state`);
  }
  return state;
}

const SNAKE_CARD: ReportCard = {
  gameId: 'snake',
  gameTitle: SNAKE_REPORT_SUMMARY_TITLE,
  result: 'won',
  primaryNumber: 120,
  secondaryNumbers: [4, 132],
  timeLabel: '2026-12-03 21:25',
  accent: SNAKE_REPORT_SUMMARY_ACCENT,
};

const BLANK_CARD: ReportCard = {
  gameId: 'blank',
  gameTitle: '空白画布',
  result: 'ended',
  primaryNumber: 0,
  secondaryNumbers: [],
  timeLabel: '2026-12-03 21:25',
  accent: '#94a3b8',
};

const GAME_ROWS = [
  {
    id: 'snake',
    title: SNAKE_REPORT_SUMMARY_TITLE,
    accent: SNAKE_REPORT_SUMMARY_ACCENT,
  },
  {
    id: 'tetris',
    title: TETRIS_REPORT_SUMMARY_TITLE,
    accent: TETRIS_REPORT_SUMMARY_ACCENT,
  },
  {
    id: '2048',
    title: GAME_2048_REPORT_TITLE,
    accent: GAME_2048_REPORT_ACCENT,
  },
  {
    id: 'breakout',
    title: BREAKOUT_REPORT_TITLE,
    accent: BREAKOUT_REPORT_ACCENT,
  },
  {
    id: 'minesweeper',
    title: MINESWEEPER_REPORT_TITLE,
    accent: MINESWEEPER_REPORT_ACCENT,
  },
  {
    id: 'zhen-sha',
    title: ZHEN_SHA_REPORT_CARD_TITLE,
    accent: ZHEN_SHA_REPORT_CARD_ACCENT,
  },
] as const;

describe('framework report-card documentation', () => {
  it('records the shared modules and the card exports', () => {
    for (const module of [
      'src/share/report-card.ts',
      'src/share/report-card-renderer.ts',
      'src/share/report-summary.ts',
      'src/share/report-link.ts',
      'src/games/report-summary.ts',
      'src/app/router.ts',
      'src/app/report-page.ts',
      'src/games/report-save-action.ts',
      'src/games/zhen-sha/zhen-sha-view.ts',
    ]) {
      expect(CONTRACT, `contract should name ${module}`).toContain(module);
    }

    for (const exported of [
      'ReportCard',
      'REPORT_CARD_WIDTH',
      'REPORT_CARD_HEIGHT',
      'REPORT_CARD_MAX_SECONDARY_NUMBERS',
      'REPORT_CARD_KNOWN_GAME_IDS',
      'REPORT_CARD_PLACEHOLDER',
      'REPORT_CARD_RESULTS',
      'isReportCardKnownGameId',
      'validateReportCard',
      'normalizeReportCard',
      'reportCardPngFilename',
      'REPORT_CARD_PNG_MIME',
      'drawReportCard',
      'exportReportCardPng',
      'REPORT_SUMMARY_GAME_IDS',
      'ReportSummaryAdapter<State>',
      'REPORT_SUMMARY_PLACEHOLDER',
      'reportSummaryPlaceholder',
      'REPORT_LINK_VERSION',
      'REPORT_LINK_MAX_CODE_LENGTH',
      'REPORT_LINK_MAX_TEXT_LENGTH',
      'encodeReportLink',
      'decodeReportLink',
      'ReportLinkErrorCode',
      'reportHref',
      'REPORT_PAGE_ERROR_TITLE',
      'ReportPageErrorReason',
      'resolveReportPageState',
      'renderReportPage',
    ]) {
      expect(CONTRACT, `contract should name ${exported}`).toContain(exported);
    }

    // The documented functions and MIME value must still be the live exports.
    expect(typeof drawReportCard).toBe('function');
    expect(typeof exportReportCardPng).toBe('function');
    expect(REPORT_CARD_PNG_MIME).toBe('image/png');
  });

  it('pins the card size, field list and result enum to the source contract', () => {
    expect(CONTRACT).toContain(`${REPORT_CARD_WIDTH}×${REPORT_CARD_HEIGHT}`);
    expect(CONTRACT).toContain(`（${REPORT_CARD_MAX_SECONDARY_NUMBERS}）`);
    expect(CONTRACT).toContain(`共 ${REPORT_CARD_KNOWN_GAME_IDS.length} 个`);

    const fields = interfaceFields(REPORT_CARD_SOURCE, 'ReportCard');
    expect(fields).toHaveLength(7);
    for (const field of fields) {
      expect(CONTRACT, `contract should name the ${field} field`).toContain(
        `\`${field}\``,
      );
    }

    for (const result of REPORT_CARD_RESULTS) {
      expect(CONTRACT, `contract should name the ${result} result`).toContain(
        `\`${result}\``,
      );
    }

    for (const gameId of REPORT_CARD_KNOWN_GAME_IDS) {
      expect(CONTRACT, `contract should list the known game ${gameId}`).toContain(
        `\`${gameId}\``,
      );
    }
  });

  it('lists exactly the six report-summary games and excludes the blank example', () => {
    expect([...REPORT_SUMMARY_GAME_IDS]).toEqual(GAME_ROWS.map((row) => row.id));
    expect(REPORT_SUMMARY_GAME_IDS).toHaveLength(6);
    expect(REPORT_SUMMARY_GAME_IDS).not.toContain('blank');
    expect(CONTRACT).toMatch(/`blank` 故意除外/);

    for (const row of GAME_ROWS) {
      expect(CONTRACT, `contract should list ${row.id}`).toContain(`\`${row.id}\``);
      expect(CONTRACT, `contract should list the ${row.id} title`).toContain(row.title);
      expect(CONTRACT, `contract should list the ${row.id} accent`).toContain(row.accent);
    }
  });

  it('records the link codec limits and every ReportLinkErrorCode', () => {
    const code = encodeReportLink(SNAKE_CARD);
    expect(decodeReportLink(code).ok).toBe(true);
    expect(reportHref('snake', code)).toBe(`#/report/snake/${code}`);

    expect(CONTRACT).toContain('`encodeReportLink`');
    expect(CONTRACT).toContain('`decodeReportLink`');
    expect(CONTRACT).toContain('`reportHref`');
    expect(CONTRACT).toContain('`#/report/<game>/<code>`');
    expect(CONTRACT).toContain('base64url');
    expect(CONTRACT).toContain(`（${REPORT_LINK_MAX_CODE_LENGTH}）`);
    expect(CONTRACT).toContain(`（${REPORT_LINK_MAX_TEXT_LENGTH}）`);
    expect(CONTRACT).toContain(`\`REPORT_LINK_VERSION\` 为 ${REPORT_LINK_VERSION}`);

    const errorCodes = typeUnionMembers(REPORT_LINK_SOURCE, 'ReportLinkErrorCode');
    expect(errorCodes).toHaveLength(10);
    for (const errorCode of errorCodes) {
      expect(CONTRACT, `contract should list the ${errorCode} error code`).toContain(
        `\`${errorCode}\``,
      );
    }
  });

  it('records the read-only report page and all four error reasons', () => {
    expect(CONTRACT).toContain(REPORT_PAGE_ERROR_TITLE);
    expect(CONTRACT).toContain("import('./report-page')");
    expect(CONTRACT).toContain('懒加载');
    expect(CONTRACT).toContain('文字摘要');

    const reasons = typeUnionMembers(REPORT_PAGE_SOURCE, 'ReportPageErrorReason');
    expect(reasons).toEqual([
      'invalid-route',
      'unreadable-link',
      'game-mismatch',
      'unsupported-game',
    ]);
    for (const reason of reasons) {
      expect(CONTRACT, `contract should name the ${reason} reason`).toContain(
        `\`${reason}\``,
      );
    }

    const code = encodeReportLink(SNAKE_CARD);
    expect(resolveReportPageState(`#/report/snake/${code}`).kind).toBe('ready');

    const invalidRoute = pageError('#/report/');
    expect(invalidRoute.reason).toBe('invalid-route');
    const unreadable = pageError('#/report/snake/$$$$');
    expect(unreadable.reason).toBe('unreadable-link');
    const mismatch = pageError(`#/report/tetris/${code}`);
    expect(mismatch.reason).toBe('game-mismatch');
    const unsupported = pageError(`#/report/blank/${encodeReportLink(BLANK_CARD)}`);
    expect(unsupported.reason).toBe('unsupported-game');

    for (const error of [invalidRoute, unreadable, mismatch, unsupported]) {
      expect(CONTRACT, `contract should record: ${error.message}`).toContain(
        error.message,
      );
    }

    // The page is a read-only view: no storage, clock, high score or save.
    for (const token of ['storage', '时钟', '最高分', '不写存档', '不 mount 游戏']) {
      expect(CONTRACT).toContain(token);
    }
  });

  it('records the shared save action and the Zhen Sha exception', () => {
    expect(CONTRACT).toContain('src/games/report-save-action.ts');
    expect(CONTRACT).toContain('src/games/zhen-sha/zhen-sha-view.ts');
    expect(CONTRACT).toContain('「保存战报」');
    expect(CONTRACT).toContain('「保存战绩符」');
    expect(CONTRACT).toMatch(/五款[^。\n]*「保存战报」/);
    expect(CONTRACT).toMatch(/镇煞[^。\n]*「保存战绩符」/);
    expect(CONTRACT).toMatch(/唯一[^。\n]*例外/);
  });

  it('documents the report-card entries for all three Playwright projects', () => {
    const testing = section(FRAMEWORK, '## 12. 测试', '\n## 13. ');
    const limits = tailSection(FRAMEWORK, '## 14. 性能与已知限制');

    for (const spec of [
      'tests/e2e/report-card.spec.ts',
      'tests/e2e/report-card.mobile.spec.ts',
      'tests/e2e/report-card.mobile.webkit.spec.ts',
      'tests/e2e/report-card-mobile-cases.ts',
      'tests/e2e/report-card-page.ts',
    ]) {
      expect(testing, `section 12 should name ${spec}`).toContain(spec);
    }

    for (const command of [
      'npx playwright install chromium webkit',
      'npm run test:e2e',
      'npm run test:e2e:webkit',
    ]) {
      expect(testing, `section 12 should document ${command}`).toContain(command);
    }

    expect(limits).toContain('战报三项目用例');
    for (const spec of [
      'tests/e2e/report-card.spec.ts',
      'tests/e2e/report-card.mobile.spec.ts',
      'tests/e2e/report-card.mobile.webkit.spec.ts',
      'tests/e2e/report-card-mobile-cases.ts',
      'tests/e2e/report-card-page.ts',
    ]) {
      expect(limits, `section 14 should name ${spec}`).toContain(spec);
    }
  });

  it('stays consistent with the README report-card wording', () => {
    for (const token of [
      '「保存战报」',
      '「保存战绩符」',
      '5 条合法 / 11 条非法',
      'tests/e2e/report-card.spec.ts',
      'tests/e2e/report-card.mobile.webkit.spec.ts',
    ]) {
      expect(README, `README should keep the ${token} wording`).toContain(token);
    }
  });
});
