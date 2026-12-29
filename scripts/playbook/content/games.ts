import type {
  PlaybookBodyBlock,
  PlaybookChapter,
  PlaybookContent,
  PlaybookEntry,
} from '../types';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_TIERS,
} from '../../../src/share/difficulty';
import { gamepadHintFor } from '../../../src/share/gamepad-controls';
import {
  keyboardControlsFor,
  keyboardKeycapFor,
  type KeyboardControl,
} from '../../../src/share/keyboard-controls';
import { GHOST_STANDARD_FIRST_TELEGRAPH_TICKS } from '../../../src/share/ghost-contract';
import { SNAKE_DIFFICULTY_CONFIGS } from '../../../src/games/snake/difficulty';
import { TETRIS_DIFFICULTY_CONFIGS } from '../../../src/games/tetris/difficulty';
import { DIFFICULTY_CONFIGS as GAME_2048_DIFFICULTY_CONFIGS } from '../../../src/games/2048/difficulty';
import { BREAKOUT_DIFFICULTY_CONFIGS } from '../../../src/games/breakout/difficulty';
import { DIFFICULTY_PRESETS } from '../../../src/games/minesweeper/difficulty';
import {
  MAX_COLS,
  MAX_ROWS,
  MIN_COLS,
  MIN_ROWS,
} from '../../../src/games/minesweeper/engine';
import {
  FIRST_TELEGRAPH_TICKS,
  MAX_HITS,
  MOMENTUM_FOR_BREAK,
  SCORE_FINISHER,
  SCORE_NORMAL,
  SCORE_PERFECT,
} from '../../../src/games/zhen-sha/engine';
import { TUTORIAL_FIRST_TELEGRAPH_TICKS } from '../../../src/games/zhen-sha/tutorial';

/**
 * Six filled game quick-reference chapters (#2165 t1).
 *
 * The chapter anchors, titles and order are the stable contract from #2164.
 * Facts live in plain, statically serialisable body blocks. Keyboard keycaps
 * and actions, gamepad hints and difficulty tier labels are derived from the
 * shared contracts instead of being copied by hand; rule numbers for the four
 * tiered games come from their difficulty parameter tables.
 */

type GameId =
  | 'snake'
  | 'tetris'
  | '2048'
  | 'breakout'
  | 'minesweeper'
  | 'zhen-sha';

interface GameChapterSpec {
  readonly id: GameId;
  readonly order: number;
  readonly title: string;
  readonly summary: string;
  readonly rules: readonly (readonly string[])[];
  readonly difficulty: readonly PlaybookBodyBlock[];
  readonly difficultyTitle: string;
  readonly touch: readonly string[];
  readonly extras: PlaybookEntry | null;
  readonly extraLinks: readonly { readonly href: string; readonly label: string }[];
}

const RULES_COLUMNS = ['项目', '规则'] as const;
const DIFFICULTY_COLUMNS = ['档位', '差异'] as const;

/** Group `keyboardControlsFor` entries by code, preserving contract order. */
function keyboardGroups(
  gameId: string,
): readonly {
  readonly code: string;
  readonly controls: readonly KeyboardControl[];
}[] {
  const groups: {
    code: string;
    controls: KeyboardControl[];
  }[] = [];
  for (const control of keyboardControlsFor(gameId)) {
    const existing = groups.find((group) => group.code === control.code);
    if (existing === undefined) {
      groups.push({ code: control.code, controls: [control] });
    } else {
      existing.controls.push(control);
    }
  }
  return groups;
}

/** Prefix a phase label unless the shared action copy already starts with it. */
function withPhaseLabel(
  action: string,
  label: '按下' | '松开',
): string {
  return action.startsWith(label) ? action : `${label}：${action}`;
}

/** Pair press/release actions on one row; keep single one-shot actions as-is. */
function keyboardActionCell(
  controls: readonly KeyboardControl[],
): string {
  const press = controls.find((control) => control.phase === 'press');
  const release = controls.find((control) => control.phase === 'release');
  if (press !== undefined && release !== undefined) {
    return `${withPhaseLabel(press.action, '按下')}；${withPhaseLabel(
      release.action,
      '松开',
    )}`;
  }
  return controls.map((control) => control.action).join('；');
}

/** Keyboard key table built code by code from the shared keyboard contract. */
function keyboardBlocks(gameId: string): readonly PlaybookBodyBlock[] {
  const rows = keyboardGroups(gameId).map((group) => [
    keyboardKeycapFor(gameId, group.code) ?? group.code,
    keyboardActionCell(group.controls),
  ]);
  return [
    {
      kind: 'table',
      caption: '键盘键位',
      columns: ['按键', '动作'],
      rows,
    },
  ];
}

/** Gamepad connection hint copied from the shared gamepad contract. */
function gamepadBlocks(gameId: string): readonly PlaybookBodyBlock[] {
  const hint = gamepadHintFor(gameId);
  if (hint === null || hint.trim() === '') {
    throw new Error(`missing gamepad hint for ${gameId}`);
  }
  return [
    {
      kind: 'paragraph',
      text: '连接任意标准手柄即可操作；全部手柄断开后游戏内提示移除，键盘可同时使用。',
    },
    { kind: 'note', text: `连接提示：${hint}` },
  ];
}

/** Three shared difficulty tiers for one of the four tiered games. */
function tieredDifficultyBlocks(
  gameId: 'snake' | 'tetris' | '2048' | 'breakout',
): readonly PlaybookBodyBlock[] {
  const rows = DIFFICULTY_TIERS.map((tier) => {
    const label = DIFFICULTY_LABELS[tier];
    switch (gameId) {
      case 'snake': {
        const config = SNAKE_DIFFICULTY_CONFIGS[tier];
        return [
          label,
          `初始每步 ${config.initialStepMs} ms；每吃一个果实减少 ${config.speedUpMs} ms，最低 ${config.minStepMs} ms`,
        ];
      }
      case 'tetris': {
        const config = TETRIS_DIFFICULTY_CONFIGS[tier];
        return [
          label,
          `初始下落每格 ${config.initialGravityMs} ms；每升 1 级减少 ${config.gravityStepMs} ms，最低 ${config.minGravityMs} ms`,
        ];
      }
      case '2048': {
        const config = GAME_2048_DIFFICULTY_CONFIGS[tier];
        const fourPercent = Math.round(config.fourChance * 100);
        return [
          label,
          `生成 4 的概率 ${fourPercent}%；开局放置 ${config.initialTiles} 个方块`,
        ];
      }
      case 'breakout': {
        const config = BREAKOUT_DIFFICULTY_CONFIGS[tier];
        return [
          label,
          `生命 ${config.lives} 条；挡板宽 ${config.paddleWidth}；初始球速 ${config.ballSpeed}；每关球速 +${config.ballSpeedGain}（上限 ${config.maxBallSpeed}）`,
        ];
      }
    }
  });
  return [
    {
      kind: 'table',
      caption: '三档难度差异',
      columns: DIFFICULTY_COLUMNS,
      rows,
    },
  ];
}

/** Minesweeper's three presets plus the custom board validation rules. */
function minesweeperDifficultyBlocks(): readonly PlaybookBodyBlock[] {
  const presetRows = DIFFICULTY_PRESETS.map((preset) => [
    preset.label,
    `${preset.rows} × ${preset.cols}`,
    `${preset.mines}`,
  ]);
  const rows = [
    ...presetRows,
    [
      '自定义',
      `${MIN_ROWS}–${MAX_ROWS} 行 × ${MIN_COLS}–${MAX_COLS} 列`,
      '1 ≤ 雷数 < 行 × 列，且要放得下首点安全区',
    ],
  ];
  return [
    {
      kind: 'table',
      caption: '难度预设与自定义',
      columns: ['难度', '棋盘', '雷数'],
      rows,
    },
    {
      kind: 'list',
      items: [
        '默认初级；切换预设或提交合法自定义后按新配置重建为待开始状态，同时停止旧计时并取消待触发长按。',
        '自定义配置恰好等于某档预设时同步该档选中态，否则不选中任何预设。',
        '非法行、列或雷数只在错误区显示中文原因，不改动当前棋局与计时。',
      ],
    },
  ];
}

/** Zhen Sha's standard opening and the duel flow. */
function zhenShaOpeningBlocks(): readonly PlaybookBodyBlock[] {
  const standardOpenings =
    GHOST_STANDARD_FIRST_TELEGRAPH_TICKS.join(' / ');
  return [
    {
      kind: 'table',
      caption: '标准开局与对局流程',
      columns: RULES_COLUMNS,
      rows: [
        [
          '标准开局',
          `首次访问的起手蓄力为 ${TUTORIAL_FIRST_TELEGRAPH_TICKS} tick，完成一次完美格挡后固定为 ${FIRST_TELEGRAPH_TICKS} tick；幽灵回放只接受 ${standardOpenings} tick 的标准开局`,
        ],
        [
          '对局流程',
          '黑煞出招前摇结束后，在命中判定区内轻点格挡；完美格挡积 1 点势，普通格挡得分但不积势',
        ],
        [
          '破防与终结',
          `累计 ${MOMENTUM_FOR_BREAK} 次完美格挡打破护体；破防窗口内按住蓄势并松手棍击，清空当前阶段`,
        ],
        [
          '蓄势',
          '按住蓄势，松开时蓄势完成则棍击，短按只格挡',
        ],
        [
          '计分',
          `完美格挡 +${SCORE_PERFECT}，普通格挡 +${SCORE_NORMAL}，终结棍击 +${SCORE_FINISHER}`,
        ],
        ['失败', `被未格挡的招式击中 ${MAX_HITS} 次即失败`],
        ['胜负', '打完全部阶段击败黑煞获胜；被击倒失败'],
      ],
    },
  ];
}

const GAME_SPECS: readonly GameChapterSpec[] = [
  {
    id: 'snake',
    order: 0,
    title: '贪食蛇',
    summary: '在 20 × 20 棋盘上吃果实变长加速，撞墙或撞到自己就结束。',
    rules: [
      ['棋盘', '20 × 20，初始长度 3，向右移动'],
      ['果实', '随机出现在空格；吃到后蛇增长 1 格、得分 +10'],
      ['转向', '不能 180° 反向；与当前方向相同或相反的转向被拒绝'],
      ['结束', '撞墙，或撞到自己的身体'],
      ['胜利', '蛇填满整个棋盘（食物无处生成）'],
      ['最高分', '按当前难度档记录在本机，刷新后仍在'],
    ],
    difficultyTitle: '难度',
    difficulty: tieredDifficultyBlocks('snake'),
    touch: [
      '触屏 D-pad 或在棋盘上滑动转向。',
      'D-pad 中间按钮开始 / 暂停。',
    ],
    extras: {
      id: 'game-snake-extras',
      order: 5,
      title: '双人同屏',
      blocks: [
        {
          kind: 'paragraph',
          text: '桌面双人同屏：两名玩家在同一块 20 × 20 共享棋盘上各控制一条蛇，共享同一颗果实。',
        },
        {
          kind: 'list',
          items: [
            '分座：玩家 1 使用方向键，玩家 2 使用 W A S D；P / Esc 暂停 / 继续，R 重开。',
            '手柄：桌面一人一个手柄（手柄 0 = 玩家 1，手柄 1 = 玩家 2），只有一把手柄时玩家 2 仍可用键盘。',
            '判负与平局：撞墙、撞自己或撞对方判负；同一 tick 双方都死亡判平局。',
            '限制：仅桌面，手机 / 窄屏不显示双人入口；双人局不写入单人续玩、最高分、难度偏好、战绩、成就、每日与挑战记录。',
          ],
        },
      ],
    },
    extraLinks: [],
  },
  {
    id: 'tetris',
    order: 1,
    title: '俄罗斯方块',
    summary: '旋转移动下落的七种方块，消行得分并逐级加速。',
    rules: [
      ['棋盘', '10 × 20；I / O / T / S / Z / J / L 七种方块，七袋随机保证每袋各出现一次'],
      ['旋转', '顺时针旋转；贴墙或贴地时尝试小幅踢墙、踢地'],
      ['消行得分', '一次消 1 / 2 / 3 / 4 行得 100 / 300 / 500 / 800 分 × 当前等级'],
      ['等级', '每消 10 行升 1 级；下落间隔随难度档变化，见难度表'],
      ['软降', '按住 ↓ / S 以每格 45 ms 加速下落；空格硬降到底并立即锁定'],
      ['结束', '新方块在出生位置被挡住（堆到顶部）'],
      ['最高分', '按当前难度档记录在本机，刷新后仍在；三档各记各的'],
    ],
    difficultyTitle: '难度',
    difficulty: tieredDifficultyBlocks('tetris'),
    touch: [
      '窄屏或触屏设备显示 ← ↻ → / ↓ ⤓ ⏸ 按钮。',
      '← ↻ → 移动与旋转，↓ 加速下落，⤓ 硬降，⏸ 暂停或继续。',
    ],
    extras: {
      id: 'game-tetris-extras',
      order: 5,
      title: '双人同屏',
      blocks: [
        {
          kind: 'paragraph',
          text: '桌面双人同屏：两块独立 10 × 20 棋盘，两名玩家各用一套键位同时下落方块。',
        },
        {
          kind: 'list',
          items: [
            '分座：玩家 1 方向键移动 / 旋转 / 软降，空格硬降；玩家 2 W A S D 移动 / 旋转 / 软降，Enter 硬降；P / Esc 暂停 / 继续，R 重开。',
            '手柄：桌面一人一个手柄（手柄 0 = 玩家 1，手柄 1 = 玩家 2），只有一把手柄时玩家 2 仍可用键盘。',
            '攻击：一次消 2 / 3 / 4 行向对手发送 1 / 2 / 4 行垃圾行（每行 9 个实心格 + 1 个空洞）；消 1 行不攻击。',
            '判负与平局：堆到顶判负；同一 tick 双方都死亡判平局。',
            '限制：仅桌面，手机 / 窄屏不显示双人入口；双人局不写入单人续玩、最高分、难度偏好、战绩、成就、每日、挑战与幽灵记录。',
          ],
        },
      ],
    },
    extraLinks: [],
  },
  {
    id: '2048',
    order: 2,
    title: '2048',
    summary: '在 4 × 4 棋盘上滑动合并相同数字，凑出 2048 并刷新最高分。',
    rules: [
      ['棋盘', '4 × 4；开局随机放置初始方块，数量与 4 的概率随难度档变化，见难度表'],
      ['移动', '一次只向一个方向滑动，所有方块尽量靠向该方向'],
      ['合并', '相邻的相同数字合并为两倍；一次移动中每个方块最多参与一次合并'],
      ['生成', '每次有效移动后在随机空格生成一个 2 或 4'],
      ['计分', '每次合并后的数值累加到得分；有效移动不额外加分'],
      ['结束', '棋盘填满，且四个方向都没有可移动或可合并的方块'],
      ['重开', '结束后按 R 或点击「再来一局」；重开后得分归零'],
      ['最高分', '按当前难度档记录在本机，刷新后仍在'],
    ],
    difficultyTitle: '难度',
    difficulty: tieredDifficultyBlocks('2048'),
    touch: ['在棋盘上滑动（手指或鼠标），方向与手势一致，向对应方向移动并合并。'],
    extras: null,
    extraLinks: [],
  },
  {
    id: 'breakout',
    order: 3,
    title: '打砖块',
    summary: '左右移动挡板接住小球，打光砖块过关。',
    rules: [
      ['球场', '480 × 720 逻辑球场；挡板在底部左右移动，接住小球并改变反弹角度'],
      ['砖块', '每关 10 列，第 1 关 4 行；每两行一个颜色档位（共 4 档）'],
      ['计分', '每击碎一块砖 +10 分'],
      ['生命', '小球落出底部扣 1 条命；生命数随难度档变化，见难度表'],
      ['过关', '打光当前关所有砖块；下一关砖块行数 +1（最多 8 行），球速按难度档的每关增幅提升并受上限约束'],
      ['结束', '生命用完，显示本局得分、到达关卡与重开入口'],
      ['重开', '结束后按 R 或点击「再来一局」；重开后得分、生命与关卡全部复位'],
      ['最高分', '按当前难度档记录在本机，刷新后仍在；三档各记各的'],
    ],
    difficultyTitle: '难度',
    difficulty: tieredDifficultyBlocks('breakout'),
    touch: [
      '在球场上拖动，或按住左右两侧移动挡板（触屏或鼠标拖动）。',
      '窄屏或触屏设备显示触屏操作提示。',
    ],
    extras: null,
    extraLinks: [],
  },
  {
    id: 'minesweeper',
    order: 4,
    title: '扫雷',
    summary: '根据数字推断地雷位置，翻开全部安全格获胜。',
    rules: [
      ['棋盘', '默认初级 9 × 9 / 10 雷；切换难度或提交自定义后按所选配置重建'],
      ['安全开局', '第一次翻开的格子及其八个邻居不会布雷'],
      ['翻开', '翻开空格会连锁展开周围没有相邻雷的区域；数字表示周围八格的雷数'],
      ['插旗', '右键在未翻开的格子上插旗 / 取消旗，剩余雷数随之变化；旗子数量可以超过雷数'],
      ['结束', '翻开地雷立即失败；翻开全部安全格获胜'],
      ['计时', '第一次翻开开始计时，结束或重开后停止 / 归零'],
      ['最高用时', '获胜后把本局用时记入本机最高用时榜，只保留更短用时；失败局不记录'],
      ['重开', '结束遮罩或侧栏「重开」按钮按当前配置重置整局'],
    ],
    difficultyTitle: '难度',
    difficulty: minesweeperDifficultyBlocks(),
    touch: [
      '触屏轻点格子翻开；一次轻点只产生一次翻开。',
      '触屏长按格子约 0.5 秒插旗 / 取消旗。',
      '长按期间移动超过阈值、滚动或指针取消都会放弃本次长按，避免误触。',
    ],
    extras: {
      id: 'game-minesweeper-extras',
      order: 5,
      title: '联机扫雷',
      blocks: [
        {
          kind: 'paragraph',
          text: '联机扫雷入口是 #/online/minesweeper：创建或加入房间，一个房间只有两个座位。',
        },
        {
          kind: 'list',
          items: [
            '房主用分享链接 #/online/minesweeper?room=<roomId> 邀请对手；对手打开后房间号已预填，填入昵称并提交「加入房间」才进入。',
            '系列赛三局两胜：第 1 局房主先手，之后每局轮换先手；任一方先到 2 胜结束，否则最多打满 3 局（平局记录但不加分）。',
            '仅支持 2 人同房，暂无观战、匹配或额外座位；房间与系列比分只存在于房间服务进程内，进程重启即丢失。',
          ],
        },
        {
          kind: 'links',
          items: [
            {
              href: '#/online/minesweeper',
              label: '联机扫雷入口（#/online/minesweeper）',
            },
          ],
        },
      ],
    },
    extraLinks: [],
  },
  {
    id: 'zhen-sha',
    order: 5,
    title: '镇煞',
    summary: '轻点格挡杀招、长按蓄势，破防后松手一棍定胜负。',
    rules: [
      ['目标', `击败黑煞；被未格挡的招式击中 ${MAX_HITS} 次失败`],
      ['格挡', '轻点格挡杀招；在杀招出手前一瞬轻点才是完美格挡'],
      ['破防', `累计 ${MOMENTUM_FOR_BREAK} 次完美格挡打破护体；破防后按住蓄势、松手棍击，清空当前阶段`],
      ['蓄势', '按住蓄势，松开时蓄势完成则棍击，短按只格挡'],
      ['计分', `完美格挡 +${SCORE_PERFECT}，普通格挡 +${SCORE_NORMAL}，终结棍击 +${SCORE_FINISHER}`],
      ['结束', '打完全部阶段击败黑煞获胜；被击倒失败'],
    ],
    difficultyTitle: '标准开局与对局流程',
    difficulty: zhenShaOpeningBlocks(),
    touch: [
      '轻点格挡，按住蓄势，松手棍击：指针与触屏手势分别对应这三种动作。',
      '按住一段时间后蓄势完成，短按只格挡。',
    ],
    extras: {
      id: 'game-zhen-sha-extras',
      order: 5,
      title: '幽灵同场',
      blocks: [
        {
          kind: 'paragraph',
          text: '幽灵同场只属于镇煞：打完一局后可在结算页复制幽灵链接 #/games/zhen-sha?ghost=<code>，朋友打开后在本机与自己的这一局并排回放。',
        },
        {
          kind: 'list',
          items: [
            '幽灵参数与每日 ?daily=、挑战 ?challenge= 正交，不替换本地 seed 与难度配置。',
            `标准开局只接受 ${GHOST_STANDARD_FIRST_TELEGRAPH_TICKS.join(' / ')} tick；非标准开局显示提示并按本地开局继续。`,
            '回放只比较，不写幽灵账本；幽灵链接只在本机浏览器内回放。',
          ],
        },
        {
          kind: 'links',
          items: [{ href: '#system-ghosts', label: '幽灵（系统章节）' }],
        },
      ],
    },
    extraLinks: [{ href: '#system-ghosts', label: '幽灵（系统章节）' }],
  },
];

/** Chapter entry for the play link and the shared system-chapter links. */
function playEntry(spec: GameChapterSpec): PlaybookEntry {
  return {
    id: `game-${spec.id}-play`,
    order: spec.extras === null ? 5 : 6,
    title: '去玩与相关章节',
    blocks: [
      {
        kind: 'paragraph',
        text: '每日一局与挑战链接的通用说明见系统章节；挑战结算与本机成绩记录在战绩册。',
      },
      {
        kind: 'links',
        items: [
          { href: `#/games/${spec.id}`, label: `去玩${spec.title}` },
          { href: '#system-daily', label: '每日一局（系统章节）' },
          { href: '#system-records', label: '战绩册与最高分（系统章节）' },
          { href: '#system-achievements', label: '成就（系统章节）' },
          ...spec.extraLinks,
        ],
      },
      {
        kind: 'note',
        text: '本页只写玩法、难度、键位与入口；每日刷新、挑战码与战绩规则以系统章节为准。',
      },
    ],
  };
}

function chapterFor(spec: GameChapterSpec): PlaybookChapter {
  const entries: PlaybookEntry[] = [
    {
      id: `game-${spec.id}-rules`,
      order: 0,
      title: '规则与胜负',
      blocks: [
        {
          kind: 'table',
          caption: '规则与胜负',
          columns: RULES_COLUMNS,
          rows: spec.rules,
        },
      ],
    },
    {
      id: `game-${spec.id}-difficulty`,
      order: 1,
      title: spec.difficultyTitle,
      blocks: spec.difficulty,
    },
    {
      id: `game-${spec.id}-keyboard`,
      order: 2,
      title: '键盘键位',
      blocks: keyboardBlocks(spec.id),
    },
    {
      id: `game-${spec.id}-gamepad`,
      order: 3,
      title: '手柄',
      blocks: gamepadBlocks(spec.id),
    },
    {
      id: `game-${spec.id}-touch`,
      order: 4,
      title: '触屏操作',
      blocks: [{ kind: 'list', items: spec.touch }],
    },
  ];
  if (spec.extras !== null) {
    entries.push(spec.extras);
  }
  entries.push(playEntry(spec));
  return {
    id: `game-${spec.id}`,
    order: spec.order,
    title: spec.title,
    summary: spec.summary,
    entries,
  };
}

export const PLAYBOOK_GAMES_CONTENT: PlaybookContent = {
  chapters: GAME_SPECS.map(chapterFor),
};
