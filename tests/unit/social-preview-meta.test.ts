import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SOCIAL_PREVIEW_URL_PLACEHOLDER,
  SITE_URL_PLACEHOLDER,
} from '../../scripts/lib/pages-deploy.mjs';

/**
 * Social preview contract (Issue #1051, extended by Issue #1060): chat clients
 * read the Open Graph and Twitter Card meta tags from the static `index.html`
 * shell, so they are checked straight from the repository instead of a built
 * `dist/`.
 *
 * Open Graph and Twitter Card crawlers do not resolve relative image URLs, so
 * the source document keeps `%SITE_URL%` / `%SOCIAL_PREVIEW_URL%` placeholders
 * and Vite's `socialPreviewHtmlPlugin` fills in the absolute deployment URLs in
 * both dev and build. The emitted document is pinned by
 * `tests/unit/pages-deploy-build.test.ts`; this test only checks the source
 * wiring. It parses the tags inside `<head>` rather than matching raw strings
 * so attribute order, quote style and line wrapping remain irrelevant.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const INDEX_PATH = join(ROOT, 'index.html');
const HTML = readFileSync(INDEX_PATH, 'utf8');

/** The five tags a link preview needs before a chat client shows a card. */
const REQUIRED_TAGS = [
  ['property', 'og:title'],
  ['property', 'og:description'],
  ['property', 'og:url'],
  ['property', 'og:image'],
  ['name', 'twitter:card'],
] as const;

interface MetaTag {
  property: string | undefined;
  name: string | undefined;
  content: string | undefined;
}

/**
 * Extract every `<meta>` tag in the given HTML fragment with its attributes.
 *
 * The tag pattern only ends the tag at a `>` outside a quoted attribute value,
 * so copy such as `A > B` stays inside `content` instead of truncating it.
 */
function extractMetaTags(html: string): MetaTag[] {
  const tagPattern = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  const attributePattern = /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  return [...html.matchAll(tagPattern)].map((tag) => {
    const attributes = new Map<string, string>();
    for (const attribute of tag[0].matchAll(attributePattern)) {
      const key = attribute[1]?.toLowerCase();
      const value = attribute[2] ?? attribute[3] ?? '';
      if (key !== undefined) {
        attributes.set(key, value);
      }
    }
    return {
      property: attributes.get('property'),
      name: attributes.get('name'),
      content: attributes.get('content'),
    };
  });
}

// Commented-out tags must not satisfy the contract, so comments are dropped
// before the `<head>` fragment and the tags inside it are read.
const HTML_WITHOUT_COMMENTS = HTML.replace(/<!--[\s\S]*?-->/g, '');
const HEAD = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(HTML_WITHOUT_COMMENTS)?.[1] ?? '';
const metaTags = extractMetaTags(HEAD);

/** The single meta tag addressed by `property` or `name`, when it exists. */
function findMetaTag(attribute: 'property' | 'name', key: string): MetaTag | undefined {
  const matches = metaTags.filter((tag) => tag[attribute] === key);
  expect(matches.length, `expected at most one <meta ${attribute}="${key}">`).toBeLessThanOrEqual(1);
  return matches[0];
}

/** The trimmed content of a meta tag, failing when the tag or content is missing. */
function metaContent(attribute: 'property' | 'name', key: string): string {
  const tag = findMetaTag(attribute, key);
  expect(tag, `missing <meta ${attribute}="${key}">`).toBeDefined();
  const content = tag?.content?.trim() ?? '';
  expect(content, `<meta ${attribute}="${key}"> must have non-empty content`).not.toBe('');
  return content;
}

/** The text of the document's `<title>`, trimmed. */
function documentTitle(html: string): string {
  return /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? '';
}

describe('index.html social preview meta tags', () => {
  it('declares the five required tags with non-empty content', () => {
    for (const [attribute, key] of REQUIRED_TAGS) {
      metaContent(attribute, key);
    }
  });

  it('points og:image at the build-time absolute preview URL placeholder', () => {
    expect(metaContent('property', 'og:image')).toBe(SOCIAL_PREVIEW_URL_PLACEHOLDER);
  });

  it('points og:url at the build-time site URL placeholder', () => {
    expect(metaContent('property', 'og:url')).toBe(SITE_URL_PLACEHOLDER);
  });

  it('no longer relies on the Vite base URL placeholder', () => {
    expect(HTML).not.toContain('%BASE_URL%');
  });

  it('asks Twitter for the large summary card', () => {
    expect(metaContent('name', 'twitter:card')).toBe('summary_large_image');
  });

  it('reuses the existing page title and description copy', () => {
    expect(metaContent('property', 'og:title')).toBe(documentTitle(HTML));
    expect(metaContent('property', 'og:description')).toBe(
      metaContent('name', 'description'),
    );
  });

  it('keeps twitter:image on the same absolute preview URL placeholder', () => {
    expect(metaContent('name', 'twitter:image')).toBe(SOCIAL_PREVIEW_URL_PLACEHOLDER);
  });
});
