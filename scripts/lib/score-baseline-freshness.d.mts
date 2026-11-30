import type { BudgetReport } from './budget.mjs';

export const BASELINE_RELATIVE_PATH: string;
export const BYTE_FIELDS: readonly ('entryGzipBytes' | 'totalJsGzipBytes')[];

export type ByteField = 'entryGzipBytes' | 'totalJsGzipBytes';

export interface ByteCounts {
  entryGzipBytes: number;
  totalJsGzipBytes: number;
}

export interface ByteComparison {
  field: ByteField;
  measured: number;
  baseline: number;
  delta: number;
  fresh: boolean;
}

export interface BaselineFreshnessComparison {
  fresh: boolean;
  comparisons: ByteComparison[];
  mismatches: ByteComparison[];
}

export class ScoreBaselineFreshnessError extends Error {
  constructor(message: string);
}

export function bytesFromBudgetReport(report: BudgetReport): ByteCounts;
export function compareBaselineBytes(
  measured: Partial<Record<ByteField, unknown>>,
  baseline: Partial<Record<ByteField, unknown>>,
): BaselineFreshnessComparison;
export function formatBaselineFreshness(comparison: BaselineFreshnessComparison): string;
