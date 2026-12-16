import { readJson, writeJson } from './storage';
import type { RecentRepo } from './types';

const RECENT_KEY = 'mdweave.recent.v1';

export function getRecentRepos(): RecentRepo[] {
  const list = readJson<RecentRepo[]>(RECENT_KEY, []);
  return Array.isArray(list) ? list.filter((item) => item && item.owner && item.repo) : [];
}

export function addRecentRepo(entry: { owner: string; repo: string; path?: string }): void {
  const key = `${entry.owner}/${entry.repo}`.toLowerCase();
  const existing = getRecentRepos().filter((item) => `${item.owner}/${item.repo}`.toLowerCase() !== key);
  const next: RecentRepo[] = [
    { owner: entry.owner, repo: entry.repo, path: entry.path, visitedAt: Date.now() },
    ...existing,
  ].slice(0, 6);
  writeJson(RECENT_KEY, next);
}

export function clearRecentRepos(): void {
  writeJson(RECENT_KEY, []);
}
