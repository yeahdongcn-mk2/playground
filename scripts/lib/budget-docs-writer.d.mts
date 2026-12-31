import type { BudgetReport } from './budget.mjs';

/** One generated budget document planned for writing. */
export interface BudgetDocsWrite {
  /** Repository-relative document path. */
  path: 'README.md' | 'docs/framework.md' | 'docs/score-baseline.json';
  /** The document text after applying the measured report. */
  after: string;
  /** Whether `after` differs from the input document text. */
  changed: boolean;
}

/** Every planned write plus the paths whose bytes actually change. */
export interface BudgetDocsWritePlan {
  /** The README.md write. */
  readme: BudgetDocsWrite;
  /** The docs/framework.md write. */
  framework: BudgetDocsWrite;
  /** The docs/score-baseline.json write. */
  baseline: BudgetDocsWrite;
  /** README.md, docs/framework.md and docs/score-baseline.json in that order. */
  files: BudgetDocsWrite[];
  /** Changing paths in the same order as `files`. */
  changedPaths: string[];
}

/** Inputs for `planBudgetDocsWrites()`. */
export interface BudgetDocsWriteInput {
  readme: string;
  framework: string;
  baselineText: string;
  report: BudgetReport;
}

/** Raised when an input cannot be written back without guessing. */
export class BudgetDocsWriterError extends Error {
  constructor(message: string, path?: string);
  /** Document the error belongs to. */
  readonly path?: string;
}

/**
 * Plan the README.md, docs/framework.md and docs/score-baseline.json writes for
 * one `measureBudget()` report without touching the file system.
 *
 * Only the budget numbers and the current zhen-sha chunk name change; every
 * other byte (baseline fields, JSON formatting, line endings) is kept
 * verbatim. Planning the same report again is a no-op (`changedPaths` empty).
 *
 * Missing, duplicated or unparseable budget lines, a malformed baseline, or a
 * report without exactly one zhen-sha view chunk throw `BudgetDocsWriterError`
 * with `.path` naming the affected document.
 *
 * `input` is optional only so a missing call argument raises a path-named
 * `BudgetDocsWriterError` instead of a `TypeError`; all four fields are still
 * required for a usable plan.
 */
export function planBudgetDocsWrites(): never;
export function planBudgetDocsWrites(input: BudgetDocsWriteInput): BudgetDocsWritePlan;
