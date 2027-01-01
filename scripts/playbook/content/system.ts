import type { PlaybookContent, PlaybookLink } from '../types';

/**
 * System chapters in their canonical order (#2166 t1), filled from the
 * current product behaviour documented in README.md and docs/framework.md.
 *
 * Every entry points at a normal `<a href>` route or in-page anchor; facts
 * about storage stay inside the local `playground:v1:` namespace. Keep this
 * module independent from `games.ts` and only import the shared contract.
 */

const GAME_CHAPTER_LINKS: readonly PlaybookLink[] = [
  { href: '#game-snake', label: '贪食蛇玩法章节' },
  { href: '#game-tetris', label: '俄罗斯方块玩法章节' },
  { href: '#game-2048', label: '2048 玩法章节' },
  { href: '#game-breakout', label: '打砖块玩法章节' },
  { href: '#game-minesweeper', label: '扫雷玩法章节' },
  { href: '#game-zhen-sha', label: '镇煞玩法章节' },
];

const GAME_ROUTE_LINKS: readonly PlaybookLink[] = [
  { href: '#/games/snake', label: '玩贪食蛇（#/games/snake）' },
  { href: '#/games/tetris', label: '玩俄罗斯方块（#/games/tetris）' },
  { href: '#/games/2048', label: '玩 2048（#/games/2048）' },
  { href: '#/games/breakout', label: '玩打砖块（#/games/breakout）' },
  { href: '#/games/minesweeper', label: '玩扫雷（#/games/minesweeper）' },
  { href: '#/games/zhen-sha', label: '玩镇煞（#/games/zhen-sha）' },
];

const DIFFICULTY_GAME_ROUTE_LINKS: readonly PlaybookLink[] = [
  { href: '#/games/snake', label: '贪食蛇（#/games/snake）' },
  { href: '#/games/tetris', label: '俄罗斯方块（#/games/tetris）' },
  { href: '#/games/2048', label: '2048（#/games/2048）' },
  { href: '#/games/breakout', label: '打砖块（#/games/breakout）' },
];

const ACHIEVEMENT_ROWS: readonly (readonly [string, string, string])[] = [
  ['贪食蛇·首局', '在「贪食蛇」完成 1 局', '1 局'],
  ['贪食蛇·十局', '在「贪食蛇」完成 10 局', '10 局'],
  ['俄罗斯方块·首局', '在「俄罗斯方块」完成 1 局', '1 局'],
  ['俄罗斯方块·十局', '在「俄罗斯方块」完成 10 局', '10 局'],
  ['2048·首局', '在「2048」完成 1 局', '1 局'],
  ['2048·十局', '在「2048」完成 10 局', '10 局'],
  ['打砖块·首局', '在「打砖块」完成 1 局', '1 局'],
  ['打砖块·十局', '在「打砖块」完成 10 局', '10 局'],
  ['扫雷·首局', '在「扫雷」完成 1 局', '1 局'],
  ['扫雷·十局', '在「扫雷」完成 10 局', '10 局'],
  ['镇煞·首局', '在「镇煞」完成 1 局', '1 局'],
  ['镇煞·十局', '在「镇煞」完成 10 局', '10 局'],
  ['六款全能', '集齐 6 款游戏各完成至少 1 局', '6 款'],
  ['十局成就', '累计完成 10 局', '10 局'],
  ['五十局成就', '累计完成 50 局', '50 局'],
  ['三日打卡', '每日一局累计打卡 3 天', '3 天'],
  ['十日打卡', '每日一局累计打卡 10 天', '10 天'],
  ['三十日打卡', '每日一局累计打卡 30 天', '30 天'],
];

export const PLAYBOOK_SYSTEM_CONTENT: PlaybookContent = {
  chapters: [
    {
      id: 'system-daily',
      order: 0,
      title: '每日一局',
      entries: [
        {
          id: 'system-daily-overview',
          order: 0,
          title: '入口与轮换',
          blocks: [
            {
              kind: 'paragraph',
              text: '每天按本机日期轮换六款完整游戏（贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞）；同一天永远得到同一款游戏、同一个 seed 与同一份固定开局配置，四款难度游戏固定以普通档开局。',
            },
            {
              kind: 'paragraph',
              text: '入口是普通链接「每日一局」#/daily；页面主按钮把当天日期以 ?daily=YYYY-MM-DD 透传到当天游戏的路由 #/games/<id>。日期不合法或与当天轮换不匹配时，页面提示原因并回退普通随机开局。',
            },
            {
              kind: 'links',
              items: [
                { href: '#/daily', label: '每日一局页面（#/daily）' },
                ...GAME_ROUTE_LINKS,
                { href: '#system-records', label: '相关：战绩册与最高分' },
                { href: '#system-achievements', label: '相关：成就' },
                { href: '#system-save', label: '相关：存档' },
              ],
            },
          ],
        },
        {
          id: 'system-daily-record',
          order: 1,
          title: '打卡记录与连续天数',
          blocks: [
            {
              kind: 'paragraph',
              text: '打卡记录只写本机 playground:v1:daily.history 这一个键，位于 playground:v1: 命名空间，用来保存每天的成绩卡；同一天只有一条记录。',
            },
            {
              kind: 'list',
              items: [
                '每天只记当天首条：同一天重放、刷新或再次结算都不覆盖第一次写入的成绩。',
                '连续天数按相邻自然日累计：跨到次日再打就会连起来，漏掉一天则从下一天重新计数。',
              ],
            },
            {
              kind: 'note',
              text: '边界：每日一局只保存在当前浏览器本机，不跨设备自动同步；未打的当天不会补记，重放不覆盖首条。',
            },
            {
              kind: 'links',
              items: [
                ...GAME_CHAPTER_LINKS,
                { href: '#system-ghosts', label: '相关：幽灵' },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'system-records',
      order: 1,
      title: '战绩册与最高分',
      entries: [
        {
          id: 'system-records-history',
          order: 0,
          title: '战绩册（#/records）',
          blocks: [
            {
              kind: 'paragraph',
              text: '战绩册页面 #/records 从大厅「战绩册」入口进入；按保存时间从新到旧列出六款完整游戏（贪食蛇、俄罗斯方块、2048、打砖块、扫雷与镇煞）完成一局后保存的战报卡，每条记录可打开只读战报深链 #/report/<game>/<code>。',
            },
            {
              kind: 'paragraph',
              text: '整份列表只存在一个本机键 playground:v1:report.history（report.history 加 playground:v1: 前缀），内容为版本化的 { version: 1, entries }，位于 playground:v1: 命名空间。',
            },
            {
              kind: 'list',
              items: [
                '最多保留 30 条，超出后丢弃最旧的记录。',
                '按内容去重：同一张战报卡按内容识别，重复保存同一张卡（即使保存时间不同）不会新增记录。',
                '清空战绩只删 report.history（即 playground:v1:report.history），最高分区、12 个最高分键、成就进度与其它 playground:v1: 键保持不变。',
                '旧版本、损坏 JSON 或非法字段视为空列表并移出该键；存储不可用时读写静默降级。',
              ],
            },
            {
              kind: 'links',
              items: [
                { href: '#/records', label: '战绩册页面（#/records）' },
                { href: '#system-achievements', label: '相关：成就' },
                { href: '#system-save', label: '相关：存档' },
                { href: '#system-daily', label: '相关：每日一局' },
              ],
            },
          ],
        },
        {
          id: 'system-records-best',
          order: 1,
          title: '本机最高分',
          blocks: [
            {
              kind: 'paragraph',
              text: '战绩册始终渲染「本机最高分」区，覆盖四款难度游戏（贪食蛇、俄罗斯方块、2048、打砖块）× 三档（简单 / 普通 / 困难）共 12 个值，战绩为空与非空都显示。',
            },
            {
              kind: 'paragraph',
              text: '数据来自 playground:v1:<gameId>.best.<difficulty>（例如 playground:v1:snake.best.normal）；贪食蛇与 2048 的普通档兼容旧键 playground:v1:snake.highscore 与 playground:v1:2048.best 并取新旧较大值，缺失、非法或负值显示 0。',
            },
            {
              kind: 'paragraph',
              text: '只有本局得分严格超过当前档已有最高分才写入当前档键；清空战绩只删 report.history，不影响最高分区与最高分键，战绩册本身只读展示这些值。',
            },
            {
              kind: 'links',
              items: [
                ...GAME_CHAPTER_LINKS,
                ...DIFFICULTY_GAME_ROUTE_LINKS,
              ],
            },
            {
              kind: 'note',
              text: '边界：本机最高分只保存在当前浏览器本机，不跨设备自动同步；战绩册页面不写入任何最高分键。',
            },
          ],
        },
      ],
    },
    {
      id: 'system-achievements',
      order: 2,
      title: '成就',
      entries: [
        {
          id: 'system-achievements-wall',
          order: 0,
          title: '成就墙与进度',
          blocks: [
            {
              kind: 'paragraph',
              text: '入口是普通链接 #/achievements，也可从大厅「成就墙 · X/18」入口或战绩册操作区进入；成就墙按六款游戏加「全局」分组，摘要显示「已解锁 X / 18」，页面共列出 18 枚徽章。',
            },
            {
              kind: 'paragraph',
              text: '整份进度只存在一个本机键 playground:v1:achievement.progress（{ version: 1, plays, dailyDays }），位于 playground:v1: 命名空间；正常游玩中每完成一局把对应游戏计数 +1，每日一局只在当天首条打卡被接受时把 dailyDays +1，计数不会因重放或刷新而回退。',
            },
            {
              kind: 'list',
              items: [
                '成就进度与战绩册是两份独立数据：清空战绩只删 report.history，不会删除、重置或降低 achievement.progress。',
                '重放或刷新不会让计数回退；导入按存档里的 achievement.progress 整份还原，不与当前进度合并或取大。',
                '重复导入同一份存档是幂等的，键值逐字节还原；导入较旧的存档会把进度还原为存档里的值，可能低于当前计数。',
                '成就进度随存档导出 / 导入整份往返，导出的 playground:v1: 键原样包含 achievement.progress。',
              ],
            },
            {
              kind: 'note',
              text: '边界：成就进度只保存在当前浏览器本机，不跨设备自动同步；成就墙只读投影进度，不写存储。',
            },
            {
              kind: 'links',
              items: [
                { href: '#/achievements', label: '成就墙页面（#/achievements）' },
                { href: '#system-daily', label: '相关：每日一局' },
                { href: '#system-records', label: '相关：战绩册与最高分' },
                { href: '#system-save', label: '相关：存档' },
              ],
            },
          ],
        },
        {
          id: 'system-achievements-catalog',
          order: 1,
          title: '18 枚徽章总览',
          blocks: [
            {
              kind: 'paragraph',
              text: '下面 18 枚徽章按 ACHIEVEMENT_CATALOG 的现有目录顺序逐条列出：六款游戏各「首局」「十局」两枚，共 12 枚，再加 6 枚全局徽章；标题、条件与目标照录，总计 18 枚。',
            },
            {
              kind: 'table',
              caption: '全部 18 枚徽章（六款各 2 枚 + 6 枚全局）',
              columns: ['徽章', '条件', '目标'],
              rows: ACHIEVEMENT_ROWS,
            },
            {
              kind: 'paragraph',
              text: '未解锁的徽章显示解锁条件与当前进度；全部解锁后页面显示「18 枚徽章已全部解锁」。',
            },
            {
              kind: 'links',
              items: [...GAME_CHAPTER_LINKS, ...GAME_ROUTE_LINKS],
            },
          ],
        },
      ],
    },
    {
      id: 'system-ghosts',
      order: 3,
      title: '幽灵',
      entries: [
        {
          id: 'system-ghosts-overview',
          order: 0,
          title: '幽灵同场与链接',
          blocks: [
            {
              kind: 'paragraph',
              text: '幽灵同场只属于镇煞：打完一局后可在结算页「复制幽灵链接」，把开局节奏、每个动作的绝对固定 tick 与结果编码成 #/games/zhen-sha?ghost=<code>；朋友打开后在本机用自己的这一局旁边并行回放。',
            },
            {
              kind: 'paragraph',
              text: '幽灵参数与每日 ?daily=、挑战 ?challenge= 正交，不替换本地 seed 与难度配置；标准开局只接受 180 / 270 tick，非标准开局只显示提示并按本地开局继续。',
            },
            {
              kind: 'links',
              items: [
                { href: '#/games/zhen-sha', label: '玩镇煞（#/games/zhen-sha）' },
                { href: '#game-zhen-sha', label: '镇煞玩法章节' },
                { href: '#system-daily', label: '相关：每日一局' },
                { href: '#system-save', label: '相关：存档' },
              ],
            },
          ],
        },
        {
          id: 'system-ghosts-ledger',
          order: 1,
          title: '幽灵账本与幽灵墙',
          blocks: [
            {
              kind: 'paragraph',
              text: '幽灵账本只有一个存储键 playground:v1:ghost.history，只保留镇煞的录制；最多 20 条，整份 payload 通常不超过 32768 UTF-8 字节，超限时从最旧的一条开始淘汰但至少保留最新一条——单条合法录制本身超过 32768 B 时 payload 会超过该预算。',
            },
            {
              kind: 'paragraph',
              text: '幽灵墙 #/ghosts 是账本的只读投影：按保存时间最新在前列出日期、结果与用时，可编码的条目链回同一局的 ?ghost= 回放；空账本显示「还没有幽灵」。',
            },
            {
              kind: 'paragraph',
              text: '清空是页内二次确认，确认后只删除 playground:v1:ghost.history，其它 playground:v1: 键不受影响；损坏的整份 payload（非法 JSON、版本不认识或 entries 不是数组）读取时自愈为空账本并清掉该键；超出 32768 B 字节预算的 payload 读取时不会清空账本或删键，只会从最旧条目开始淘汰、至少保留最新一条，并把裁剪后的 payload 写回。',
            },
            {
              kind: 'links',
              items: [
                { href: '#/ghosts', label: '幽灵墙页面（#/ghosts）' },
                { href: '#system-achievements', label: '相关：成就' },
                { href: '#system-records', label: '相关：战绩册与最高分' },
              ],
            },
            {
              kind: 'note',
              text: '边界：幽灵链接只在本机浏览器内回放，不跨设备自动同步；回放只比较，不写幽灵账本。',
            },
          ],
        },
      ],
    },
    {
      id: 'system-save',
      order: 4,
      title: '存档',
      entries: [
        {
          id: 'system-save-export',
          order: 0,
          title: '导出存档',
          blocks: [
            {
              kind: 'paragraph',
              text: '入口是战绩册页面 #/records 的「导出存档」；它把本机 localStorage 中 playground:v1: 命名空间下的全部键（战绩册、每日打卡与连续天数、各游戏最高分、最近游玩、成就进度、幽灵账本、未完成续玩与设置等）导出为一个 UTF-8 JSON 文件。',
            },
            {
              kind: 'paragraph',
              text: '文件格式为 { format: "playground-arcade-save", version: 1, app: "playground-arcade", exportedAt, keys }，keys 只包含 playground:v1: 前缀的键且值必须是字符串；文件上限 512 KiB（524288 字节）与 200 个键，下载名为 playground-arcade-save-YYYYMMDD-HHMMSS.json。',
            },
            {
              kind: 'links',
              items: [
                { href: '#/records', label: '战绩册页面（#/records）' },
                { href: '#system-records', label: '相关：战绩册与最高分' },
                { href: '#system-achievements', label: '相关：成就' },
                { href: '#system-settings', label: '相关：设置' },
                { href: '#system-daily', label: '相关：每日一局' },
              ],
            },
          ],
        },
        {
          id: 'system-save-import',
          order: 1,
          title: '导入存档与边界',
          blocks: [
            {
              kind: 'paragraph',
              text: '入口是同一页面的「导入存档」：选择同一应用导出的文件后，先完整校验格式、版本、应用标记、键前缀、JSON 与大小；校验失败、取消或按 Esc 时本机数据一个字节都不改。',
            },
            {
              kind: 'paragraph',
              text: '导入只做整份还原，不做合并：确认后先删除当前所有 playground:v1: 键，再写入文件里的键；其它命名空间的键不读也不删，不碰其它命名空间。',
            },
            {
              kind: 'paragraph',
              text: '确认框会写明「将用存档里的 N 个键整份覆盖本机数据」并提示无法撤销；导入成功后设置立即生效，最高分区与战绩册随之重绘。',
            },
            {
              kind: 'note',
              text: '边界：只还原本机 playground:v1: 命名空间内的键，不合并两台设备记录，也不能只挑一款游戏或某一天导入；后一次导入覆盖前一次。',
            },
            {
              kind: 'links',
              items: [
                ...GAME_CHAPTER_LINKS,
                ...GAME_ROUTE_LINKS,
                { href: '#system-offline', label: '相关：离线与更新' },
                { href: '#system-settings', label: '相关：设置' },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'system-settings',
      order: 5,
      title: '设置',
      entries: [
        {
          id: 'system-settings-overview',
          order: 0,
          title: '四项设置与默认值',
          blocks: [
            {
              kind: 'paragraph',
              text: '入口是顶栏「设置」入口或普通链接 #/settings；共享设置契约包含音量（0–100）、动画（「跟随系统」/「始终减弱」）、音效开关与正文大小（标准 / 大 / 特大）四项，设置页为音量、动画、音效与正文大小四项都提供控件，其中正文大小以标准 / 大 / 特大三档选项切换。',
            },
            {
              kind: 'paragraph',
              text: '默认值：音量 100（playground:v1:settings.volume）、动画跟随系统 system（playground:v1:settings.motion）、音效开 on（playground:v1:settings.sound）、正文大小标准 normal（playground:v1:settings.textScale，normal / large / xlarge 三档分别对应根字号 16 / 20 / 24 px）；四项分别存在本机 playground:v1: 命名空间的这四个键中，缺失或非法值回退默认且不写回脏值。',
            },
            {
              kind: 'paragraph',
              text: '改动即时生效并在刷新后保持：音量下一次发声按比例生效，动画立即刷新根元素 data-motion，在设置页选择正文大小的标准 / 大 / 特大即时写入 playground:v1:settings.textScale、更新 html[data-text-scale] 与 16 / 20 / 24 px 根字号，音效开关与顶栏喇叭按钮双向同步；存档导入后四项设置同样立即生效。',
            },
            {
              kind: 'note',
              text: '边界：主题 / 键位自定义仍不做；正文大小控件已提供，但页面与六款游戏的大字号排版适配尚未完成，由后续单（#2398 / #2399 方向）负责。',
            },
            {
              kind: 'links',
              items: [
                { href: '#/settings', label: '设置页面（#/settings）' },
                { href: '#system-save', label: '相关：存档' },
                { href: '#system-offline', label: '相关：离线与更新' },
                ...GAME_CHAPTER_LINKS,
              ],
            },
          ],
        },
        {
          id: 'system-settings-clear',
          order: 1,
          title: '清空本机数据',
          blocks: [
            {
              kind: 'paragraph',
              text: '「本机数据」卡的「清空本机数据」需二次确认：首次点击只展开确认区，确认前不删除任何键；取消或按 Esc 只收起确认区并把焦点归还入口。',
            },
            {
              kind: 'paragraph',
              text: '确认后只删 playground:v1: 前缀的 localStorage 键（最高分、战绩册、每日打卡、成就、幽灵、未完成续玩与设置），不删其它命名空间；不清 Service Worker / Cache Storage，也不刷新页面、不导航、不发起网络请求。',
            },
            {
              kind: 'paragraph',
              text: '清空成功后立即恢复默认值（音量 100 / 动画跟随系统 / 音效开 / 正文大小标准）并同步外壳，不新增存储键；清空不提供撤销。',
            },
            {
              kind: 'note',
              text: '边界：设置与清空只作用于当前浏览器本机；清空本机数据只删 playground:v1:，其它应用数据原样保留。',
            },
            {
              kind: 'links',
              items: [
                { href: '#system-records', label: '相关：战绩册与最高分' },
                { href: '#system-achievements', label: '相关：成就' },
                { href: '#system-ghosts', label: '相关：幽灵' },
                { href: '#system-daily', label: '相关：每日一局' },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'system-offline',
      order: 6,
      title: '离线与更新',
      entries: [
        {
          id: 'system-offline-cache',
          order: 0,
          title: 'PWA 离线预缓存',
          blocks: [
            {
              kind: 'paragraph',
              text: 'PWA 离线预缓存：首次在线访问时由 Service Worker 安装并预缓存六款游戏、每日一局与路由所需资源，断网后可冷启动大厅、每日一局与六款游戏。',
            },
            {
              kind: 'paragraph',
              text: '预缓存不包含 /ws，联机扫雷断网时只降级；首次断网前必须先在线打开一次，缓存才可用于断网冷启动。',
            },
            {
              kind: 'links',
              items: [
                { href: '#/daily', label: '每日一局页面（#/daily）' },
                { href: '#/about', label: '关于页（#/about）' },
                ...GAME_ROUTE_LINKS,
                ...GAME_CHAPTER_LINKS,
              ],
            },
          ],
        },
        {
          id: 'system-offline-update',
          order: 1,
          title: '受控换班更新提示',
          blocks: [
            {
              kind: 'paragraph',
              text: '受控换班更新提示：新版本安装完成并进入等待状态后，页面显示「新版本已就绪」提示，用户点「刷新升级」才向等待中的 worker 发送 PWA_SKIP_WAITING 消息并让它调用 skipWaiting，且只重载当前标签页；「稍后」只在当前页面会话隐藏提示，其他标签页不自动重载。',
            },
            {
              kind: 'paragraph',
              text: '升级只重载当前标签页且不新增存储键或页面请求；等待更新期间不自动换班，刷新升级后六款游戏的续玩快照仍可恢复。',
            },
            {
              kind: 'note',
              text: '边界：离线缓存与 playground:v1: 本机数据彼此独立；清空本机数据只删本机 playground:v1: 前缀，不清 Service Worker / Cache Storage。',
            },
            {
              kind: 'links',
              items: [
                { href: '#system-settings', label: '相关：设置' },
                { href: '#system-save', label: '相关：存档' },
                { href: '#system-daily', label: '相关：每日一局' },
              ],
            },
          ],
        },
      ],
    },
  ],
};
