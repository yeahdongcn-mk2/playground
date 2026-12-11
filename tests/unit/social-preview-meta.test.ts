import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Social preview contract (Issue #1051): chat clients read the Open Graph and
 * Twitter Card meta tags from the static `index.html` shell, so they are
 * checked straight from the repository instead of a built `dist/`.
 *
 * Vite builds `dist/index.html` from this document and leaves the `<head>` meta
 * tags intact, so pinning the source tags also pins the deployed document. The
 * test parses the tags inside `<head>` rather than matching raw strings so
 * attribute order, quote style and line wrapping in the HTML remain
 * irrelevant. The preview image itself is not asserted here: this contract
 * covers the tag wiring.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const INDEX_PATH = join(ROOT, 'index.html');
const HTML = readFileSync(INDEX_PATH, 'utf8');

const SOCIAL_PREVIEW_IMAGE = '/social-preview.png';

/** The four tags a link preview needs before a chat client shows a card. */
const REQUIRED_TAGS = [
  ['property', 'og:title'],
  ['property', 'og:description'],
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
  it('declares the four required tags with non-empty content', () => {
    for (const [attribute, key] of REQUIRED_TAGS) {
      metaContent(attribute, key);
    }
  });

  it('points og:image at the committed social preview image', () => {
    expect(metaContent('property', 'og:image')).toBe(SOCIAL_PREVIEW_IMAGE);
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

  it('keeps twitter:image on the same preview image', () => {
    expect(metaContent('name', 'twitter:image')).toBe(SOCIAL_PREVIEW_IMAGE);
  });
});
