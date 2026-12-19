/**
 * Text similarity + source-match guard logic.
 * Shared by the yt-dlp ingestion worker and its unit tests.
 */

/** Normalize a title/artist string for comparison. */
export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    // strip everything in parentheses/brackets: "(Remastered)", "[Official Video]", "(feat. X)"
    .replace(/\((?:feat|ft|with|vs)?\.?[^)]*\)/g, " ")
    .replace(/\[(?:feat|ft|with|vs)?\.?[^\]]*\]/g, " ")
    // strip common decorations
    .replace(/\b(official|video|audio|remaster(ed)?|version|mix|live|hd|4k|topic)\b/g, " ")
    // strip punctuation & diacritics-ish
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Token-set Jaccard-ish similarity with bigram support (0..1). */
export function textSimilarity(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = new Set(na.split(" "));
  const tb = new Set(nb.split(" "));
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = new Set([...ta, ...tb]).size;
  const jaccard = union === 0 ? 0 : inter / union;
  // containment bonus: if one side is fully contained in the other, lean high
  const containment = na.includes(nb) || nb.includes(na) ? 0.9 : 0;
  return Math.max(jaccard, containment);
}

/** Levenshtein-based similarity (0..1) — tolerant of typos. */
export function levenshteinSimilarity(a: string, b: string): number {
  const s = normalizeText(a);
  const t = normalizeText(b);
  if (!s || !t) return 0;
  if (s === t) return 1;
  const m = s.length;
  const n = t.length;
  if (m === 0 || n === 0) return 0;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return 1 - prev[n] / Math.max(m, n);
}

/** Combined similarity: max of token-set and edit-distance methods. */
export function combinedSimilarity(a: string, b: string): number {
  return Math.max(textSimilarity(a, b), levenshteinSimilarity(a, b));
}

export type MatchGuardConfig = {
  maxDurationDeltaMs: number;
  minSimilarity: number;
};

export type MatchGuardResult = {
  accepted: boolean;
  score: number;
  titleSim: number;
  artistSim: number;
  durationDeltaMs: number;
  reason?: string;
};

/**
 * The match guard: verify a downloaded candidate against the expected track.
 * Accepts only when duration is within ±maxDurationDeltaMs AND normalized
 * title/artist similarity is above minSimilarity. Otherwise flag for review.
 */
export function matchGuard(
  expected: { title: string; artist: string; durationMs: number },
  candidate: { title: string; artist?: string; durationMs?: number },
  config: MatchGuardConfig,
): MatchGuardResult {
  const titleSim = combinedSimilarity(expected.title, candidate.title);
  const artistSim = candidate.artist
    ? combinedSimilarity(expected.artist, candidate.artist)
    : 0.5; // unknown artist: neutral, title carries the decision
  const durationDeltaMs =
    candidate.durationMs !== undefined ? Math.abs(candidate.durationMs - expected.durationMs) : Infinity;

  const score = titleSim * 0.6 + artistSim * 0.25 + durationScore(durationDeltaMs) * 0.15;

  const durationOk = durationDeltaMs <= config.maxDurationDeltaMs;
  const similarityOk = titleSim >= config.minSimilarity && (artistSim >= 0.5 || !candidate.artist);

  let reason: string | undefined;
  if (!durationOk && !similarityOk) reason = "duration and title mismatch";
  else if (!durationOk) reason = `duration off by ${Math.round(durationDeltaMs / 1000)}s`;
  else if (!similarityOk) reason = `title similarity ${titleSim.toFixed(2)} below threshold`;

  return {
    accepted: durationOk && similarityOk,
    score,
    titleSim,
    artistSim,
    durationDeltaMs,
    reason,
  };
}

function durationScore(deltaMs: number): number {
  if (!isFinite(deltaMs)) return 0;
  if (deltaMs === 0) return 1;
  // linear falloff over 30s
  return Math.max(0, 1 - deltaMs / 30000);
}

/** Cosine similarity between two equal-length numeric feature vectors. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Deterministic 32-bit string hash (for seed / stable ids). */
export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mulberry32 seeded PRNG — deterministic catalogs. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}