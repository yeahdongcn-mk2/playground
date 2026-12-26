import { describe, expect, it } from 'vitest';
import {
  ONLINE_MINESWEEPER_HREF,
  onlineRoomHref as clientOnlineRoomHref,
  parseOnlineRoomHref,
} from '../games/minesweeper/online/client/contracts';
import { encodeReportLink } from '../share/report-link';
import {
  aboutHref,
  achievementsHref,
  dailyHref,
  gameHref,
  ghostsHref,
  onlineRoomHref,
  parseReportRoute,
  parseRoute,
  recordsHref,
  reportHref,
  settingsHref,
} from './router';

describe('parseRoute', () => {
  it('treats empty hashes as the hub', () => {
    expect(parseRoute('')).toEqual({ kind: 'home' });
    expect(parseRoute('#')).toEqual({ kind: 'home' });
    expect(parseRoute('#/')).toEqual({ kind: 'home' });
    expect(parseRoute('#/home')).toEqual({ kind: 'home' });
  });

  it('parses game routes', () => {
    expect(parseRoute('#/games/blank')).toEqual({ kind: 'game', id: 'blank' });
    expect(parseRoute('#games/blank')).toEqual({ kind: 'game', id: 'blank' });
    expect(parseRoute('#/games/blank?debug=1')).toEqual({ kind: 'game', id: 'blank' });
    expect(parseRoute('#/games/my-game-2/')).toEqual({ kind: 'game', id: 'my-game-2' });
  });

  it('parses the records page entry', () => {
    for (const hash of [
      '#/records',
      '#records',
      '#/records/',
      '#records/',
      '#//records',
      '#/records//',
      '#/records?from=hub',
      '#/records/?from=hub',
      '#records?from=hub',
      '#/records?from=hub&utm=share',
    ]) {
      expect(parseRoute(hash)).toEqual({ kind: 'records' });
    }
  });

  it('keeps records lookalikes and other casing unknown', () => {
    const lookalikes: ReadonlyArray<readonly [hash: string, path: string]> = [
      ['#/Records', 'Records'],
      ['#/RECORDS', 'RECORDS'],
      ['#/record', 'record'],
      ['#/recordsx', 'recordsx'],
      ['#/recordss', 'recordss'],
      ['#/xrecords', 'xrecords'],
      ['#/records/extra', 'records/extra'],
      ['#/records/extra/', 'records/extra'],
      ['#/records//extra', 'records//extra'],
    ];
    for (const [hash, path] of lookalikes) {
      expect(parseRoute(hash)).toEqual({ kind: 'unknown', path });
    }
  });

  it('exposes one canonical records href', () => {
    expect(recordsHref()).toBe('#/records');
    expect(parseRoute(recordsHref())).toEqual({ kind: 'records' });
  });

  it('parses the ghosts page entry', () => {
    for (const hash of [
      '#/ghosts',
      '#ghosts',
      '#/ghosts/',
      '#ghosts/',
      '#//ghosts',
      '#/ghosts//',
      '#/ghosts?from=hub',
      '#/ghosts/?from=hub',
      '#ghosts?from=hub',
      '#/ghosts?from=hub&utm=share',
    ]) {
      expect(parseRoute(hash)).toEqual({ kind: 'ghosts' });
    }
  });

  it('keeps ghosts lookalikes and other casing unknown', () => {
    const lookalikes: ReadonlyArray<readonly [hash: string, path: string]> = [
      ['#/Ghosts', 'Ghosts'],
      ['#/GHOSTS', 'GHOSTS'],
      ['#/ghost', 'ghost'],
      ['#/ghost/', 'ghost'],
      ['#/ghostx', 'ghostx'],
      ['#/ghostsx', 'ghostsx'],
      ['#/xghosts', 'xghosts'],
      ['#/ghosts/extra', 'ghosts/extra'],
      ['#/ghosts/extra/', 'ghosts/extra'],
      ['#/ghosts//extra', 'ghosts//extra'],
    ];
    for (const [hash, path] of lookalikes) {
      expect(parseRoute(hash)).toEqual({ kind: 'unknown', path });
    }
  });

  it('exposes one canonical ghosts href', () => {
    expect(ghostsHref()).toBe('#/ghosts');
    expect(parseRoute(ghostsHref())).toEqual({ kind: 'ghosts' });
  });

  it('parses the daily page entry', () => {
    for (const hash of [
      '#/daily',
      '#daily',
      '#/daily/',
      '#daily/',
      '#/daily?x=1',
      '#/daily/?x=1',
      '#daily?x=1',
    ]) {
      expect(parseRoute(hash)).toEqual({ kind: 'daily' });
    }
  });

  it('keeps daily lookalikes and other casing unknown', () => {
    const lookalikes: ReadonlyArray<readonly [hash: string, path: string]> = [
      ['#/Daily', 'Daily'],
      ['#/DAILY', 'DAILY'],
      ['#/dailies', 'dailies'],
      ['#/dailyx', 'dailyx'],
      ['#/xdaily', 'xdaily'],
      ['#/daily/extra', 'daily/extra'],
      ['#/daily/extra/', 'daily/extra'],
      ['#/daily//extra', 'daily//extra'],
    ];
    for (const [hash, path] of lookalikes) {
      expect(parseRoute(hash)).toEqual({ kind: 'unknown', path });
    }
  });

  it('exposes one canonical daily href', () => {
    expect(dailyHref()).toBe('#/daily');
    expect(parseRoute(dailyHref())).toEqual({ kind: 'daily' });
  });

  it('parses the achievements page entry', () => {
    for (const hash of [
      '#/achievements',
      '#achievements',
      '#/achievements/',
      '#achievements/',
      '#//achievements',
      '#/achievements//',
      '#/achievements?from=hub',
      '#/achievements/?from=hub',
      '#achievements?from=hub',
    ]) {
      expect(parseRoute(hash)).toEqual({ kind: 'achievements' });
    }
  });

  it('keeps achievements lookalikes and other casing unknown', () => {
    const lookalikes: ReadonlyArray<readonly [hash: string, path: string]> = [
      ['#/Achievements', 'Achievements'],
      ['#/ACHIEVEMENTS', 'ACHIEVEMENTS'],
      ['#/achievement', 'achievement'],
      ['#/achievement/', 'achievement'],
      ['#/achievementsx', 'achievementsx'],
      ['#/xachievements', 'xachievements'],
      ['#/achievements/extra', 'achievements/extra'],
      ['#/achievements/extra/', 'achievements/extra'],
      ['#/achievements//extra', 'achievements//extra'],
    ];
    for (const [hash, path] of lookalikes) {
      expect(parseRoute(hash)).toEqual({ kind: 'unknown', path });
    }
  });

  it('exposes one canonical achievements href', () => {
    expect(achievementsHref()).toBe('#/achievements');
    expect(parseRoute(achievementsHref())).toEqual({ kind: 'achievements' });
  });

  it('parses the about page entry', () => {
    for (const hash of [
      '#/about',
      '#about',
      '#/about/',
      '#about/',
      '#//about',
      '#/about//',
      '#/about?from=hub',
      '#/about/?from=hub',
      '#about?from=hub',
      '#/about?from=hub&utm=share',
    ]) {
      expect(parseRoute(hash)).toEqual({ kind: 'about' });
    }
  });

  it('keeps about lookalikes and other casing unknown', () => {
    const lookalikes: ReadonlyArray<readonly [hash: string, path: string]> = [
      ['#/About', 'About'],
      ['#/ABOUT', 'ABOUT'],
      ['#/abouts', 'abouts'],
      ['#/aboutx', 'aboutx'],
      ['#/xabout', 'xabout'],
      ['#/about/extra', 'about/extra'],
      ['#/about/extra/', 'about/extra'],
      ['#/about//extra', 'about//extra'],
    ];
    for (const [hash, path] of lookalikes) {
      expect(parseRoute(hash)).toEqual({ kind: 'unknown', path });
    }
  });

  it('exposes one canonical about href', () => {
    expect(aboutHref()).toBe('#/about');
    expect(parseRoute(aboutHref())).toEqual({ kind: 'about' });
  });

  it('parses the settings page entry', () => {
    for (const hash of [
      '#/settings',
      '#settings',
      '#/settings/',
      '#settings/',
      '#//settings',
      '#/settings//',
      '#/settings?from=hub',
      '#/settings/?from=hub',
      '#settings?from=hub',
      '#/settings?from=hub&utm=share',
    ]) {
      expect(parseRoute(hash)).toEqual({ kind: 'settings' });
    }
  });

  it('keeps settings lookalikes and other casing unknown', () => {
    for (const [hash, path] of [
      ['#/Settings', 'Settings'],
      ['#/SETTINGS', 'SETTINGS'],
      ['#/setting', 'setting'],
      ['#/settingsx', 'settingsx'],
      ['#/settingss', 'settingss'],
      ['#/xsettings', 'xsettings'],
      ['#/settings/extra', 'settings/extra'],
      ['#/settings/extra/', 'settings/extra'],
      ['#/settings//extra', 'settings//extra'],
    ] as const) {
      expect(parseRoute(hash)).toEqual({ kind: 'unknown', path });
    }
  });

  it('exposes one canonical settings href', () => {
    expect(settingsHref()).toBe('#/settings');
    expect(parseRoute(settingsHref())).toEqual({ kind: 'settings' });
  });

  it('rejects malformed and unknown game routes', () => {
    expect(parseRoute('#/games')).toEqual({ kind: 'unknown', path: 'games' });
    expect(parseRoute('#/games/Bad_ID!')).toEqual({ kind: 'unknown', path: 'games/Bad_ID!' });
    expect(parseRoute('#/play/blank')).toEqual({ kind: 'unknown', path: 'play/blank' });
  });

  it('exposes the canonical game href', () => {
    expect(gameHref('blank')).toBe('#/games/blank');
  });

  it('leaves report deep links to parseReportRoute', () => {
    expect(parseRoute('#/report/snake/abc_123')).toEqual({
      kind: 'unknown',
      path: 'report/snake/abc_123',
    });
  });

  it('parses the online room entry without a room', () => {
    expect(parseRoute(ONLINE_MINESWEEPER_HREF)).toEqual({ kind: 'online', roomId: null });
    expect(parseRoute(ONLINE_MINESWEEPER_HREF.slice(1))).toEqual({
      kind: 'online',
      roomId: null,
    });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}/`)).toEqual({ kind: 'online', roomId: null });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?`)).toEqual({ kind: 'online', roomId: null });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?room=`)).toEqual({
      kind: 'online',
      roomId: null,
    });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?room`)).toEqual({ kind: 'online', roomId: null });
  });

  it('decodes the room id from the room query', () => {
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?room=room_1`)).toEqual({
      kind: 'online',
      roomId: 'room_1',
    });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}/?room=room_1`)).toEqual({
      kind: 'online',
      roomId: 'room_1',
    });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?room=first&room=second`)).toEqual({
      kind: 'online',
      roomId: 'first',
    });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?room=%E6%88%BF%E9%97%B4`)).toEqual({
      kind: 'online',
      roomId: '房间',
    });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?room=room%20with%20space`)).toEqual({
      kind: 'online',
      roomId: 'room with space',
    });
    expect(
      parseRoute(`${ONLINE_MINESWEEPER_HREF}?room=room%2Fslash%3Fquestion%26equals%3Done`),
    ).toEqual({ kind: 'online', roomId: 'room/slash?question&equals=one' });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?room=%2B`)).toEqual({
      kind: 'online',
      roomId: '+',
    });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?room=%`)).toEqual({
      kind: 'online',
      roomId: '%',
    });
  });

  it('ignores extra query parameters around the room', () => {
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?room=room_1&from=hub`)).toEqual({
      kind: 'online',
      roomId: 'room_1',
    });
    expect(parseRoute(`${ONLINE_MINESWEEPER_HREF}?from=hub&room=room_1&utm=share`)).toEqual({
      kind: 'online',
      roomId: 'room_1',
    });
  });

  it('keeps every other online route unknown', () => {
    expect(parseRoute('#/online')).toEqual({ kind: 'unknown', path: 'online' });
    expect(parseRoute('#/online/')).toEqual({ kind: 'unknown', path: 'online' });
    expect(parseRoute('#/online/2048?room=room_1')).toEqual({
      kind: 'unknown',
      path: 'online/2048',
    });
    expect(parseRoute('#/online/minesweeper-extra')).toEqual({
      kind: 'unknown',
      path: 'online/minesweeper-extra',
    });
    expect(parseRoute('#/online/minesweeper/extra')).toEqual({
      kind: 'unknown',
      path: 'online/minesweeper/extra',
    });
  });

  it('keeps the room href aligned with the online client contract', () => {
    expect(onlineRoomHref()).toBe(ONLINE_MINESWEEPER_HREF);
    expect(onlineRoomHref(null)).toBe(ONLINE_MINESWEEPER_HREF);
    expect(onlineRoomHref('')).toBe(ONLINE_MINESWEEPER_HREF);

    const roomIds = [
      'room_123',
      'room with space',
      'room/slash?question&equals=one',
      '房间-42',
      'room+plus%percent',
    ];
    for (const roomId of roomIds) {
      const href = onlineRoomHref(roomId);
      expect(href).toBe(clientOnlineRoomHref(roomId));
      expect(parseRoute(href)).toEqual({ kind: 'online', roomId });
      expect(parseOnlineRoomHref(href)).toEqual({ roomId });
    }
  });
});

describe('parseReportRoute', () => {
  it('parses the report deep link and ignores its query', () => {
    expect(parseReportRoute('#/report/snake/abc_123')).toEqual({
      kind: 'report',
      gameId: 'snake',
      code: 'abc_123',
    });
    expect(parseReportRoute('#report/zhen-sha/xyz-9')).toEqual({
      kind: 'report',
      gameId: 'zhen-sha',
      code: 'xyz-9',
    });
    expect(parseReportRoute('#/report/2048/code?from=share&utm=x')).toEqual({
      kind: 'report',
      gameId: '2048',
      code: 'code',
    });
    expect(parseReportRoute('#/report/minesweeper/code/')).toEqual({
      kind: 'report',
      gameId: 'minesweeper',
      code: 'code',
    });
  });

  it('rejects non-report paths and malformed report paths', () => {
    expect(parseReportRoute('')).toBeNull();
    expect(parseReportRoute('#/games/blank')).toBeNull();
    expect(parseReportRoute('#/online/minesweeper')).toBeNull();
    for (const hash of [
      '#/report',
      '#/report/',
      '#/report/snake',
      '#/report/snake/',
      '#/report//code',
      '#/report/snake/code/extra',
      '#/report/Snake/code',
      '#/report/Bad_Game/code',
    ]) {
      expect(parseReportRoute(hash)).toBeNull();
    }
  });

  it('keeps the code segment verbatim', () => {
    expect(parseReportRoute('#/report/snake/abc%2F123')).toEqual({
      kind: 'report',
      gameId: 'snake',
      code: 'abc%2F123',
    });
  });

  it('builds the report href and round-trips an encoded code', () => {
    expect(reportHref('snake', 'abc_123')).toBe('#/report/snake/abc_123');

    const code = encodeReportLink({
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'won',
      primaryNumber: 120,
      secondaryNumbers: [4, 132],
      timeLabel: '2026-12-03 21:25',
      accent: '#a3e635',
    });
    expect(parseReportRoute(reportHref('snake', code))).toEqual({
      kind: 'report',
      gameId: 'snake',
      code,
    });
  });
});
