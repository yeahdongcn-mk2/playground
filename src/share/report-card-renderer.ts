/**
 * Shared 1080 x 1440 Canvas 2D renderer and PNG export for the report card.
 *
 * This module consumes the read-only contract in `report-card.ts`: it owns the
 * visual design, the on-screen scaling and the PNG encoding, while the contract
 * owns the data shape, fallback rules and file-name rule. Every game that hands
 * a {@link ReportCard} to this renderer therefore gets the same card, and the
 * in-game preview and the exported bitmap share one drawing implementation.
 *
 * The design is authored at {@link REPORT_CARD_WIDTH} x
 * {@link REPORT_CARD_HEIGHT} and scaled to the incoming canvas, so a preview
 * canvas and the offscreen export canvas execute the same primitive calls. The
 * module uses only Canvas 2D primitives and a system-font stack: it loads no
 * image, font file or URL, and it never reads browser globals, storage or the
 * network. The default offscreen-canvas factory is the only platform access,
 * and callers may replace it with {@link ReportCardCanvasFactory} for tests.
 */

import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_WIDTH,
  normalizeReportCard,
  type ReportCard,
  type ReportCardCanvasFactory,
  type ReportCardExportOptions,
  type ReportCardRenderOptions,
  type ReportCardResult,
} from './report-card';

/** MIME type of every exported report card. */
export const REPORT_CARD_PNG_MIME = 'image/png';

/** Design background, shared by preview and export. */
const BACKGROUND = '#131117';
/** Primary text colour. */
const INK = '#f6f1e8';
/** Secondary text colour. */
const MUTED = '#a79fae';
/** Hairline colour for separators. */
const FAINT = 'rgba(246, 241, 232, 0.14)';
/** System-font stack: no font file is loaded and no URL is requested. */
const FONT_STACK =
  "'Noto Sans CJK SC', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif";

/** Full turn in radians, used for the deterministic accent ring. */
const TAU = Math.PI * 2;

/** Design-space layout constants, in the fixed 1080 x 1440 coordinate space. */
const MARGIN = 88;
const TITLE_Y = 226;
const BADGE_Y = 168;
const BADGE_WIDTH = 176;
const BADGE_HEIGHT = 88;
const RING_Y = 640;
const RING_RADIUS = 286;
const SECONDARY_Y = 1080;
const TIME_Y = 1302;

/** Human-readable badge label for each contract result. */
const RESULT_LABEL: Readonly<Record<ReportCardResult, string>> = Object.freeze({
  won: '胜',
  lost: '负',
  ended: '结束',
});

/** Build a Canvas font string from a pixel size and weight. */
function font(size: number, weight: number): string {
  return `${weight} ${size}px ${FONT_STACK}`;
}

/**
 * Format one contract number without locale or clock input.
 *
 * Integers print verbatim and fractions keep at most three decimals, so the
 * same card always paints the same string on every machine. Exported so the
 * report page's text alternative can reuse the exact painted format.
 */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  if (Number.isInteger(value)) {
    return `${value}`;
  }
  return `${Math.round(value * 1000) / 1000}`;
}

/** Shrink the headline font as the formatted number gets longer. */
function primaryFontSize(text: string): number {
  if (text.length <= 3) {
    return 220;
  }
  if (text.length <= 5) {
    return 168;
  }
  if (text.length <= 8) {
    return 120;
  }
  return 88;
}

/** A usable positive canvas dimension, or `undefined` for a missing one. */
function positiveDimension(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

/**
 * Paint the complete card in design space. Exported only through
 * {@link drawReportCard}, which owns clearing and scaling.
 */
function paintReportCard(
  context: CanvasRenderingContext2D,
  card: ReportCard,
): void {
  context.fillStyle = BACKGROUND;
  context.fillRect(0, 0, REPORT_CARD_WIDTH, REPORT_CARD_HEIGHT);

  // Accent rules frame the card without any image or gradient asset.
  context.fillStyle = card.accent;
  context.fillRect(MARGIN, MARGIN, REPORT_CARD_WIDTH - MARGIN * 2, 14);
  context.fillRect(
    MARGIN,
    REPORT_CARD_HEIGHT - MARGIN - 14,
    REPORT_CARD_WIDTH - MARGIN * 2,
    14,
  );

  // Game id sits above the title as a small, stable identifier.
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.fillStyle = MUTED;
  context.font = font(30, 500);
  context.fillText(card.gameId, MARGIN, 150);

  // Game title.
  context.fillStyle = INK;
  context.font = font(72, 700);
  context.fillText(card.gameTitle, MARGIN, TITLE_Y);

  // Result badge in the top-right corner.
  const badgeX = REPORT_CARD_WIDTH - MARGIN - BADGE_WIDTH;
  context.fillStyle = card.accent;
  context.fillRect(badgeX, BADGE_Y, BADGE_WIDTH, BADGE_HEIGHT);
  context.fillStyle = BACKGROUND;
  context.textAlign = 'center';
  context.font = font(44, 700);
  context.fillText(
    RESULT_LABEL[card.result],
    badgeX + BADGE_WIDTH / 2,
    BADGE_Y + BADGE_HEIGHT / 2,
  );

  // Accent ring around the headline number.
  context.strokeStyle = card.accent;
  context.globalAlpha = 0.65;
  context.lineWidth = 18;
  context.beginPath();
  context.arc(
    REPORT_CARD_WIDTH / 2,
    RING_Y,
    RING_RADIUS,
    0,
    TAU,
  );
  context.stroke();
  context.globalAlpha = 1;

  context.strokeStyle = FAINT;
  context.lineWidth = 3;
  context.beginPath();
  context.arc(
    REPORT_CARD_WIDTH / 2,
    RING_Y,
    RING_RADIUS - 42,
    0,
    TAU,
  );
  context.stroke();

  const primary = formatNumber(card.primaryNumber);
  context.fillStyle = INK;
  context.textAlign = 'center';
  context.font = font(primaryFontSize(primary), 700);
  context.fillText(primary, REPORT_CARD_WIDTH / 2, RING_Y);

  // Supporting numbers, one column each, capped by the contract at three.
  const secondary = card.secondaryNumbers.slice(0, 3);
  const columnWidth = (REPORT_CARD_WIDTH - MARGIN * 2) / 3;
  for (let index = 0; index < secondary.length; index += 1) {
    const center = MARGIN + columnWidth * (index + 0.5);
    const value = secondary[index] ?? 0;

    context.fillStyle = card.accent;
    context.fillRect(center - 30, SECONDARY_Y, 60, 8);

    context.fillStyle = INK;
    context.textAlign = 'center';
    context.font = font(64, 700);
    context.fillText(formatNumber(value), center, SECONDARY_Y + 92);

    context.fillStyle = MUTED;
    context.font = font(28, 500);
    context.fillText(`NO.${index + 1}`, center, SECONDARY_Y + 152);
  }

  // Separator and footer time label.
  context.strokeStyle = FAINT;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(MARGIN, 1206);
  context.lineTo(REPORT_CARD_WIDTH - MARGIN, 1206);
  context.stroke();

  context.fillStyle = MUTED;
  context.textAlign = 'center';
  context.font = font(36, 500);
  context.fillText(card.timeLabel, REPORT_CARD_WIDTH / 2, TIME_Y);
}

/** Resolve the destination size, preferring explicit options over the canvas. */
function resolveSize(
  canvas: HTMLCanvasElement,
  options: ReportCardRenderOptions,
): { readonly width: number; readonly height: number } {
  return {
    width:
      positiveDimension(options.width) ??
      positiveDimension(canvas.width) ??
      REPORT_CARD_WIDTH,
    height:
      positiveDimension(options.height) ??
      positiveDimension(canvas.height) ??
      REPORT_CARD_HEIGHT,
  };
}

/**
 * Draw one report card on an existing canvas.
 *
 * The canvas keeps its backing size; the fixed 1080 x 1440 design is scaled to
 * `canvas.width` x `canvas.height` (or to the explicit `options` dimensions
 * when supplied). The card is normalised first, so an unknown game id or a
 * malformed field falls back through the shared contract instead of throwing.
 */
export function drawReportCard(
  canvas: HTMLCanvasElement,
  card: ReportCard,
  options: ReportCardRenderOptions = {},
): void {
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('无法为战报卡创建 2D canvas 上下文');
  }

  const { width, height } = resolveSize(canvas, options);
  const normalized = normalizeReportCard(card);

  context.save();
  context.clearRect(0, 0, width, height);
  context.scale(width / REPORT_CARD_WIDTH, height / REPORT_CARD_HEIGHT);
  paintReportCard(context, normalized);
  context.restore();
}

/** Default offscreen-canvas factory; the module's only platform access. */
function defaultCreateCanvas(
  width: number,
  height: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Decode the base64 payload of a `toDataURL` PNG into a typed blob. */
function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const header = comma < 0 ? dataUrl : dataUrl.slice(0, comma);
  if (comma < 0 || !header.includes(';base64')) {
    throw new Error('canvas.toDataURL 未返回 base64 编码的 PNG data URL');
  }

  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: REPORT_CARD_PNG_MIME });
}

/** Encode the drawn canvas: `toBlob` first, `toDataURL` as the fallback. */
async function encodePng(canvas: HTMLCanvasElement): Promise<Blob> {
  if (typeof canvas.toBlob === 'function') {
    try {
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, REPORT_CARD_PNG_MIME);
      });
      if (blob !== null) {
        return blob;
      }
    } catch {
      // Fall through to the data-URL path; a broken toBlob must not fail the
      // export when the canvas can still encode a PNG.
    }
  }
  return dataUrlToBlob(canvas.toDataURL(REPORT_CARD_PNG_MIME));
}

/**
 * Draw one report card on a fresh 1080 x 1440 offscreen canvas and encode it as
 * PNG bytes.
 *
 * `createCanvas` is injectable so unit tests can supply a fake canvas and
 * assert that the same input produces byte-identical output twice. The default
 * factory is the only platform access in this module.
 */
export async function exportReportCardPng(
  card: ReportCard,
  options: ReportCardExportOptions = {},
): Promise<Blob> {
  const createCanvas: ReportCardCanvasFactory =
    options.createCanvas ?? defaultCreateCanvas;
  const canvas = createCanvas(REPORT_CARD_WIDTH, REPORT_CARD_HEIGHT);
  canvas.width = REPORT_CARD_WIDTH;
  canvas.height = REPORT_CARD_HEIGHT;
  drawReportCard(canvas, card);
  return encodePng(canvas);
}
