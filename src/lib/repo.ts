import type { DocKind, MappingConfig, RepoFile, RepoCoordinates, TreeFile } from './types';

export const HARD_IGNORED_DIRS = new Set([
  '.git',
  '.build',
  '.swiftpm',
  'build',
  'node_modules',
  'vendor',
  'Pods',
  'DerivedData',
  '.venv',
  'venv',
  'dist',
  'coverage',
  '.next',
  '.cache',
  'SourcePackages',
  'checkouts',
  '.claude',
  '.agents',
  '.github',
  '.artifacts',
  '.bundle',
  '.idea',
  '.vscode',
]);

const DOC_DIR_NAMES = new Set(['docs', '.docs', 'doc', 'documentation']);

export function docKindForPath(path: string): DocKind | null {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.html')) return 'html';
  return null;
}

export function shouldSkipDirectory(name: string): boolean {
  return HARD_IGNORED_DIRS.has(name.toLowerCase());
}

export function isHardIgnored(path: string): boolean {
  const dirs = path.split('/').slice(0, -1);
  return dirs.some((dir) => shouldSkipDirectory(dir));
}

export function matchesDocsPreset(path: string): boolean {
  const parts = path.toLowerCase().split('/');
  const base = parts[parts.length - 1] ?? '';
  if (parts.slice(0, -1).some((part) => DOC_DIR_NAMES.has(part))) return true;
  return base.startsWith('readme') && base.endsWith('.md');
}

function escapeRegex(char: string): string {
  return char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
}

export function globToRegExp(rawPattern: string): RegExp {
  let pattern = rawPattern.trim().replace(/^\.?\//, '').replace(/\/+$/, '/**');
  if (!pattern.includes('/')) {
    pattern = `**/${pattern}`;
  }
  let source = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '*') {
      if (pattern[i + 1] === '*') {
        const atStartOrAfterSlash = i === 0 || pattern[i - 1] === '/';
        const followedBySlash = pattern[i + 2] === '/';
        if (atStartOrAfterSlash && followedBySlash) {
          source += '(?:.*/)?';
          i += 2;
        } else {
          source += '.*';
          i += 1;
        }
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += escapeRegex(char);
    }
  }
  return new RegExp(`^${source}$`, 'i');
}

export function matchesGlob(path: string, pattern: string): boolean {
  const clean = pattern.trim();
  if (!clean || clean.startsWith('#')) return false;
  return globToRegExp(clean).test(path);
}

export function cleanPatterns(patterns: string[]): string[] {
  return patterns
    .map((pattern) => pattern.trim())
    .filter((pattern) => pattern.length > 0 && !pattern.startsWith('#'));
}

export function fileMatchesMapping(path: string, mapping: MappingConfig): boolean {
  if (isHardIgnored(path)) return false;

  let included = true;
  if (mapping.preset === 'docs') {
    included = matchesDocsPreset(path);
  } else if (mapping.preset === 'custom') {
    included = cleanPatterns(mapping.include).some((pattern) => matchesGlob(path, pattern));
  }

  if (!included) return false;
  return !cleanPatterns(mapping.exclude).some((pattern) => matchesGlob(path, pattern));
}

export function filterRepoFiles(files: TreeFile[], mapping: MappingConfig): RepoFile[] {
  const result: RepoFile[] = [];
  for (const file of files) {
    const kind = docKindForPath(file.path);
    if (!kind) continue;
    if (!fileMatchesMapping(file.path, mapping)) continue;
    result.push({ ...file, kind });
  }
  result.sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }));
  return result;
}

export function mappingCounts(files: TreeFile[], mapping: MappingConfig): { visible: number; total: number; docs: number } {
  const candidates = files.filter((file) => docKindForPath(file.path) && !isHardIgnored(file.path));
  return {
    visible: candidates.filter((file) => fileMatchesMapping(file.path, mapping)).length,
    total: candidates.length,
    docs: candidates.filter((file) => matchesDocsPreset(file.path)).length,
  };
}

export function defaultMappingFor(files: TreeFile[]): MappingConfig {
  const hasDocs = files.some((file) => docKindForPath(file.path) && matchesDocsPreset(file.path) && !isHardIgnored(file.path));
  return { preset: hasDocs ? 'docs' : 'all', include: [], exclude: [] };
}

export interface DirNode {
  type: 'dir';
  name: string;
  path: string;
  children: TreeNode[];
}

export interface FileNode {
  type: 'file';
  name: string;
  path: string;
  sha: string;
  kind: DocKind;
}

export type TreeNode = DirNode | FileNode;

export function buildFileTree(files: RepoFile[]): DirNode {
  const root: DirNode = { type: 'dir', name: '', path: '', children: [] };
  const dirs = new Map<string, DirNode>([['', root]]);

  const getDir = (path: string): DirNode => {
    const existing = dirs.get(path);
    if (existing) return existing;
    const slash = path.lastIndexOf('/');
    const parentPath = slash === -1 ? '' : path.slice(0, slash);
    const name = slash === -1 ? path : path.slice(slash + 1);
    const parent = getDir(parentPath);
    const node: DirNode = { type: 'dir', name, path, children: [] };
    parent.children.push(node);
    dirs.set(path, node);
    return node;
  };

  for (const file of files) {
    const slash = file.path.lastIndexOf('/');
    const dirPath = slash === -1 ? '' : file.path.slice(0, slash);
    const name = slash === -1 ? file.path : file.path.slice(slash + 1);
    getDir(dirPath).children.push({
      type: 'file',
      name,
      path: file.path,
      sha: file.sha,
      kind: file.kind,
    });
  }

  const sortNodes = (node: DirNode): void => {
    node.children.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
    for (const child of node.children) {
      if (child.type === 'dir') sortNodes(child);
    }
  };
  sortNodes(root);
  return root;
}

export function filterTree(root: DirNode, query: string): DirNode | null {
  const lower = query.trim().toLowerCase();
  if (!lower) return root;
  const filterNode = (node: DirNode): DirNode | null => {
    const children: TreeNode[] = [];
    for (const child of node.children) {
      if (child.type === 'file') {
        if (child.path.toLowerCase().includes(lower)) children.push(child);
      } else {
        const filtered = filterNode(child);
        if (filtered) children.push(filtered);
      }
    }
    if (children.length === 0 && node.path && !node.path.toLowerCase().includes(lower)) return null;
    return { ...node, children };
  };
  const result = filterNode(root);
  return result && result.children.length > 0 ? result : null;
}

export function ancestorDirs(path: string): string[] {
  const parts = path.split('/').slice(0, -1);
  const dirs: string[] = [];
  let current = '';
  for (const part of parts) {
    current = current ? `${current}/${part}` : part;
    dirs.push(current);
  }
  return dirs;
}

export function fileName(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? path : path.slice(slash + 1);
}

export function fileDirectory(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
}

export interface ParsedRepoInput {
  owner: string;
  repo: string;
  ref?: string;
  path?: string;
}

export function parseRepoInput(raw: string): ParsedRepoInput | null {
  let value = raw.trim();
  if (!value) return null;
  value = value.replace(/^git@github\.com:/i, '');
  if (/^github\.com\//i.test(value)) value = `https://${value}`;
  if (/^www\.github\.com\//i.test(value)) value = `https://${value}`;

  if (/^https?:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    if (!/(^|\.)github\.com$/i.test(url.hostname)) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = decodeURIComponent(parts[0]);
    const repo = decodeURIComponent(parts[1]).replace(/\.git$/i, '');
    if (!owner || !repo) return null;
    const mode = parts[2];
    if (mode === 'tree' || mode === 'blob' || mode === 'raw') {
      const ref = parts[3] ? decodeURIComponent(parts[3]) : undefined;
      const path = parts.length > 4 ? parts.slice(4).map(decodeURIComponent).join('/') : undefined;
      return { owner, repo, ref, path };
    }
    return { owner, repo };
  }

  const parts = value.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (parts.length >= 2) {
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    if (/^[A-Za-z0-9_.-]+$/.test(owner) && /^[A-Za-z0-9_.-]+$/.test(repo)) {
      const rest = parts.slice(2);
      if (rest.length >= 2 && (rest[0] === 'tree' || rest[0] === 'blob')) {
        return {
          owner,
          repo,
          ref: rest[1],
          path: rest.length > 2 ? rest.slice(2).join('/') : undefined,
        };
      }
      return { owner, repo };
    }
  }
  return null;
}

export function repoKey(coords: RepoCoordinates): string {
  return `${coords.owner}/${coords.repo}`.toLowerCase();
}

export function formatCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
