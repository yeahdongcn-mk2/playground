/**
 * Pure fail-closed validators for the #1207 t2 Before/After capture.
 *
 * `capture.mjs` calls these before every screenshot, and the unit guard
 * imports them directly so wrong labels, footer, about copy, header, overflow,
 * viewport, scroll position or page errors are proven to fail without starting
 * a browser or the capture container.
 */

export const CANVAS2D_GAME_IDS = Object.freeze([
  '2048',
  'blank',
  'breakout',
  'snake',
  'tetris',
]);
export const DOM_GAME_IDS = Object.freeze(['minesweeper', 'zhen-sha']);

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

/** Validate one captured page state for its phase, route and viewport. */
export function assertCaptureState({
  state,
  phase,
  routeName,
  routeHash,
  viewport,
  errors = [],
}) {
  const where = `${phase} ${routeName} ${viewport.name}`;
  check(
    phase === 'before' || phase === 'after',
    `${where}: unknown phase ${JSON.stringify(phase)}`,
  );
  check(
    routeName === 'hub' || routeName === 'about',
    `${where}: unknown route ${JSON.stringify(routeName)}`,
  );
  check(errors.length === 0, `${where}: page errors ${errors.join(' | ')}`);
  check(state.hash === routeHash, `${where}: hash is ${JSON.stringify(state.hash)}`);
  check(
    state.title.includes('Playground Arcade'),
    `${where}: document title is ${JSON.stringify(state.title)}`,
  );
  check(
    state.scrollWidth <= state.clientWidth + 1,
    `${where}: horizontal scroll ${state.scrollWidth} > ${state.clientWidth}`,
  );
  check(state.scrollY === 0, `${where}: expected page top, scrollY=${state.scrollY}`);
  check(
    state.viewport.width === viewport.width && state.viewport.height === viewport.height,
    `${where}: viewport is ${state.viewport.width}x${state.viewport.height}`,
  );
  check(!/Phaser/i.test(state.header), `${where}: header still mentions Phaser`);

  if (routeName === 'hub') {
    for (const id of DOM_GAME_IDS) {
      check(
        state.labels[id] === 'DOM / Canvas',
        `${where}: ${id} card label is ${JSON.stringify(state.labels[id])}`,
      );
    }
  }

  if (phase === 'before') {
    if (routeName === 'hub') {
      for (const id of CANVAS2D_GAME_IDS) {
        check(
          state.labels[id] === 'Phaser 4',
          `${where}: ${id} card label is ${JSON.stringify(state.labels[id])}`,
        );
      }
    }
    check(
      state.footer.includes('Phaser 4'),
      `${where}: footer does not carry the Phaser label: ${state.footer}`,
    );
    if (routeName === 'about') {
      const features =
        typeof state.aboutFeatures === 'string' ? state.aboutFeatures : '';
      check(
        features.includes('Phaser 游戏的 update 循环') &&
          features.includes('2D 可用 Phaser'),
        `${where}: about features do not carry the Phaser copy`,
      );
    }
    return;
  }

  if (routeName === 'hub') {
    for (const id of CANVAS2D_GAME_IDS) {
      check(
        state.labels[id] === 'Canvas 2D',
        `${where}: ${id} card label is ${JSON.stringify(state.labels[id])}`,
      );
    }
  }
  check(
    state.footer.includes('Canvas 2D') && !/Phaser/i.test(state.footer),
    `${where}: footer is not the Canvas 2D footer: ${state.footer}`,
  );
  if (routeName === 'about') {
    const aboutPage = typeof state.aboutPage === 'string' ? state.aboutPage : '';
    check(
      aboutPage.includes('自研 Canvas 2D 运行时') && !/Phaser/i.test(aboutPage),
      `${where}: about page is not the Canvas 2D copy`,
    );
  }
}
