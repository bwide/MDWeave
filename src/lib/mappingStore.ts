import { readJson, writeJson } from './storage';
import type { MappingConfig } from './types';

function mappingKey(owner: string, repo: string): string {
  return `mdweave.mapping.v1:${owner.toLowerCase()}/${repo.toLowerCase()}`;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function loadMapping(owner: string, repo: string): MappingConfig | null {
  const raw = readJson<unknown>(mappingKey(owner, repo), null);
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<MappingConfig>;
  if (candidate.preset !== 'docs' && candidate.preset !== 'all' && candidate.preset !== 'custom') return null;
  return {
    preset: candidate.preset,
    include: isStringArray(candidate.include) ? candidate.include : [],
    exclude: isStringArray(candidate.exclude) ? candidate.exclude : [],
  };
}

export function saveMapping(owner: string, repo: string, mapping: MappingConfig): void {
  writeJson(mappingKey(owner, repo), mapping);
}
