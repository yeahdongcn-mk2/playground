export interface BudgetMetrics {
  entryGzipBytes: number;
  totalJsGzipBytes: number;
  eagerGzipBytes: number;
}

/** Parsed contract fields; legacy two-field lines omit `eagerGzipBytes`. */
export interface ParsedBudgetMetrics {
  entryGzipBytes: number;
  totalJsGzipBytes: number;
  eagerGzipBytes?: number;
}

export const BUDGET_METRICS_PREFIX: string;

export function formatBudgetMetricsLine(metrics: BudgetMetrics): string;
export function parseBudgetMetrics(output: string): ParsedBudgetMetrics | null;
