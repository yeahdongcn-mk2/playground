import { describe, expect, it } from 'vitest';
import {
  NON_IMMUTABLE_REF_REASON,
  findPrEvidenceLinkIssues,
  isImmutablePrEvidenceRef,
  parsePrEvidenceLinks,
} from '../../scripts/lib/pr-evidence-links.mjs';

const OWNER = 'yeahdongcn-mk2';
const REPO = 'playground';
const COMMIT_40 = '8564ef9c6e722518d00775c288ff0dbbf81f40ea';
const COMMIT_7 = '8564ef9';
const AGENT_REF = 'agent/plan-1480-t0';
const EVIDENCE_PATH = 'evidence/plan-1480/README.md';

function blobUrl(ref: string, path: string): string {
  return `https://github.com/${OWNER}/${REPO}/blob/${ref}/${path}`;
}

function rawUrl(ref: string, path: string): string {
  return `https://github.com/${OWNER}/${REPO}/raw/${ref}/${path}`;
}

function rawContentUrl(ref: string, path: string): string {
  return `https://raw.githubusercontent.com/${OWNER}/${REPO}/${ref}/${path}`;
}

describe('isImmutablePrEvidenceRef', () => {
  it('accepts main and 7–40 character commit SHAs', () => {
    expect(isImmutablePrEvidenceRef('main')).toBe(true);
    expect(isImmutablePrEvidenceRef(COMMIT_7)).toBe(true);
    expect(isImmutablePrEvidenceRef(COMMIT_40)).toBe(true);
    expect(isImmutablePrEvidenceRef('a1b2c3d4e5')).toBe(true);
  });

  it('rejects ticket branches, other refs and malformed SHAs', () => {
    expect(isImmutablePrEvidenceRef(AGENT_REF)).toBe(false);
    expect(isImmutablePrEvidenceRef('feature/evidence')).toBe(false);
    expect(isImmutablePrEvidenceRef('release-1')).toBe(false);
    expect(isImmutablePrEvidenceRef('HEAD')).toBe(false);
    expect(isImmutablePrEvidenceRef('refs/heads/main')).toBe(false);
    expect(isImmutablePrEvidenceRef('8564ef')).toBe(false);
    expect(isImmutablePrEvidenceRef('a'.repeat(41))).toBe(false);
    expect(isImmutablePrEvidenceRef('')).toBe(false);
  });
});

describe('parsePrEvidenceLinks', () => {
  it('parses GitHub blob, GitHub raw and raw.githubusercontent links', () => {
    const body = [
      `See [README](${blobUrl(COMMIT_40, EVIDENCE_PATH)})`,
      `![After](${rawContentUrl(COMMIT_7, 'evidence/plan-1480/after.png')})`,
      `raw: ${rawUrl('main', 'evidence/plan-1480/after.png')}`,
    ].join('\n');

    expect(parsePrEvidenceLinks(body)).toEqual([
      {
        url: blobUrl(COMMIT_40, EVIDENCE_PATH),
        owner: OWNER,
        repo: REPO,
        kind: 'blob',
        ref: COMMIT_40,
        path: EVIDENCE_PATH,
        immutable: true,
      },
      {
        url: rawContentUrl(COMMIT_7, 'evidence/plan-1480/after.png'),
        owner: OWNER,
        repo: REPO,
        kind: 'raw',
        ref: COMMIT_7,
        path: 'evidence/plan-1480/after.png',
        immutable: true,
      },
      {
        url: rawUrl('main', 'evidence/plan-1480/after.png'),
        owner: OWNER,
        repo: REPO,
        kind: 'raw',
        ref: 'main',
        path: 'evidence/plan-1480/after.png',
        immutable: true,
      },
    ]);
  });

  it('keeps the complete agent branch name as the ref', () => {
    const [link] = parsePrEvidenceLinks(
      `[README](${blobUrl(AGENT_REF, EVIDENCE_PATH)})`,
    );

    expect(link).toEqual({
      url: blobUrl(AGENT_REF, EVIDENCE_PATH),
      owner: OWNER,
      repo: REPO,
      kind: 'blob',
      ref: AGENT_REF,
      path: EVIDENCE_PATH,
      immutable: false,
    });
  });

  it('drops Markdown wrappers and trailing punctuation from the URL', () => {
    const url = blobUrl(AGENT_REF, EVIDENCE_PATH);
    const body = `[evidence](${url}).\n另见 \`${url}\`，以及 <${url}>。`;

    expect(parsePrEvidenceLinks(body).map((link) => link.url)).toEqual([
      url,
      url,
      url,
    ]);
  });

  it('keeps query strings and fragments on the URL while parsing ref and path', () => {
    const url = `${blobUrl('main', 'docs/framework.md')}?plain=1#L10`;
    const [link] = parsePrEvidenceLinks(`See ${url}`);

    expect(link).toEqual({
      url,
      owner: OWNER,
      repo: REPO,
      kind: 'blob',
      ref: 'main',
      path: 'docs/framework.md',
      immutable: true,
    });
  });

  it('ignores text without GitHub blob or raw file links', () => {
    const body = [
      'No links here.',
      '',
      `https://github.com/${OWNER}/${REPO}/issues/1527`,
      `https://github.com/${OWNER}/${REPO}/pull/1521`,
      `https://github.com/${OWNER}/${REPO}/commit/${COMMIT_40}`,
      `https://example.com/${OWNER}/${REPO}/blob/main/${EVIDENCE_PATH}`,
      `https://github.com/${OWNER}/${REPO}/blob/main`,
      `https://github.com/${OWNER}/${REPO}/blob/main/`,
    ].join('\n');

    expect(parsePrEvidenceLinks(body)).toEqual([]);
    expect(parsePrEvidenceLinks('')).toEqual([]);
  });
});

describe('findPrEvidenceLinkIssues', () => {
  it('returns no issues for text without links', () => {
    expect(findPrEvidenceLinkIssues('Just prose, no evidence links.')).toEqual(
      [],
    );
  });

  it('accepts main and commit SHA links across blob/raw URL shapes', () => {
    const body = [
      `[README](${blobUrl('main', EVIDENCE_PATH)})`,
      `[short](${blobUrl(COMMIT_7, EVIDENCE_PATH)})`,
      `[full](${blobUrl(COMMIT_40, EVIDENCE_PATH)})`,
      `![after](${rawContentUrl(COMMIT_40, 'evidence/plan-1480/after.png')})`,
      `[raw](${rawUrl(COMMIT_7, EVIDENCE_PATH)})`,
    ].join('\n');

    expect(findPrEvidenceLinkIssues(body)).toEqual([]);
  });

  it('reports a blob link pinned to an agent branch with URL, ref and reason', () => {
    const url = blobUrl(AGENT_REF, EVIDENCE_PATH);
    const issues = findPrEvidenceLinkIssues(`[README](${url})`);

    expect(issues).toEqual([
      { url, ref: AGENT_REF, reason: NON_IMMUTABLE_REF_REASON },
    ]);
    expect(NON_IMMUTABLE_REF_REASON).toContain('branches can be deleted');
    expect(NON_IMMUTABLE_REF_REASON).toContain('main');
    expect(NON_IMMUTABLE_REF_REASON).toContain('commit SHA');
  });

  it('reports agent-branch links on both raw URL shapes', () => {
    const githubRaw = rawUrl(AGENT_REF, 'evidence/plan-1480/after.png');
    const rawContent = rawContentUrl(
      AGENT_REF,
      'evidence/plan-1480/after.png',
    );
    const body = `${githubRaw}\n${rawContent}`;

    expect(findPrEvidenceLinkIssues(body).map(({ url, ref }) => ({ url, ref }))).toEqual([
      { url: githubRaw, ref: AGENT_REF },
      { url: rawContent, ref: AGENT_REF },
    ]);
  });

  it('reports other mutable branches and out-of-range hex refs', () => {
    const shortHex = '8564ef';
    const longHex = 'a'.repeat(41);
    const body = [
      blobUrl('release-1', EVIDENCE_PATH),
      blobUrl(shortHex, EVIDENCE_PATH),
      blobUrl(longHex, EVIDENCE_PATH),
    ].join('\n');

    expect(findPrEvidenceLinkIssues(body).map(({ ref }) => ref)).toEqual([
      'release-1',
      shortHex,
      longHex,
    ]);
  });

  it('reports every invalid link in document order and skips valid links', () => {
    const firstInvalid = blobUrl(AGENT_REF, EVIDENCE_PATH);
    const valid = blobUrl(COMMIT_40, EVIDENCE_PATH);
    const secondInvalid = rawContentUrl(AGENT_REF, 'evidence/plan-1480/after.png');
    const thirdInvalid = blobUrl('release-1', 'docs/framework.md');
    const body = [
      `Before: [README](${firstInvalid}).`,
      `After: [README](${valid})`,
      `Raw: ${secondInvalid}`,
      `Other: ${thirdInvalid}`,
    ].join('\n');

    expect(findPrEvidenceLinkIssues(body)).toEqual([
      { url: firstInvalid, ref: AGENT_REF, reason: NON_IMMUTABLE_REF_REASON },
      {
        url: secondInvalid,
        ref: AGENT_REF,
        reason: NON_IMMUTABLE_REF_REASON,
      },
      {
        url: thirdInvalid,
        ref: 'release-1',
        reason: NON_IMMUTABLE_REF_REASON,
      },
    ]);
  });
});
