/**
 * Recommender — item-item collaborative filtering over the PlayEvent matrix
 * plus cosine similarity on audio features (tempo/energy/valence/
 * acousticness/danceability/loudness, measured with ffmpeg at ingest time).
 *
 * The pure functions here are unit-tested; DB fetching lives in
 * lib/reco-service.ts which feeds them.
 */

import { cosineSimilarity, hashString } from "@resonance/shared";

export type FeatureVector = {
  tempo?: number | null;
  energy?: number | null;
  valence?: number | null;
  acousticness?: number | null;
  danceability?: number | null;
  loudness?: number | null;
};

const FEATURE_KEYS = ["tempo", "energy", "valence", "acousticness", "danceability", "loudness"] as const;

/** Normalized tempo range used to fold BPM into 0..1. */
const TEMPO_MIN = 60;
const TEMPO_MAX = 190;

export function featuresToVector(f: FeatureVector, fallback: Partial<FeatureVector> = {}): number[] {
  return FEATURE_KEYS.map((k) => {
    let v = f[k] ?? fallback[k] ?? null;
    if (v === null || v === undefined) return 0.5; // neutral imputation
    if (k === "tempo") v = (v - TEMPO_MIN) / (TEMPO_MAX - TEMPO_MIN);
    if (k === "loudness") v = (v + 40) / 40; // -40..0 dB → 0..1
    return Math.max(0, Math.min(1, v));
  });
}

export function vectorDistance(a: number[], b: number[]): number {
  return cosineSimilarity(a, b);
}

// ---------------------------------------------------------------------------
// Item-item collaborative filtering
// ---------------------------------------------------------------------------

export type PlaySample = { userId: string; trackId: string; completed: boolean; playedAt: number };

/**
 * Build a track↔track co-occurrence similarity from play samples.
 * Two tracks are "co-played" when the same user played both within a sliding
 * 50-sample window. Similarity = weighted Jaccard over co-occurrence counts,
 * boosted when both were completed.
 */
export function buildItemSimilarity(
  samples: PlaySample[],
  opts: { windowSize?: number; minCooccurrence?: number } = {},
): Map<string, Map<string, number>> {
  const { windowSize = 50, minCooccurrence = 2 } = opts;
  const sorted = [...samples].sort((a, b) => a.playedAt - b.playedAt);
  const cooc = new Map<string, Map<string, number>>();
  const playCount = new Map<string, number>();
  const completeCount = new Map<string, number>();

  const addCo = (a: string, b: string, weight: number) => {
    if (a === b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const [x, y] = key.split("|");
    let inner = cooc.get(x);
    if (!inner) {
      inner = new Map();
      cooc.set(x, inner);
    }
    inner.set(y, (inner.get(y) ?? 0) + weight);
  };

  for (let u = 0; u < sorted.length; ) {
    // group by user, then slide a window over that user's plays
    const userId = sorted[u].userId;
    let v = u;
    const userPlays: PlaySample[] = [];
    while (v < sorted.length && sorted[v].userId === userId) {
      userPlays.push(sorted[v]);
      v++;
    }
    for (let i = 0; i < userPlays.length; i++) {
      playCount.set(userPlays[i].trackId, (playCount.get(userPlays[i].trackId) ?? 0) + 1);
      if (userPlays[i].completed) completeCount.set(userPlays[i].trackId, (completeCount.get(userPlays[i].trackId) ?? 0) + 1);
      const end = Math.min(userPlays.length, i + windowSize);
      for (let j = i + 1; j < end; j++) {
        const weight = userPlays[i].completed && userPlays[j].completed ? 2 : 1;
        addCo(userPlays[i].trackId, userPlays[j].trackId, weight);
      }
    }
    u = v;
  }

  // normalize into 0..1 similarities, dropping weak pairs
  const sim = new Map<string, Map<string, number>>();
  for (const [a, inner] of cooc) {
    const row = new Map<string, number>();
    for (const [b, count] of inner) {
      if (count < minCooccurrence) continue;
      const denom = Math.sqrt((playCount.get(a) ?? 1) * (playCount.get(b) ?? 1));
      const value = count / denom;
      if (value > 0.001) row.set(b, value);
    }
    if (row.size > 0) sim.set(a, row);
  }
  return sim;
}

/** Neighbors of a track from the similarity matrix, optionally filtered. */
export function similarTo(
  sim: Map<string, Map<string, number>>,
  trackId: string,
  limit = 20,
  exclude: ReadonlySet<string> = new Set(),
): Array<{ trackId: string; score: number }> {
  const row = sim.get(trackId);
  if (!row) return [];
  return [...row.entries()]
    .filter(([id]) => !exclude.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, score]) => ({ trackId: id, score }));
}

// ---------------------------------------------------------------------------
// Feature-similarity radio
// ---------------------------------------------------------------------------

export type TrackCandidate = {
  id: string;
  title: string;
  artistId: string;
  albumId: string | null;
  features: FeatureVector;
  genreTags?: string[];
};

/**
 * "Go to radio": build a station around a seed track.
 * Blends: feature cosine similarity (0.55), same-artist (0.25),
 * shared genre tags (0.20). Deterministic tie-break by id hash.
 */
export function buildRadio<T extends TrackCandidate>(
  seed: T,
  pool: T[],
  opts: { size?: number; excludeIds?: Set<string> } = {},
): T[] {
  const { size = 50, excludeIds = new Set() } = opts;
  const seedVec = featuresToVector(seed.features);
  const seedGenre = new Set(seed.genreTags ?? []);
  const scored: Array<{ t: T; score: number }> = [];
  for (const t of pool) {
    if (t.id === seed.id || excludeIds.has(t.id)) continue;
    const vec = featuresToVector(t.features);
    const featSim = cosineSimilarity(seedVec, vec);
    const artistSim = t.artistId === seed.artistId ? 1 : 0;
    const albumSim = t.albumId && t.albumId === seed.albumId ? 1 : 0;
    const tGenres = new Set(t.genreTags ?? []);
    let genreOverlap = 0;
    if (seedGenre.size && tGenres.size) {
      for (const g of tGenres) if (seedGenre.has(g)) genreOverlap++;
      genreOverlap /= Math.max(seedGenre.size, tGenres.size);
    }
    const score =
      featSim * 0.55 +
      artistSim * 0.25 +
      albumSim * 0.1 +
      genreOverlap * 0.2;
    scored.push({ t, score });
  }
  scored.sort((a, b) => b.score - a.score || (hashString(a.t.id) - hashString(b.t.id)));
  return scored.slice(0, size).map((s) => s.t);
}

// ---------------------------------------------------------------------------
// Daily mixes / made-for-you / discover
// ---------------------------------------------------------------------------

export type TasteProfile = Array<{ genre: string; weight: number }>;

/**
 * Daily Mix: seed from the user's top genres (taste profile + recent plays),
 * pick tracks matching those genres, interleaved with a couple of discovery
 * picks from adjacent genres. Deterministic per (userId, mixNumber, week).
 */
export function buildDailyMix<T extends TrackCandidate>(
  pool: T[],
  opts: {
    taste: TasteProfile;
    recentGenreCounts: Map<string, number>;
    mixNumber: number; // 1..6
    weekSeed: number;
    size?: number;
    excludeIds?: Set<string>;
  },
): T[] {
  const { taste, recentGenreCounts, mixNumber, weekSeed, size = 25, excludeIds = new Set() } = opts;
  const rng = mulberry(weekSeed * 31 + mixNumber);

  // genre affinity = taste weights blended with recent play counts
  const affinity = new Map<string, number>();
  const totalRecent = [...recentGenreCounts.values()].reduce((a, b) => a + b, 0) || 1;
  for (const t of taste) {
    affinity.set(t.genre, (affinity.get(t.genre) ?? 0) + t.weight * 0.5);
  }
  for (const [g, c] of recentGenreCounts) {
    affinity.set(g, (affinity.get(g) ?? 0) + (c / totalRecent) * 0.5);
  }
  // each mix leans on a different slice: mix N emphasizes genre rank N%3
  const ranked = [...affinity.entries()].sort((a, b) => b[1] - a[1]);
  const preferred = ranked.length ? ranked.slice((mixNumber - 1) % 3, (mixNumber - 1) % 3 + 4).map(([g]) => g) : [];
  const discoveryGenres = ranked.slice(4, 8).map(([g]) => g);

  const candidates = pool.filter((t) => !excludeIds.has(t.id));
  const matched = candidates.filter((t) => (t.genreTags ?? []).some((g) => preferred.includes(g)));
  const discovery = candidates.filter(
    (t) => !matched.includes(t) && (t.genreTags ?? []).some((g) => discoveryGenres.includes(g)),
  );

  const picked: T[] = [];
  const usedIds = new Set<string>();
  // interleave: 3 matched, 1 discovery
  let mi = 0;
  let di = 0;
  const shuffledMatched = shuffleSeeded(matched, rng);
  const shuffledDiscovery = shuffleSeeded(discovery, rng);
  while (picked.length < size && (mi < shuffledMatched.length || di < shuffledDiscovery.length)) {
    for (let k = 0; k < 3 && mi < shuffledMatched.length; k++) {
      const t = shuffledMatched[mi++];
      if (!usedIds.has(t.id)) {
        usedIds.add(t.id);
        picked.push(t);
      }
    }
    if (picked.length < size && di < shuffledDiscovery.length) {
      const t = shuffledDiscovery[di++];
      if (!usedIds.has(t.id)) {
        usedIds.add(t.id);
        picked.push(t);
      }
    }
  }
  // top up with any remaining pool
  if (picked.length < size) {
    for (const t of shuffleSeeded(candidates.filter((c) => !usedIds.has(c.id)), rng)) {
      if (picked.length >= size) break;
      picked.push(t);
      usedIds.add(t.id);
    }
  }
  return picked.slice(0, size);
}

/** Made For You: CF neighbors of the user's most-completed recent tracks,
 * blended with taste-profile genres. */
export function buildMadeForYou<T extends TrackCandidate>(
  recentCompleted: string[], // track ids, most recent first
  sim: Map<string, Map<string, number>>,
  pool: T[],
  opts: { taste?: TasteProfile; size?: number; excludeIds?: Set<string> } = {},
): T[] {
  const { taste = [], size = 25, excludeIds = new Set() } = opts;
  const poolById = new Map(pool.map((t) => [t.id, t]));
  const scores = new Map<string, number>();
  const weightByRecency = [1, 0.8, 0.65, 0.5, 0.4, 0.3, 0.25, 0.2];
  recentCompleted.slice(0, 8).forEach((id, i) => {
    const w = weightByRecency[i] ?? 0.1;
    const neighbors = similarTo(sim, id, 10, excludeIds);
    for (const n of neighbors) {
      scores.set(n.trackId, (scores.get(n.trackId) ?? 0) + n.score * w);
    }
  });
  // genre affinity boost
  const genreWeight = new Map(taste.map((t) => [t.genre, t.weight]));
  for (const t of pool) {
    if (excludeIds.has(t.id)) continue;
    const boost = (t.genreTags ?? []).reduce((s, g) => s + (genreWeight.get(g) ?? 0), 0) * 0.05;
    if (boost > 0) scores.set(t.id, (scores.get(t.id) ?? 0) + boost);
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, size)
    .map(([id]) => poolById.get(id))
    .filter((t): t is T => !!t);
}

/** Enhance a playlist: inject 1 recommended track per 3 existing tracks. */
export function enhancePlaylist(
  playlistTrackIds: string[],
  recommendations: TrackCandidate[],
  excludeIds: Set<string>,
): Array<{ trackId: string; recommended: true }> {
  const injected: Array<{ trackId: string; recommended: true }> = [];
  const used = new Set(excludeIds);
  for (const t of recommendations) {
    if (injected.length >= Math.floor(playlistTrackIds.length / 3)) break;
    if (used.has(t.id)) continue;
    used.add(t.id);
    injected.push({ trackId: t.id, recommended: true });
  }
  return injected;
}

// ---------------------------------------------------------------------------
// Auto-queue: similar tracks when the queue empties
// ---------------------------------------------------------------------------

export function autoQueueFor<T extends TrackCandidate>(
  lastPlayedIds: string[],
  sim: Map<string, Map<string, number>>,
  poolById: Map<string, T>,
  size = 10,
): T[] {
  const scores = new Map<string, number>();
  for (const id of lastPlayedIds.slice(-5)) {
    for (const n of similarTo(sim, id, size)) {
      if (!poolById.has(n.trackId)) continue;
      scores.set(n.trackId, (scores.get(n.trackId) ?? 0) + n.score);
    }
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, size)
    .map(([id]) => poolById.get(id)!)
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleSeeded<T>(items: T[], rng: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Weekly rotation seed — Daily Mixes regenerate every Monday. */
export function weekSeed(now = new Date()): number {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  return Math.floor(d.getTime() / 86400000);
}