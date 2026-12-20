/** Insert into a Map and evict the oldest entries beyond the supplied bound. */
export function setBounded<K, V>(
  cache: Map<K, V>,
  key: K,
  value: V,
  maxEntries: number,
): void {
  cache.set(key, value);
  while (cache.size > maxEntries) {
    const next = cache.keys().next();
    if (next.done) break;
    cache.delete(next.value);
  }
}
