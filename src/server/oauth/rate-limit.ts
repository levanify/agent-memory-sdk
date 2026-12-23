const MAX_KEYS = 10_000;

/** A counter per key and window, in memory. It slows guessing and floods; it is not an access control. */
export function rateLimit(max: number, windowMs: number): (key: string) => boolean {
  const seen = new Map<string, { count: number; until: number }>();
  return (key) => {
    const now = Date.now();
    const entry = seen.get(key);
    if (entry && entry.until > now) return ++entry.count <= max;
    if (seen.size >= MAX_KEYS) {
      for (const [k, e] of seen) if (e.until <= now) seen.delete(k);
      if (seen.size >= MAX_KEYS) seen.clear();
    }
    seen.set(key, { count: 1, until: now + windowMs });
    return true;
  };
}
