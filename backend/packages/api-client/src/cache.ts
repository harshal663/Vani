// purpose: ETag-aware in-memory cache for dictionary and Marathi template payloads.

export interface EtagCacheEntry<T> {
  etag: string | null;
  data: T;
  storedAt: number;
}

export class EtagCache {
  private readonly entries = new Map<string, EtagCacheEntry<unknown>>();

  get<T>(key: string): EtagCacheEntry<T> | undefined {
    return this.entries.get(key) as EtagCacheEntry<T> | undefined;
  }

  set<T>(key: string, etag: string | null, data: T): EtagCacheEntry<T> {
    const entry: EtagCacheEntry<T> = {
      etag,
      data,
      storedAt: Date.now(),
    };
    this.entries.set(key, entry);
    return entry;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}
