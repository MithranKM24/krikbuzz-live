/**
 * At most `max` events for each key in any `windowMs`. Old entries go on their own, and above `maxKeys` the one that was
 * quiet for longest goes, so memory is bounded.
 * shortcut: counted in this process only, move to Postgres if the app ever runs as several servers.
 */
export class Limiter {
  private times = new Map<string, number[]>(); // the key used last is last
  private max: number;
  private windowMs: number;
  private maxKeys: number;
  constructor(max: number, windowMs: number, maxKeys = 10_000) {
    this.max = max;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  private recent(key: string) {
    return (this.times.get(key) ?? []).filter((t) => t > Date.now() - this.windowMs);
  }
  full(key: string) {
    return this.recent(key).length >= this.max;
  }
  /** Counts one event, or returns false when there is no room for it. */
  take(key: string): boolean {
    const recent = this.recent(key);
    if (recent.length >= this.max) return false;
    this.times.delete(key);
    this.times.set(key, [...recent, Date.now()]);
    for (const [k, times] of this.times) {
      if (this.times.size <= this.maxKeys && times.at(-1)! > Date.now() - this.windowMs) break;
      this.times.delete(k);
    }
    return true;
  }
  clear(key: string) {
    this.times.delete(key);
  }
  clearAll() {
    this.times.clear();
  }
  get size() {
    return this.times.size;
  }
}
