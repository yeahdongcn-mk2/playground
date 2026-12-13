import {
  blurListenerCount,
  canvasBox,
  expect,
  holdKeyUntilMoved,
  installBlurListenerProbe,
  openBlankGame,
  readPosition,
  test,
  visibilityListenerCount,
} from './fixtures';

test.describe('hub and routing', () => {
  test('renders the arcade lobby landing page with a working game card', async ({ page }) => {
    await page.goto('/');

    await expect(page).toHaveTitle(/Playground Arcade/);
    expect(await page.title()).not.toContain('框架');
    await expect(page.getByRole('heading', { name: /街机厅开场/ })).toBeVisible();
    await expect(page.getByTestId('game-card-blank')).toBeVisible();
    await expect(page.getByTestId('enter-blank')).toBeVisible();
    await expect(page.getByTestId('enter-daily')).toBeVisible();
    // The lobby links to the about page instead of carrying the framework
    // explanation itself.
    const aboutEntry = page.getByTestId('enter-about');
    await expect(aboutEntry).toBeVisible();
    await expect(aboutEntry).toHaveAttribute('href', '#/about');
    await expect(page.getByRole('heading', { name: '共享框架做了什么' })).toHaveCount(0);
    await expect(page.locator('main')).toHaveCount(1);

    // The opening screen sells the six games and today's round, not the stack
    // behind them.
    const heroText = await page.locator('.hero').innerText();
    for (const retired of [
      'Vite',
      'TypeScript',
      'Phaser',
      'Three.js',
      '共享游戏底座',
      '框架能力',
      '框架',
    ]) {
      expect(heroText, `hero copy should not mention ${retired}`).not.toContain(retired);
    }
    expect(heroText).toContain('六款游戏');

    // The hero promotes zhen-sha as its only primary call to action.
    const heroCta = page.locator('.hero [data-testid="enter-zhen-sha"]');
    await expect(heroCta).toBeVisible();
    await expect(heroCta).toHaveAttribute('href', '#/games/zhen-sha');
    const heroPrimary = page.locator('.hero .button--primary');
    await expect(heroPrimary).toHaveCount(1);
    await expect(heroPrimary).toHaveAttribute('data-testid', 'enter-zhen-sha');

    const viewport = page.viewportSize();
    expect(viewport, 'the chromium project should set a viewport').not.toBeNull();
    const ctaBox = await heroCta.boundingBox();
    expect(ctaBox, 'the hero CTA should render a box').not.toBeNull();
    expect(ctaBox!.height).toBeGreaterThanOrEqual(44);
    expect(ctaBox!.y).toBeGreaterThanOrEqual(0);
    expect(ctaBox!.y + ctaBox!.height).toBeLessThanOrEqual(viewport!.height);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
      'the 1440x1000 lobby must not scroll horizontally',
    ).toBe(true);

    // The featured card replaces the zhen-sha grid card and must sit fully
    // inside the desktop project's first screen (1440x1000) exactly once.
    const featureCard = page.getByTestId('game-card-zhen-sha');
    await expect(featureCard).toHaveCount(1);
    await expect(featureCard).toBeVisible();
    await expect(featureCard).toHaveClass(/game-card--feature/);
    await expect(page.locator('.hero [data-testid="game-card-zhen-sha"]')).toHaveCount(1);
    const featureBox = await featureCard.boundingBox();
    expect(featureBox, 'the featured zhen-sha card should render a box').not.toBeNull();
    expect(featureBox!.x).toBeGreaterThanOrEqual(0);
    expect(featureBox!.y).toBeGreaterThanOrEqual(0);
    expect(featureBox!.x + featureBox!.width).toBeLessThanOrEqual(viewport!.width);
    expect(featureBox!.y + featureBox!.height).toBeLessThanOrEqual(viewport!.height);

    // Every other game keeps exactly one lobby-grid entry with a working link.
    for (const id of ['snake', 'tetris', '2048', 'breakout', 'minesweeper', 'blank']) {
      const gridCard = page.locator(`.game-grid [data-testid="game-card-${id}"]`);
      await expect(gridCard).toHaveCount(1);
      await expect(gridCard).toHaveAttribute('href', `#/games/${id}`);
    }

    await page.getByTestId('enter-blank').click();
    await expect(page).toHaveURL(/#\/games\/blank$/);
    await expect(page.getByTestId('blank-game')).toBeVisible();
    await expect(page.getByTestId('blank-stage')).toHaveAttribute('data-state', 'ready', {
      timeout: 20_000,
    });
  });

  test('moves the framework explanation out of the lobby and into #/about', async ({
    page,
  }) => {
    await page.goto('/');
    // The arcade opening no longer promotes the framework as a hero action;
    // the retired jump button and its handler hook are gone.
    await expect(page.getByRole('button', { name: '看看框架能力' })).toHaveCount(0);
    await expect(page.locator('.hero [data-action="scroll-features"]')).toHaveCount(0);

    // The lobby no longer owns the framework / quick-start blocks, the
    // placeholder card or their anchors; its only framework entry opens the
    // about page.
    await expect(page.getByRole('heading', { name: '共享框架做了什么' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '三步跑起来' })).toHaveCount(0);
    await expect(page.locator('#features, #start, .game-card--placeholder')).toHaveCount(0);
    await expect(page).not.toHaveURL(/#features/);
    await expect(page.locator('main')).toHaveCount(1);

    const aboutEntry = page.getByTestId('enter-about');
    await expect(aboutEntry).toHaveCount(1);
    await expect(aboutEntry).toBeVisible();
    await expect(aboutEntry).toHaveAttribute('href', '#/about');
    await expect(aboutEntry).toContainText('这个街机厅是怎么造的');

    // The one-row entry keeps a real touch target at both supported widths,
    // and the narrower lobby must not gain a horizontal scrollbar.
    await aboutEntry.scrollIntoViewIfNeeded();
    const desktopBox = await aboutEntry.boundingBox();
    expect(desktopBox, 'the about entry should render a box').not.toBeNull();
    expect(desktopBox!.height).toBeGreaterThanOrEqual(44);

    await page.setViewportSize({ width: 320, height: 640 });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(320);
    await aboutEntry.scrollIntoViewIfNeeded();
    const mobileBox = await aboutEntry.boundingBox();
    expect(mobileBox, 'the about entry should render a box at 320x640').not.toBeNull();
    expect(mobileBox!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
      'the 320x640 lobby must not scroll horizontally',
    ).toBe(true);

    // The entry reaches the about page, where the framework explanation now
    // lives, and the return link comes back to the same lobby.
    await aboutEntry.click();
    await expect(page).toHaveURL(/#\/about$/);
    await expect(page.getByTestId('about-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: '共享框架做了什么' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '三步跑起来' })).toBeVisible();

    await page.getByTestId('about-home').click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.getByTestId('game-card-blank')).toBeVisible();
  });

  test('can go back to the hub and re-enter the game', async ({ page }) => {
    await openBlankGame(page);
    await page.getByRole('link', { name: /返回大厅/ }).first().click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(page.getByTestId('game-card-blank')).toBeVisible();

    await page.getByTestId('game-card-blank').click();
    await expect(page.getByTestId('blank-stage')).toHaveAttribute('data-state', 'ready', {
      timeout: 20_000,
    });
    await expect(page.locator('canvas[data-testid="game-canvas"]')).toHaveCount(1);
  });

  test('shows the last-played time after returning to the hub and keeps it across reloads', async ({
    page,
  }) => {
    // Freeze the clock so the relative label cannot drift out of its
    // one-minute window even when the suite is slow.
    const now = new Date('2026-01-01T12:00:00Z');
    await page.clock.setFixedTime(now);

    await page.goto('/');
    const blankLastPlayed = page.getByTestId('game-card-last-played-blank');
    const snakeLastPlayed = page.getByTestId('game-card-last-played-snake');
    await expect(blankLastPlayed).toContainText('还没玩过');
    await expect(snakeLastPlayed).toContainText('还没玩过');

    // Open blank from its hub card; mounting it must record the visit in the
    // shared storage before the hub can show a relative time.
    await page.getByTestId('game-card-blank').click();
    await expect(page).toHaveURL(/#\/games\/blank$/);
    await expect(page.getByTestId('blank-stage')).toHaveAttribute('data-state', 'ready', {
      timeout: 20_000,
    });

    await page.getByRole('link', { name: /返回大厅/ }).first().click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(blankLastPlayed).toContainText('刚刚');
    await expect(snakeLastPlayed).toContainText('还没玩过');

    // The timestamp lives in localStorage, so a full reload keeps showing it.
    expect(
      await page.evaluate(() => localStorage.getItem('playground:v1:blank.lastPlayed')),
    ).toBe(String(now.getTime()));
    await page.reload();
    await expect(page.getByTestId('game-card-last-played-blank')).toContainText('刚刚');
    await expect(page.getByTestId('game-card-last-played-snake')).toContainText('还没玩过');
  });

  test('shows a recoverable error for an unknown game', async ({ page }) => {
    await page.goto('/#/games/does-not-exist');

    await expect(page.getByRole('heading', { name: '没有找到这个游戏' })).toBeVisible();
    await expect(page.getByRole('link', { name: '返回大厅' })).toBeVisible();
    await expect(page.getByRole('link', { name: '#/games/blank' })).toBeVisible();

    await page.getByRole('link', { name: '返回大厅' }).click();
    await expect(page.getByTestId('game-card-blank')).toBeVisible();
  });

  test('shows a recoverable error for an unknown path', async ({ page }) => {
    await page.goto('/#/nope');

    await expect(page.getByRole('heading', { name: '没有找到这个页面' })).toBeVisible();
    await page.getByRole('link', { name: '返回大厅' }).click();
    await expect(page.getByTestId('game-card-blank')).toBeVisible();
  });

  test('persists the sound preference across reloads', async ({ page }) => {
    await page.goto('/');
    const toggle = page.getByTestId('sound-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveAttribute('aria-label', '开启音效');

    await page.reload();
    await expect(page.getByTestId('sound-toggle')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('sound-toggle').click();
    await expect(page.getByTestId('sound-toggle')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('blank canvas game', () => {
  test('moves with arrow keys and WASD', async ({ page }) => {
    await openBlankGame(page);
    const start = await readPosition(page);

    // Hold each key until the readout proves the move instead of releasing it
    // after a fixed window: under parallel load a single frame clamped to
    // MAX_DELTA covers only 36 CSS px, below these thresholds. The helper
    // keyups in `finally`, so a timeout cannot leave the key stuck down.
    // The timeout is only a failure budget: a heavily loaded host can stall
    // the render loop for seconds, and the still-held key keeps moving the
    // cursor once frames resume. The displacement thresholds are unchanged.
    await holdKeyUntilMoved(page, 'ArrowRight', (position) => position.x > start.x + 60, {
      timeout: 10_000,
      description: 'ArrowRight movement',
    });
    await expect(page.getByTestId('input-mode')).toHaveText('键盘');

    const afterRight = await readPosition(page);
    await holdKeyUntilMoved(page, 'KeyS', (position) => position.y > afterRight.y + 40, {
      timeout: 10_000,
      description: 'KeyS movement',
    });
  });

  test('ignores modifier-key shortcuts', async ({ page }) => {
    await openBlankGame(page);
    const before = await readPosition(page);

    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.waitForTimeout(200);

    expect(await readPosition(page)).toEqual(before);
    await expect(page.getByTestId('input-mode')).toHaveText('待机');
  });

  test('moves toward a pointer click', async ({ page }) => {
    await openBlankGame(page);
    const box = await canvasBox(page);
    const targetX = box.x + box.width * 0.3;
    const targetY = box.y + box.height * 0.72;

    await page.mouse.click(targetX, targetY);

    await expect
      .poll(
        async () => {
          const position = await readPosition(page);
          return (
            Math.abs(position.x - (targetX - box.x)) <= 6 &&
            Math.abs(position.y - (targetY - box.y)) <= 6
          );
        },
        { timeout: 3_000 },
      )
      .toBe(true);
    await expect(page.getByTestId('input-mode')).toHaveText('指针 / 触屏');
  });

  test('follows a mouse drag', async ({ page }) => {
    await openBlankGame(page);
    const box = await canvasBox(page);
    const targetX = box.x + box.width * 0.7;
    const targetY = box.y + box.height * 0.7;

    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(targetX, targetY, { steps: 12 });
    await page.mouse.up();

    await expect
      .poll(
        async () => {
          const position = await readPosition(page);
          return (
            Math.abs(position.x - (targetX - box.x)) <= 6 &&
            Math.abs(position.y - (targetY - box.y)) <= 6
          );
        },
        { timeout: 3_000 },
      )
      .toBe(true);
    await expect(page.getByTestId('input-mode')).toHaveText('指针 / 触屏');
  });

  test('reset centres the cursor and keyboard keeps working afterwards', async ({ page }) => {
    await openBlankGame(page);
    const box = await canvasBox(page);

    await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.2);
    await expect
      .poll(async () => (await readPosition(page)).x, { timeout: 3_000 })
      .toBeGreaterThan(box.width * 0.7);

    const reset = page.getByTestId('reset');
    await reset.click();
    await expect(page.getByTestId('game-status')).toHaveText('位置已重置');
    await expect
      .poll(async () => {
        const position = await readPosition(page);
        return (
          Math.abs(position.x - box.width / 2) <= 2 &&
          Math.abs(position.y - box.height / 2) <= 2
        );
      })
      .toBe(true);

    // The reset button keeps focus; arrow keys must still reach the canvas.
    // Hold the key until the game state proves the cursor moved instead of
    // sleeping for a fixed wall-clock window: under parallel load a 300ms hold
    // may only cover one frame clamped to MAX_DELTA (36 CSS px, below the 40 px
    // threshold), which made the old assertion flaky. The shared helper keeps
    // the key down for the whole poll (slower frames simply keep moving the
    // cursor) and releases it in `finally`, with the last readout in failures.
    const centred = await readPosition(page);
    await holdKeyUntilMoved(page, 'ArrowLeft', (position) => position.x < centred.x - 40, {
      timeout: 2_000,
      description: `ArrowLeft reset movement at least 40px left of centred x=${centred.x}`,
    });
    await expect(page.getByTestId('input-mode')).toHaveText('键盘');
  });

  test('resizes the engine when only its container changes', async ({ page }) => {
    await openBlankGame(page);
    await page.getByTestId('blank-stage').evaluate((element) => {
      element.style.width = '520px';
      element.style.justifySelf = 'start';
    });

    await expect
      .poll(
        async () => page.evaluate(() => (document.querySelector('canvas') as HTMLCanvasElement).width),
        { timeout: 3_000 },
      )
      .toBeLessThanOrEqual(520);
    await expect
      .poll(
        async () => page.evaluate(() => (document.querySelector('canvas') as HTMLCanvasElement).width),
        { timeout: 3_000 },
      )
      .toBeGreaterThan(480);

    const info = await page.evaluate(() => {
      const canvas = document.querySelector('canvas') as HTMLCanvasElement;
      return { width: canvas.width, height: canvas.height };
    });
    expect(info.width).toBeGreaterThan(480);
    expect(info.width).toBeLessThanOrEqual(520);
    expect(info.height).toBeGreaterThan(500);
    await expect
      .poll(() => page.getByTestId('viewport').textContent())
      .toBe(`${info.width} × ${info.height}`);
  });

  test('cleans up window listeners after leaving the game', async ({ page }) => {
    await installBlurListenerProbe(page);
    await page.goto('/');
    const baselineBlur = await blurListenerCount(page);
    const baselineVisibility = await visibilityListenerCount(page);

    await openBlankGame(page);
    expect(await blurListenerCount(page)).toBe(baselineBlur + 1);
    expect(await visibilityListenerCount(page)).toBeGreaterThan(baselineVisibility);
    await page.getByRole('link', { name: /返回大厅/ }).first().click();
    await expect(page.getByTestId('game-card-blank')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect.poll(() => blurListenerCount(page)).toBe(baselineBlur);
    await expect.poll(() => visibilityListenerCount(page)).toBe(baselineVisibility);

    await openBlankGame(page);
    await page.getByRole('link', { name: /返回大厅/ }).first().click();
    await expect(page.getByTestId('game-card-blank')).toBeVisible();
    await expect.poll(() => blurListenerCount(page)).toBe(baselineBlur);
    await expect.poll(() => visibilityListenerCount(page)).toBe(baselineVisibility);
  });

  test('tears down the game when leaving while the page is hidden', async ({ page }) => {
    await installBlurListenerProbe(page);
    await page.goto('/');
    const baselineBlur = await blurListenerCount(page);
    const baselineVisibility = await visibilityListenerCount(page);

    await openBlankGame(page);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(page.getByTestId('game-status')).toHaveText('已暂停 · 页面不可见');

    await page.getByRole('link', { name: /返回大厅/ }).first().click();
    await expect(page.getByTestId('game-card-blank')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect.poll(() => blurListenerCount(page)).toBe(baselineBlur);
    await expect.poll(() => visibilityListenerCount(page)).toBe(baselineVisibility);
  });

  test('aborts a late mount when the route changes during loading', async ({ page }) => {
    await page.route('**/assets/view-*.js', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.continue();
    });
    const viewRequest = page.waitForRequest('**/assets/view-*.js');

    await page.goto('/#/games/blank');
    await viewRequest;
    await page.evaluate(() => {
      location.hash = '#/';
    });

    await expect(page.getByTestId('game-card-blank')).toBeVisible();
    await page.waitForTimeout(1_500);
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(page.getByTestId('blank-game')).toHaveCount(0);
  });

  test('adapts the canvas to its container and stays inside the viewport', async ({ page }) => {
    await openBlankGame(page);
    await page.setViewportSize({ width: 800, height: 900 });
    await expect
      .poll(async () => (await canvasBox(page)).width, { timeout: 3_000 })
      .toBeGreaterThan(700);

    const box = await canvasBox(page);
    const stage = await page.getByTestId('blank-stage').boundingBox();
    if (!stage) {
      throw new Error('Stage has no bounding box');
    }
    expect(Math.abs(box.width - (stage.width - 2))).toBeLessThanOrEqual(2);
    expect(Math.abs(box.height - (stage.height - 2))).toBeLessThanOrEqual(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
      true,
    );

    const position = await readPosition(page);
    expect(position.x).toBeGreaterThanOrEqual(0);
    expect(position.x).toBeLessThanOrEqual(Math.round(box.width));
    expect(position.y).toBeGreaterThanOrEqual(0);
    expect(position.y).toBeLessThanOrEqual(Math.round(box.height));
  });
});
