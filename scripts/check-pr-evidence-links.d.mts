export interface ParsedPrEvidenceArgs {
  readonly help: boolean;
  readonly bodyFile: string | null;
  readonly changedFiles: string | null;
  readonly checkUrls: boolean;
  readonly timeoutMs: number;
}

export interface PrEvidenceCliDependencies {
  readonly env?: NodeJS.ProcessEnv;
  readonly fetchImpl?: typeof fetch;
  readonly log?: (...args: unknown[]) => void;
  readonly error?: (...args: unknown[]) => void;
}

export const USAGE: string;

export class PrEvidenceCliError extends Error {}
export class PrEvidenceUsageError extends PrEvidenceCliError {}
export class PrEvidenceInputError extends PrEvidenceCliError {}

export function parseArgs(
  argv: readonly string[],
): ParsedPrEvidenceArgs;
export function parseChangedFilesText(text: string): string[];
export function main(
  argv?: readonly string[],
  dependencies?: PrEvidenceCliDependencies,
): Promise<number>;
