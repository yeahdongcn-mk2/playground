export interface BudgetMetrics {
  entryGzipBytes: number;
  totalJsGzipBytes: number;
}

export const BUDGET_METRICS_PREFIX: string;

export function formatBudgetMetricsLine(metrics: BudgetMetrics): string;
export function parseBudgetMetrics(output: string): BudgetMetrics | null;
