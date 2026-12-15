/** The five 2D games whose lobby card labels switch to Canvas 2D. */
export const CANVAS2D_GAME_IDS: readonly [
  '2048',
  'blank',
  'breakout',
  'snake',
  'tetris',
];

/** The two DOM games whose lobby card labels stay unchanged. */
export const DOM_GAME_IDS: readonly ['minesweeper', 'zhen-sha'];

export interface CaptureViewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export interface CapturePageState {
  readonly hash: string;
  readonly title: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly header: string;
  readonly footer: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly aboutFeatures: string | null;
  readonly aboutPage: string | null;
}

export interface AssertCaptureStateOptions {
  readonly state: CapturePageState;
  readonly phase: 'before' | 'after';
  readonly routeName: 'hub' | 'about';
  readonly routeHash: string;
  readonly viewport: CaptureViewport;
  readonly errors?: readonly string[];
}

/** Fail closed when a captured page state does not match its pinned phase/copy. */
export function assertCaptureState(options: AssertCaptureStateOptions): void;
