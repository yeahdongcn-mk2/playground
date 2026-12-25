export const DEFAULT_PREVIEW_PORT: number;
export function parsePreviewPort(value?: string, fallback?: number): number;

export interface PreviewPortPair {
  port: number;
  pairedPort: number;
}

export function parsePreviewPortPair(
  value?: string,
  fallback?: number,
): PreviewPortPair;

export interface AssertPortAvailableOptions {
  serverName?: string;
}

export function assertPortAvailable(
  port: number,
  host?: string,
  options?: AssertPortAvailableOptions,
): Promise<void>;
