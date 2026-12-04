import { InputError } from './domain.mjs';

export function createRateLimiter({ now = () => Date.now(), maxEntries = 10000 } = {}) {
  const windows = new Map();
  const failures = new Map();

  function pruneExpired(map, currentNow) {
    if (map.size < maxEntries) return;
    for (const [k, entry] of map) {
      const deadline = entry.lockedUntil ?? entry.resetAt ?? 0;
      if (deadline <= currentNow) map.delete(k);
    }
  }

  function consumeWindow(bucket, key, { limit, windowMs, message }) {
    const currentNow = now();
    const composite = `${bucket}:${key}`;
    let entry = windows.get(composite);
    if (!entry || entry.resetAt <= currentNow) {
      pruneExpired(windows, currentNow);
      entry = { count: 0, resetAt: currentNow + windowMs };
      windows.set(composite, entry);
    }
    if (entry.count >= limit) {
      const waitSec = Math.max(1, Math.ceil((entry.resetAt - currentNow) / 1000));
      throw new InputError(`${message}（约 ${waitSec} 秒后可重试）`, 429);
    }
    entry.count += 1;
  }

  function assertNotLocked(bucket, key, message = '尝试次数过多，请稍后再试') {
    const currentNow = now();
    const composite = `${bucket}:${key}`;
    const entry = failures.get(composite);
    if (!entry) return;
    if (entry.lockedUntil && entry.lockedUntil > currentNow) {
      const waitMin = Math.max(1, Math.ceil((entry.lockedUntil - currentNow) / 60000));
      throw new InputError(`${message}（约 ${waitMin} 分钟后解锁）`, 429);
    }
    if (entry.resetAt <= currentNow) failures.delete(composite);
  }

  function recordFailure(bucket, key, { maxFailures = 5, windowMs = 15 * 60_000, lockMs = 15 * 60_000 } = {}) {
    const currentNow = now();
    const composite = `${bucket}:${key}`;
    let entry = failures.get(composite);
    if (!entry || entry.resetAt <= currentNow) {
      pruneExpired(failures, currentNow);
      entry = { count: 0, resetAt: currentNow + windowMs, lockedUntil: 0 };
    }
    entry.count += 1;
    if (entry.count >= maxFailures) {
      entry.lockedUntil = currentNow + lockMs;
    }
    failures.set(composite, entry);
  }

  function clearFailures(bucket, key) {
    failures.delete(`${bucket}:${key}`);
  }

  return { consumeWindow, assertNotLocked, recordFailure, clearFailures };
}
