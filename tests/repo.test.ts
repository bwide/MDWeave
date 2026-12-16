import { describe, expect, it } from 'vitest';
import {
  ancestorDirs,
  buildFileTree,
  defaultMappingFor,
  docKindForPath,
  fileMatchesMapping,
  filterRepoFiles,
  filterTree,
  mappingCounts,
  matchesDocsPreset,
  matchesGlob,
  parseRepoInput,
} from '../src/lib/repo';
import type { MappingConfig, TreeFile } from '../src/lib/types';

const all: MappingConfig = { preset: 'all', include: [], exclude: [] };
const docs: MappingConfig = { preset: 'docs', include: [], exclude: [] };

describe('parseRepoInput', () => {
  it('parses repository URLs', () => {
    expect(parseRepoInput('https://github.com/bwide/fellas_apps')).toEqual({ owner: 'bwide', repo: 'fellas_apps' });
    expect(parseRepoInput('github.com/bwide/fellas_apps.git')).toEqual({ owner: 'bwide', repo: 'fellas_apps' });
    expect(parseRepoInput('bwide/fellas_apps')).toEqual({ owner: 'bwide', repo: 'fellas_apps' });
  });

  it('parses tree and blob URLs', () => {
    expect(parseRepoInput('https://github.com/bwide/fellas_apps/tree/main/Apps/bikeFit/docs')).toEqual({
      owner: 'bwide',
      repo: 'fellas_apps',
      ref: 'main',
      path: 'Apps/bikeFit/docs',
    });
    expect(parseRepoInput('https://github.com/bwide/fellas_apps/blob/main/README.md?plain=1')).toEqual({
      owner: 'bwide',
      repo: 'fellas_apps',
      ref: 'main',
      path: 'README.md',
    });
  });

  it('rejects non-GitHub and malformed input', () => {
    expect(parseRepoInput('')).toBeNull();
    expect(parseRepoInput('https://gitlab.com/owner/repo')).toBeNull();
    expect(parseRepoInput('https://github.com/only-owner')).toBeNull();
    expect(parseRepoInput('not a repo!')).toBeNull();
  });
});

describe('mapping', () => {
  it('identifies markdown and html only', () => {
    expect(docKindForPath('README.md')).toBe('markdown');
    expect(docKindForPath('docs/page.HTML')).toBe('html');
    expect(docKindForPath('src/index.tsx')).toBeNull();
    expect(docKindForPath('docs/file.mdx')).toBeNull();
  });

  it('matches the docs preset and hard ignores', () => {
    expect(matchesDocsPreset('docs/discovery/call.html')).toBe(true);
    expect(matchesDocsPreset('Apps/bikeFit/docs/free-tier.md')).toBe(true);
    expect(matchesDocsPreset('Apps/Cupid/.docs/notes.md')).toBe(true);
    expect(matchesDocsPreset('Apps/Foo/README.md')).toBe(true);
    expect(matchesDocsPreset('marketing/out/plan.md')).toBe(false);
    expect(fileMatchesMapping('Apps/bikeFit/docs/free-tier.md', docs)).toBe(true);
    expect(fileMatchesMapping('docs/README.md', all)).toBe(true);
    expect(fileMatchesMapping('.build/checkouts/pkg/README.md', all)).toBe(false);
    expect(fileMatchesMapping('.claude/skills/foo.md', all)).toBe(false);
    expect(fileMatchesMapping('.claude/skills/foo.md', docs)).toBe(false);
    expect(fileMatchesMapping('node_modules/pkg/docs/README.md', docs)).toBe(false);
    expect(fileMatchesMapping('marketing/out/plan.md', all)).toBe(true);
    expect(fileMatchesMapping('marketing/out/plan.md', docs)).toBe(false);
  });

  it('supports glob patterns', () => {
    expect(matchesGlob('marketing/out/share-doc/index.html', 'marketing/**')).toBe(true);
    expect(matchesGlob('Apps/bikeFit/docs/a.md', '**/docs/**')).toBe(true);
    expect(matchesGlob('docs/a.md', '**/docs/**')).toBe(true);
    expect(matchesGlob('Apps/bikeFit/docs/a.md', '*.md')).toBe(true);
    expect(matchesGlob('Apps/bikeFit/docs/a.html', '*.md')).toBe(false);
    expect(matchesGlob('docs/a.md', 'docs/*.md')).toBe(true);
    expect(matchesGlob('docs/nested/a.md', 'docs/*.md')).toBe(false);
  });

  it('applies custom includes and excludes', () => {
    const custom: MappingConfig = {
      preset: 'custom',
      include: ['Apps/*/docs/**', '**/README.md'],
      exclude: ['**/archive/**'],
    };
    expect(fileMatchesMapping('Apps/bikeFit/docs/free-tier.md', custom)).toBe(true);
    expect(fileMatchesMapping('Apps/bikeFit/README.md', custom)).toBe(true);
    expect(fileMatchesMapping('Apps/bikeFit/docs/archive/old.md', custom)).toBe(false);
    expect(fileMatchesMapping('docs/other.md', custom)).toBe(false);
  });

  it('filters and sorts files', () => {
    const files: TreeFile[] = [
      { path: 'z.md', sha: '1' },
      { path: 'apps/a.ts', sha: '2' },
      { path: 'Apps/bikeFit/docs/b.html', sha: '3' },
      { path: 'marketing/x.md', sha: '4' },
      { path: 'docs/a.md', sha: '5' },
      { path: 'README.md', sha: '6' },
    ];
    const docsFiles = filterRepoFiles(files, docs);
    expect(docsFiles.map((file) => file.path)).toEqual([
      'Apps/bikeFit/docs/b.html',
      'docs/a.md',
      'README.md',
    ]);
    expect(docsFiles[0].kind).toBe('html');
    expect(defaultMappingFor(files).preset).toBe('docs');
    expect(defaultMappingFor([{ path: 'marketing/a.md', sha: '1' }]).preset).toBe('all');
    expect(mappingCounts(files, docs)).toEqual({ visible: 3, total: 5, docs: 3 });
  });
});

describe('file tree', () => {
  const files = filterRepoFiles(
    [
      { path: 'docs/z.md', sha: '1' },
      { path: 'docs/nested/a.html', sha: '2' },
      { path: 'Apps/bikeFit/docs/b.md', sha: '3' },
      { path: 'README.md', sha: '4' },
    ],
    docs,
  );

  it('builds sorted directory nodes', () => {
    const root = buildFileTree(files);
    expect(root.children.map((node) => node.name)).toEqual(['Apps', 'docs', 'README.md']);
    const docsNode = root.children.find((node) => node.name === 'docs');
    expect(docsNode?.type).toBe('dir');
    if (docsNode?.type === 'dir') {
      expect(docsNode.children.map((node) => node.name)).toEqual(['nested', 'z.md']);
    }
  });

  it('filters the tree by path substring', () => {
    const root = buildFileTree(files);
    const filtered = filterTree(root, 'nested');
    expect(filtered?.children).toHaveLength(1);
    expect(filtered?.children[0].name).toBe('docs');
    expect(filterTree(root, 'nothing')).toBeNull();
  });

  it('computes ancestor directories', () => {
    expect(ancestorDirs('Apps/bikeFit/docs/a.md')).toEqual(['Apps', 'Apps/bikeFit', 'Apps/bikeFit/docs']);
    expect(ancestorDirs('README.md')).toEqual([]);
  });
});
