/**
 * Shuffle algorithms — true Fisher-Yates, plus a "smart" mode that avoids
 * recently played tracks. Pure + deterministic given an RNG (unit tested).
 */

export type Rng = () => number;

/** In-place-free Fisher-Yates. Returns a new shuffled array. */
export function fisherYates<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Smart shuffle: prefer tracks NOT played in the recent window.
 * Recently played items are pushed to the end in shuffled order rather than
 * dropped, so no track is ever lost from the queue.
 */
export function smartShuffle<T>(
  items: readonly T[],
  recentlyPlayed: ReadonlySet<string> | readonly string[],
  idOf: (item: T) => string,
  rng: Rng = Math.random,
): T[] {
  const recent = recentlyPlayed instanceof Set ? recentlyPlayed : new Set(recentlyPlayed);
  const fresh: T[] = [];
  const stale: T[] = [];
  for (const item of items) {
    (recent.has(idOf(item)) ? stale : fresh).push(item);
  }
  // if everything is recent, just shuffle normally
  if (fresh.length === 0) return fisherYates(items, rng);
  return [...fisherYates(fresh, rng), ...fisherYates(stale, rng)];
}

/** Build a shuffle order (indices) for a queue with a given starting index. */
export function buildShuffleOrder(length: number, startIndex: number, rng: Rng = Math.random): number[] {
  const indices = Array.from({ length }, (_, i) => i);
  const shuffled = fisherYates(indices, rng);
  // rotate so the current track is first
  const pos = shuffled.indexOf(startIndex);
  if (pos > 0) {
    shuffled.splice(pos, 1);
    shuffled.unshift(startIndex);
  }
  return shuffled;
}