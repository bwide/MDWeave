import { openDB, type IDBPDatabase } from 'idb';
import type { DraftRecord } from './types';

const DB_NAME = 'mdweave';
const DB_VERSION = 1;
const DRAFTS = 'drafts';

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(DRAFTS)) {
          db.createObjectStore(DRAFTS, { keyPath: 'key' });
        }
      },
    });
  }
  return dbPromise;
}

export function draftKey(owner: string, repo: string, ref: string, path: string): string {
  return `${owner.toLowerCase()}/${repo.toLowerCase()}::${ref}::${path}`;
}

export async function getDraft(key: string): Promise<DraftRecord | null> {
  try {
    const db = await getDb();
    return ((await db.get(DRAFTS, key)) as DraftRecord | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function putDraft(draft: DraftRecord): Promise<void> {
  try {
    const db = await getDb();
    await db.put(DRAFTS, draft);
  } catch {
    // Drafts are best-effort; editing still works if IndexedDB is unavailable.
  }
}

export async function deleteDraft(key: string): Promise<void> {
  try {
    const db = await getDb();
    await db.delete(DRAFTS, key);
  } catch {
    // Ignore storage failures.
  }
}
