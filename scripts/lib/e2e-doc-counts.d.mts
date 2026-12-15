export interface DocumentedE2eCount {
  line: number;
  total: number;
  chromium: number;
  mobile: number;
  mobileWebkit: number;
}

export interface PlaywrightListCounts {
  total: number;
  byProject: Record<string, number>;
}

export interface E2eCounts {
  total: number;
  chromium: number;
  mobile: number;
  mobileWebkit: number;
}

export interface E2eDocument {
  path: string;
  text: string;
}

export type E2eField = 'total' | 'chromium' | 'mobile' | 'mobile-webkit';

export interface E2eProblem {
  kind: 'measured-mismatch' | 'documented-mismatch' | 'missing-count';
  file: string;
  line: number | null;
  field: E2eField | null;
  documented: number | null;
  measured: number | null;
  reason: string;
}

export interface E2eVerification {
  measured: PlaywrightListCounts;
  documented: Array<DocumentedE2eCount & { file: string }>;
  problems: E2eProblem[];
}

export interface VerifyE2eDocCountsOptions {
  documents: E2eDocument[];
  reportText: string;
  reportPath?: string;
  expected: E2eCounts;
}

export interface PlaywrightListSpawnOptions {
  cwd: string;
  encoding: 'utf8';
  timeout: number;
  maxBuffer: number;
}

export interface PlaywrightListSpawnResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export type PlaywrightListSpawnSync = (
  command: string,
  args: readonly string[],
  options: PlaywrightListSpawnOptions,
) => PlaywrightListSpawnResult;

export interface CollectPlaywrightListOptions {
  root?: string;
  playwrightBin?: string;
  timeoutMs?: number;
  maxBuffer?: number;
  env?: Record<string, string | undefined>;
  cacheFile?: string | null;
  useGlobalCache?: boolean;
  spawnSync?: PlaywrightListSpawnSync;
}

export interface PlaywrightListCollection {
  reportText: string;
  reportPath: string;
  fromCache: boolean;
}

export const PLAYWRIGHT_LIST_ARGS: readonly string[];
export const PLAYWRIGHT_LIST_REPORT_PATH: string;
export const PLAYWRIGHT_LIST_CACHE_ENV: string;

export class E2eDocCountsError extends Error {}

export function parseDocumentedE2eCount(
  text: string,
  file?: string,
): DocumentedE2eCount;
export function parsePlaywrightList(
  text: string,
  source?: string,
): PlaywrightListCounts;
export function verifyE2eDocCounts(
  options: VerifyE2eDocCountsOptions,
): E2eVerification;
export function collectPlaywrightListSync(
  options?: CollectPlaywrightListOptions,
): PlaywrightListCollection;
export function collectPlaywrightList(
  options?: CollectPlaywrightListOptions,
): Promise<PlaywrightListCollection>;
export function resetPlaywrightListCache(): void;
export function setup(): () => void;
