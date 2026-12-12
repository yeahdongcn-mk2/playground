import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PAGES_SITE_URL,
  PagesDeployError,
  SOCIAL_PREVIEW_IMAGE_PATH,
  SOCIAL_PREVIEW_URL_PLACEHOLDER,
  SITE_URL_PLACEHOLDER,
  checkSocialPreviewDist,
  checkSocialPreviewHtml,
  readPngDimensions,
  resolveSocialPreviewUrl,
} from '../../scripts/lib/pages-deploy.mjs';

/**
 * Contract tests for the absolute social preview URL (Issue #1060, work0-t1).
 *
 * Open Graph and Twitter Card crawlers do not resolve relative image URLs, so
 * the deployment contract requires one absolute `<site>/social-preview.png`
 * URL plus an `og:url` pointing at the normalized site root. The tests pin the
 * pure resolvers and checkers and never touch the real `dist/`: the dist
 * fixtures live in `os.tmpdir()`.
 */

const SITE = PAGES_SITE_URL;
const IMAGE = `${SITE}social-preview.png`;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** One document that satisfies every tag requirement. */
const DEFAULT_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta property="og:title" content="Playground Arcade" />
    <meta property="og:image" content="${IMAGE}" />
    <meta property="og:url" content="${SITE}" />
    <meta name="twitter:image" content="${IMAGE}" />
    <meta name="twitter:card" content="summary_large_image" />
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>
`;

interface HtmlOverrides {
  /** `undefined` keeps the valid default; `null` omits the tag. */
  ogImage?: string | null;
  twitterImage?: string | null;
  ogUrl?: string | null;
  twitterCard?: string | null;
  body?: string;
}

/** Build a document with the valid tags, replacing or omitting some of them. */
function htmlWith(overrides: HtmlOverrides = {}): string {
  const tags = [
    '<meta charset="UTF-8" />',
    '<meta property="og:title" content="Playground Arcade" />',
  ];
  const addMeta = (
    attribute: 'property' | 'name',
    key: string,
    value: string | null | undefined,
    fallback: string,
  ): void => {
    const content = value === undefined ? fallback : value;
    if (content !== null) {
      tags.push(`<meta ${attribute}="${key}" content="${content}" />`);
    }
  };
  addMeta('property', 'og:image', overrides.ogImage, IMAGE);
  addMeta('property', 'og:url', overrides.ogUrl, SITE);
  addMeta('name', 'twitter:image', overrides.twitterImage, IMAGE);
  addMeta('name', 'twitter:card', overrides.twitterCard, 'summary_large_image');
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    ${tags.join('\n    ')}
  </head>
  <body>${overrides.body ?? '<div id="app"></div>'}</body>
</html>
`;
}

/**
 * A minimal PNG: signature, a 13-byte IHDR chunk header with the given size
 * and the five IHDR tail bytes. The CRC is left zero because the contract
 * reader never validates it.
 */
function pngBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(8 + 8 + 13 + 4);
  Buffer.from(PNG_SIGNATURE).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[24] = 8; // bit depth
  bytes[25] = 6; // RGBA color type
  bytes[26] = 0; // compression
  bytes[27] = 0; // filter
  bytes[28] = 0; // interlace
  return bytes;
}

const tempDirs: string[] = [];

function makeDist(files: { html?: string | null; image?: Buffer | null } = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'social-preview-'));
  tempDirs.push(root);
  const dist = join(root, 'dist');
  mkdirSync(dist, { recursive: true });
  if (files.html !== null) {
    writeFileSync(join(dist, 'index.html'), files.html ?? DEFAULT_HTML);
  }
  if (files.image !== null) {
    writeFileSync(join(dist, SOCIAL_PREVIEW_IMAGE_PATH), files.image ?? pngBytes(1200, 630));
  }
  return dist;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('social preview placeholders', () => {
  it('exports the placeholders and image path the build contract consumes', () => {
    expect(SITE_URL_PLACEHOLDER).toBe('%SITE_URL%');
    expect(SOCIAL_PREVIEW_URL_PLACEHOLDER).toBe('%SOCIAL_PREVIEW_URL%');
    expect(SOCIAL_PREVIEW_IMAGE_PATH).toBe('social-preview.png');
  });
});

describe('resolveSocialPreviewUrl', () => {
  it('resolves the absolute image URL for the default site', () => {
    expect(resolveSocialPreviewUrl()).toBe(IMAGE);
    expect(resolveSocialPreviewUrl(SITE)).toBe(IMAGE);
  });

  it('adds a missing trailing slash without changing the site path', () => {
    expect(resolveSocialPreviewUrl('https://yeahdongcn-mk2.github.io/playground')).toBe(
      IMAGE,
    );
    expect(resolveSocialPreviewUrl('https://yeahdongcn-mk2.github.io/playground//')).toBe(
      IMAGE,
    );
  });

  it('accepts surrounding whitespace around the site URL', () => {
    // Leading and trailing whitespace is trimmed; interior whitespace is
    // rejected by the whitespace guard.
    expect(resolveSocialPreviewUrl(`  ${SITE}  `)).toBe(IMAGE);
  });

  it('keeps a custom origin and sub-path', () => {
    expect(resolveSocialPreviewUrl('https://example.com')).toBe(
      'https://example.com/social-preview.png',
    );
    expect(resolveSocialPreviewUrl('https://example.com/games')).toBe(
      'https://example.com/games/social-preview.png',
    );
    expect(resolveSocialPreviewUrl('https://example.com/games/')).toBe(
      'https://example.com/games/social-preview.png',
    );
  });

  it('accepts an http site URL', () => {
    expect(resolveSocialPreviewUrl('http://127.0.0.1:4173/')).toBe(
      'http://127.0.0.1:4173/social-preview.png',
    );
  });

  it.each([
    ['a relative path', 'playground/'],
    ['a root-relative path', '/playground/'],
    ['a protocol-relative URL', '//example.com/playground/'],
    ['a non-http scheme', 'ftp://example.com/playground/'],
    ['a mailto URL', 'mailto:dev@example.com'],
    ['a query string', 'https://example.com/playground?card=1'],
    ['a fragment', 'https://example.com/playground#card'],
    ['a bare query delimiter', 'https://example.com/playground?'],
    ['a bare fragment delimiter', 'https://example.com/playground#'],
    ['empty query and fragment delimiters', 'https://example.com/playground?#'],
    ['credentials', 'https://user:secret@example.com/playground/'],
    ['a scheme without authority slashes', 'https:example.com/playground/'],
    ['an embedded newline', 'https://example.com/play\nground/'],
    ['a backslash', 'https://example.com\\playground\\'],
    ['a leading NUL', '\u0000https://example.com/playground/'],
    ['a blank value', '   '],
  ])('rejects %s', (label, siteUrl) => {
    expect(() => resolveSocialPreviewUrl(siteUrl), label).toThrow(PagesDeployError);
  });

  it('rejects a control character embedded in the URL', () => {
    // A leading NUL is already rejected by the absolute-URL prefix check, so
    // the control-character guard is only exercised by a character inside the
    // value: WHATWG parsing would otherwise percent-encode it silently.
    expect(() => resolveSocialPreviewUrl('https://example.com/play\u0001ground/')).toThrow(
      /control characters/,
    );
  });

  it('rejects an http(s) URL that WHATWG parsing cannot resolve', () => {
    // `https://` passes the prefix and character checks but has no host, so
    // only the `new URL` guard turns the parser TypeError into a
    // PagesDeployError.
    expect(() => resolveSocialPreviewUrl('https://')).toThrow(PagesDeployError);
  });

  it('rejects a non-string site URL', () => {
    expect(() => resolveSocialPreviewUrl(null as unknown as string)).toThrow(
      PagesDeployError,
    );
  });
});

describe('checkSocialPreviewHtml', () => {
  it('accepts a document that satisfies every requirement', () => {
    expect(checkSocialPreviewHtml(DEFAULT_HTML)).toEqual([]);
  });

  it('accepts a custom site URL and an og:url without the trailing slash', () => {
    const site = 'https://example.com/playground';
    const image = 'https://example.com/playground/social-preview.png';
    const html = htmlWith({ ogImage: image, twitterImage: image, ogUrl: site });
    expect(checkSocialPreviewHtml(html, site)).toEqual([]);
  });

  it('is independent of tag case, attribute order and quote style', () => {
    const html = `<!doctype html>
<html>
  <head>
    <META content='${IMAGE}' property='og:image'>
    <meta content='${SITE}' property='og:url'>
    <meta name='twitter:image' content='${IMAGE}'>
    <meta name='twitter:card' content='summary_large_image'>
  </head>
</html>
`;
    expect(checkSocialPreviewHtml(html)).toEqual([]);
  });

  it('reads unquoted attribute values', () => {
    const html = `<!doctype html>
<html>
  <head>
    <meta property=og:image content=${IMAGE}>
    <meta property=og:url content=${SITE}>
    <meta name=twitter:image content=${IMAGE}>
    <meta name=twitter:card content=summary_large_image>
  </head>
</html>
`;
    expect(checkSocialPreviewHtml(html)).toEqual([]);
  });

  it('keeps a quoted ">" inside a meta content value', () => {
    // Truncating the tag pattern at the first `>` would drop the `content`
    // attribute and report an empty value instead of `A > B`.
    const failures = checkSocialPreviewHtml(htmlWith({ ogImage: 'A > B' }));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('got "A > B"');
  });

  it('reads the first of two duplicate attributes like an HTML parser', () => {
    const html = htmlWith().replace(
      `<meta property="og:image" content="${IMAGE}" />`,
      `<meta property="og:image" content="https://evil.example/social-preview.png" content="${IMAGE}" />`,
    );
    const failures = checkSocialPreviewHtml(html);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('og:image');
    expect(failures[0]).toContain('evil.example');
  });

  it('accepts an omitted or spaced head end tag', () => {
    const omitted = `<!doctype html>
<html>
  <head>
    <meta property="og:image" content="${IMAGE}">
    <meta property="og:url" content="${SITE}">
    <meta name="twitter:image" content="${IMAGE}">
    <meta name="twitter:card" content="summary_large_image">
  <body><div id="app"></div></body>
</html>
`;
    expect(checkSocialPreviewHtml(omitted)).toEqual([]);
    expect(checkSocialPreviewHtml(omitted.replace('<body>', '</head ><body>'))).toEqual(
      [],
    );
  });

  it('accepts a head-only document with no closing head or body', () => {
    // Both `</head>` and `<body>` may be omitted, in which case the head
    // fragment runs to the end of the document. Without HEAD_PATTERN's `$`
    // branch this document reports `missing <head> element`.
    const html = `<!doctype html>
<html>
  <head>
    <meta property="og:image" content="${IMAGE}">
    <meta property="og:url" content="${SITE}">
    <meta name="twitter:image" content="${IMAGE}">
    <meta name="twitter:card" content="summary_large_image">
`;
    expect(checkSocialPreviewHtml(html)).toEqual([]);
  });

  it('does not count body-level meta tags when </head> is omitted', () => {
    const html = `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8">
  <body>
    <meta property="og:image" content="${IMAGE}">
    <meta property="og:url" content="${SITE}">
    <meta name="twitter:image" content="${IMAGE}">
    <meta name="twitter:card" content="summary_large_image">
  </body>
</html>
`;
    const failures = checkSocialPreviewHtml(html);
    expect(failures).toHaveLength(4);
    const message = failures.join('\n');
    for (const tag of [
      '<meta property="og:image">',
      '<meta name="twitter:image">',
      '<meta property="og:url">',
      '<meta name="twitter:card">',
    ]) {
      expect(message).toContain(`missing ${tag}`);
    }
  });

  it('reports every missing required tag', () => {
    const failures = checkSocialPreviewHtml(
      htmlWith({
        ogImage: null,
        twitterImage: null,
        ogUrl: null,
        twitterCard: null,
      }),
    );
    const message = failures.join('\n');
    expect(failures).toHaveLength(4);
    for (const tag of [
      '<meta property="og:image">',
      '<meta name="twitter:image">',
      '<meta property="og:url">',
      '<meta name="twitter:card">',
    ]) {
      expect(message).toContain(`missing ${tag}`);
    }
  });

  it('reports a meta tag without a content attribute instead of throwing', () => {
    const html = htmlWith().replace(
      `<meta property="og:image" content="${IMAGE}" />`,
      '<meta property="og:image" />',
    );
    // Guard the fixture: if htmlWith ever changes its tag serialization the
    // replacement stops matching, and this must fail here rather than as a
    // confusing "expected 1 failure, got 0".
    expect(html).toContain('<meta property="og:image" />');
    const failures = checkSocialPreviewHtml(html);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('og:image');
    expect(failures[0]).toContain('got ""');
  });

  it('reads og:* only from property and twitter:* only from name', () => {
    const html = `<!doctype html>
<html>
  <head>
    <meta name="og:image" content="${IMAGE}" />
    <meta property="twitter:image" content="${IMAGE}" />
    <meta name="og:url" content="${SITE}" />
    <meta property="twitter:card" content="summary_large_image" />
  </head>
</html>
`;
    const failures = checkSocialPreviewHtml(html);
    const message = failures.join('\n');
    expect(failures).toHaveLength(4);
    for (const tag of [
      '<meta property="og:image">',
      '<meta name="twitter:image">',
      '<meta property="og:url">',
      '<meta name="twitter:card">',
    ]) {
      expect(message).toContain(`missing ${tag}`);
    }
  });

  it('reports duplicate required tags instead of picking one', () => {
    const html = htmlWith().replace(
      '</head>',
      `<meta property="og:image" content="${IMAGE}" /></head>`,
    );
    const failures = checkSocialPreviewHtml(html);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('duplicate <meta property="og:image">');
    expect(failures[0]).toContain('2 occurrences');
  });

  it.each([
    ['a relative image', '/playground/social-preview.png'],
    ['a protocol-relative image', '//yeahdongcn-mk2.github.io/playground/social-preview.png'],
    ['an http image', 'http://yeahdongcn-mk2.github.io/playground/social-preview.png'],
    ['an image on another origin', 'https://evil.example/playground/social-preview.png'],
    ['an image with a query string', `${IMAGE}?v=1`],
    ['an empty image', ''],
  ])('rejects %s', (label, image) => {
    const failures = checkSocialPreviewHtml(htmlWith({ ogImage: image }));
    expect(failures, label).toHaveLength(1);
    const message = failures.join('\n');
    expect(message, label).toContain('og:image');
    expect(message, label).toContain(IMAGE);
    if (image === '') {
      expect(message, label).toContain('got ""');
    } else {
      expect(message, label).toContain(image);
    }
  });

  it('trims leading and trailing whitespace in meta content values', () => {
    expect(checkSocialPreviewHtml(htmlWith({ ogImage: ` ${IMAGE} ` }))).toEqual([]);
  });

  it('rejects a twitter:image that disagrees with og:image', () => {
    const failures = checkSocialPreviewHtml(
      htmlWith({ twitterImage: 'https://evil.example/social-preview.png' }),
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('twitter:image');
    expect(failures[0]).toContain(IMAGE);
  });

  it.each([
    ['another origin', 'https://evil.example/playground/'],
    ['a relative path', '/playground/'],
    ['a deeper sub-path', 'https://yeahdongcn-mk2.github.io/playground/games/'],
    ['a query string', `${SITE}?card=1`],
    ['a fragment', `${SITE}#card`],
  ])('rejects an og:url on %s', (label, ogUrl) => {
    const failures = checkSocialPreviewHtml(htmlWith({ ogUrl }));
    expect(failures, label).toHaveLength(1);
    expect(failures[0], label).toContain('og:url');
    expect(failures[0], label).toContain(SITE);
  });

  it('rejects the wrong twitter card type', () => {
    const failures = checkSocialPreviewHtml(htmlWith({ twitterCard: 'summary' }));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('twitter:card');
    expect(failures[0]).toContain('summary_large_image');
  });

  it.each([
    SITE_URL_PLACEHOLDER,
    SOCIAL_PREVIEW_URL_PLACEHOLDER,
    '%BASE_URL%',
  ])('rejects the leftover %s placeholder', (placeholder) => {
    const failures = checkSocialPreviewHtml(
      htmlWith({ body: `<p>${placeholder}</p>` }),
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain(placeholder);
  });

  it('reports a placeholder left inside a meta content', () => {
    const failures = checkSocialPreviewHtml(
      htmlWith({ ogImage: SOCIAL_PREVIEW_URL_PLACEHOLDER }),
    );
    const message = failures.join('\n');
    expect(failures).toHaveLength(2);
    expect(message).toContain(
      `unreplaced placeholder ${SOCIAL_PREVIEW_URL_PLACEHOLDER}`,
    );
    expect(message).toContain('og:image');
  });

  it('ignores commented-out and body-level meta tags', () => {
    const html = `<!doctype html>
<html>
  <head>
    <!-- <meta property="og:image" content="${IMAGE}" /> -->
    <!-- <meta name="twitter:image" content="${IMAGE}" /> -->
    <!-- <meta property="og:url" content="${SITE}" /> -->
    <!-- <meta name="twitter:card" content="summary_large_image" /> -->
  </head>
  <body>
    <meta property="og:image" content="${IMAGE}" />
    <meta name="twitter:image" content="${IMAGE}" />
    <meta property="og:url" content="${SITE}" />
    <meta name="twitter:card" content="summary_large_image" />
  </body>
</html>
`;
    const failures = checkSocialPreviewHtml(html);
    expect(failures).toHaveLength(4);
    for (const failure of failures) {
      expect(failure).toContain('missing');
    }
  });

  it('reports a document without a head', () => {
    expect(checkSocialPreviewHtml('<html><body></body></html>')).toEqual([
      'missing <head> element',
    ]);
  });

  it('rejects a non-string document or an invalid site URL', () => {
    expect(() => checkSocialPreviewHtml(null as unknown as string)).toThrow(
      PagesDeployError,
    );
    expect(() => checkSocialPreviewHtml(DEFAULT_HTML, 'not-a-url')).toThrow(
      PagesDeployError,
    );
    expect(() => checkSocialPreviewHtml(DEFAULT_HTML, `${SITE}#`)).toThrow(
      PagesDeployError,
    );
  });
});

describe('readPngDimensions', () => {
  it('reads the IHDR size of a 1200x630 preview image', () => {
    expect(readPngDimensions(pngBytes(1200, 630))).toEqual({
      width: 1200,
      height: 630,
    });
  });

  it('accepts a plain Uint8Array view', () => {
    const bytes = pngBytes(1200, 630);
    const view = new Uint8Array(bytes.byteLength);
    view.set(bytes);
    expect(readPngDimensions(view)).toEqual({ width: 1200, height: 630 });
  });

  it('accepts an ArrayBuffer', () => {
    const bytes = pngBytes(1200, 630);
    const arrayBuffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(arrayBuffer).set(bytes);
    expect(readPngDimensions(arrayBuffer)).toEqual({ width: 1200, height: 630 });
  });

  it('rejects bytes that are not a PNG', () => {
    expect(() => readPngDimensions(Buffer.from('not a png at all'))).toThrow(
      /PNG signature/,
    );
  });

  it('rejects a file truncated before the IHDR size', () => {
    const truncated = pngBytes(1200, 630).subarray(0, 16);
    expect(() => readPngDimensions(truncated)).toThrow(/truncated PNG/);
  });

  it('rejects a first chunk that is not IHDR', () => {
    const bytes = pngBytes(1200, 630);
    bytes.write('IDAT', 12, 'ascii');
    expect(() => readPngDimensions(bytes)).toThrow(/IHDR/);
  });

  it.each([0, 12, 14, 999])(
    'rejects an IHDR chunk that declares a %i-byte length',
    (chunkLength) => {
      const bytes = pngBytes(1200, 630);
      bytes.writeUInt32BE(chunkLength, 8);
      expect(() => readPngDimensions(bytes)).toThrow(PagesDeployError);
      expect(() => readPngDimensions(bytes)).toThrow(/13-byte IHDR/);
    },
  );

  it('rejects a non-byte value', () => {
    expect(() => readPngDimensions(null as unknown as Uint8Array)).toThrow(
      PagesDeployError,
    );
  });
});

describe('checkSocialPreviewDist', () => {
  it('accepts a dist with the contract tags and a 1200x630 PNG', () => {
    const dist = makeDist();
    expect(checkSocialPreviewDist(dist)).toEqual({
      ok: true,
      distPath: dist,
      failures: [],
    });
  });

  it('checks a custom site URL', () => {
    const site = 'https://example.com/playground';
    const image = 'https://example.com/playground/social-preview.png';
    const dist = makeDist({
      html: htmlWith({ ogImage: image, twitterImage: image, ogUrl: site }),
    });
    expect(checkSocialPreviewDist(dist, site)).toEqual({
      ok: true,
      distPath: dist,
      failures: [],
    });
  });

  it('reports a missing index.html', () => {
    const failures = checkSocialPreviewDist(makeDist({ html: null })).failures;
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('index.html: missing or unreadable');
  });

  it('reports a missing preview image', () => {
    const failures = checkSocialPreviewDist(makeDist({ image: null })).failures;
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('social-preview.png: missing or unreadable');
  });

  it('reports a preview image with the wrong size', () => {
    const failures = checkSocialPreviewDist(
      makeDist({ image: pngBytes(1200, 600) }),
    ).failures;
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('social-preview.png');
    expect(failures[0]).toContain('1200x630');
    expect(failures[0]).toContain('1200x600');
  });

  it('reports a preview image that is not a PNG', () => {
    const failures = checkSocialPreviewDist(
      makeDist({ image: Buffer.from('not a png') }),
    ).failures;
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('social-preview.png');
    expect(failures[0]).toContain('not a PNG');
  });

  it('reports a missing or non-directory distDir as one failure', () => {
    const root = mkdtempSync(join(tmpdir(), 'social-preview-'));
    tempDirs.push(root);
    const missing = checkSocialPreviewDist(join(root, 'missing'));
    expect(missing.ok).toBe(false);
    expect(missing.failures).toHaveLength(1);
    expect(missing.failures[0]).toContain('dist directory is missing or unreadable');

    const filePath = join(root, 'dist.txt');
    writeFileSync(filePath, 'not a directory');
    const notADirectory = checkSocialPreviewDist(filePath);
    expect(notADirectory.ok).toBe(false);
    expect(notADirectory.failures).toHaveLength(1);
    expect(notADirectory.failures[0]).toContain('dist path is not a directory');
  });

  it('propagates the HTML contract failures', () => {
    const dist = makeDist({
      html: htmlWith({ ogImage: '/playground/social-preview.png' }),
    });
    const result = checkSocialPreviewDist(dist);
    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('og:image');
  });

  it('rejects an empty distDir or an invalid site URL', () => {
    expect(() => checkSocialPreviewDist('  ')).toThrow(PagesDeployError);
    expect(() => checkSocialPreviewDist(makeDist(), 'not-a-url')).toThrow(
      PagesDeployError,
    );
  });
});
