import { describe, expect, it } from 'vitest';
import { extractMarkdownOutline } from '../src/lib/outline';
import { resolveRelativePath, mimeTypeForPath } from '../src/lib/html';
import { parseRoute, repoHash } from '../src/lib/route';

describe('markdown outline', () => {
  it('extracts headings and generates GitHub-style slugs', () => {
    const outline = extractMarkdownOutline(`# Intro

Some text.

## Getting started

### Details \`code\`

## Getting started

\`\`\`md
# Not a heading
\`\`\`
`);
    expect(outline.map((item) => [item.level, item.text, item.id])).toEqual([
      [1, 'Intro', 'intro'],
      [2, 'Getting started', 'getting-started'],
      [3, 'Details code', 'details-code'],
      [2, 'Getting started', 'getting-started-1'],
    ]);
    expect(outline[0].offset).toBe(0);
  });

  it('returns an empty outline for an empty document', () => {
    expect(extractMarkdownOutline('')).toEqual([]);
  });
});

describe('relative path resolution', () => {
  it('resolves parent, root, and sibling paths', () => {
    expect(resolveRelativePath('docs/guide/intro.md', '../api.md')).toBe('docs/api.md');
    expect(resolveRelativePath('docs/guide/intro.md', './images/a.png')).toBe('docs/guide/images/a.png');
    expect(resolveRelativePath('docs/guide/intro.md', '/assets/logo.svg')).toBe('assets/logo.svg');
    expect(resolveRelativePath('README.md', 'docs/page.html#section')).toBe('docs/page.html');
  });

  it('refuses to escape the repo or resolve external URLs', () => {
    expect(resolveRelativePath('docs/a.md', '../../../outside.md')).toBeNull();
    expect(resolveRelativePath('docs/a.md', 'https://example.com/a.png')).toBeNull();
    expect(resolveRelativePath('docs/a.md', '//cdn.example.com/a.png')).toBeNull();
  });
});

describe('route helpers', () => {
  it('round-trips repository routes', () => {
    const hash = repoHash({ owner: 'bwide', repo: 'fellas_apps', ref: 'feature/docs', path: 'Apps/bikeFit/docs/a.md' });
    expect(hash).toBe('#/r/bwide/fellas_apps?ref=feature%2Fdocs&path=Apps%2FbikeFit%2Fdocs%2Fa.md');
    expect(parseRoute(hash)).toEqual({
      name: 'repo',
      owner: 'bwide',
      repo: 'fellas_apps',
      ref: 'feature/docs',
      path: 'Apps/bikeFit/docs/a.md',
    });
  });

  it('handles the home route and malformed hashes', () => {
    expect(parseRoute('')).toEqual({ name: 'home' });
    expect(parseRoute('#/')).toEqual({ name: 'home' });
    expect(parseRoute('#/r/only-owner')).toEqual({ name: 'home' });
  });
});

describe('mime types', () => {
  it('maps common preview asset extensions', () => {
    expect(mimeTypeForPath('img/logo.PNG')).toBe('image/png');
    expect(mimeTypeForPath('style.css')).toBe('text/css');
    expect(mimeTypeForPath('font.woff2')).toBe('font/woff2');
    expect(mimeTypeForPath('unknown.bin')).toBe('application/octet-stream');
  });
});
