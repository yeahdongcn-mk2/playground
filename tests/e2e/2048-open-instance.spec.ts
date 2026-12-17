import { expect, test } from './fixtures';
import { MERGE_BOARD, open2048, readState } from './2048-helpers';

const OLD_BOARD = [
  [2, 2, 4, 4],
  [8, 8, 16, 16],
  [null, null, null, null],
  [null, null, null, null],
] as const;

interface ProbeDebugApi {
  gameId: string;
  __open2048OldInstance?: boolean;
}

interface ProbeWindow {
  __open2048OldDocument?: boolean;
  __playground?: ProbeDebugApi;
}

test('open2048 mounts a new instance when the same-route hash changes the board', async ({
  page,
}) => {
  await open2048(page, { board: OLD_BOARD });
  expect((await readState(page)).board).toEqual(
    OLD_BOARD.map((row) => [...row]),
  );

  // Mark both the current document and its mounted API. A same-document hash
  // navigation preserves the document marker, while a fresh document load
  // cannot carry either marker into the new instance.
  await page.evaluate(() => {
    const debug = window as unknown as ProbeWindow;
    debug.__open2048OldDocument = true;
    if (debug.__playground) {
      debug.__playground.__open2048OldInstance = true;
    }
  });

  await open2048(page, { board: MERGE_BOARD });

  const probe = await page.evaluate(() => {
    const debug = window as unknown as ProbeWindow;
    return {
      keptOldDocument: debug.__open2048OldDocument === true,
      keptOldInstance: debug.__playground?.__open2048OldInstance === true,
      gameId: debug.__playground?.gameId ?? null,
    };
  });
  expect(probe).toEqual({
    keptOldDocument: false,
    keptOldInstance: false,
    gameId: '2048',
  });
  expect((await readState(page)).board).toEqual(
    MERGE_BOARD.map((row) => [...row]),
  );

  // The first key press must hit the requested board: a move lost to the old
  // instance or to the hashchange teardown window leaves the score at 0.
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('score')).toHaveText('8');
  expect((await readState(page)).score).toBe(8);
});
