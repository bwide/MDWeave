export interface RepoCoordinates {
  owner: string;
  repo: string;
}

export interface RepoInfo extends RepoCoordinates {
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
  description: string | null;
}

export interface GitHubUser {
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
}

export interface TreeFile {
  path: string;
  sha: string;
  size?: number;
}

export type DocKind = 'markdown' | 'html';

export type MappingPreset = 'docs' | 'all' | 'custom';

export interface MappingConfig {
  preset: MappingPreset;
  include: string[];
  exclude: string[];
}

export interface OutlineItem {
  id: string;
  text: string;
  level: number;
  offset?: number;
}

export interface RepoFile extends TreeFile {
  kind: DocKind;
}

export interface DraftRecord {
  key: string;
  owner: string;
  repo: string;
  ref: string;
  path: string;
  content: string;
  baseSha: string | null;
  remoteContent: string;
  updatedAt: number;
}

export interface RecentRepo {
  owner: string;
  repo: string;
  path?: string;
  visitedAt: number;
}

export interface DocumentPayload {
  path: string;
  sha: string;
  content: string;
  size: number;
}
