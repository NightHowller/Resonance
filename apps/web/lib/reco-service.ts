/**
 * Recommender service — DB fetching + caching around the pure functions in
 * lib/recommender.ts. Similarity matrices are cached in Redis (24h TTL) and
 * recomputed lazily; play events are sampled to keep matrices bounded.
 */

import { prisma } from "./db";
import { redis } from "./redis";
import {
  buildItemSimilarity,
  buildRadio,
  buildDailyMix,
  buildMadeForYou,
  similarTo,
  autoQueueFor,
  weekSeed,
  featuresToVector,
  type PlaySample,
  type TrackCandidate,
  type FeatureVector,
  type TasteProfile,
} from "./recommender";
import { cosineSimilarity } from "@resonance/shared";
import { resolveTrackStream } from "./streams";

const SIM_CACHE_KEY = "reco:sim:v1";
const SIM_CACHE_TTL = 60 * 60 * 24;

type SimMatrix = Array<[string, Array<[string, number]> | null]>;

/** Serialize Map<string, Map<string, number>> for Redis. */
function serializeSim(sim: Map<string, Map<string, number>>): SimMatrix {
  return [...sim.entries()].map(([k, v]) => [k, [...v.entries()]]);
}

function deserializeSim(raw: SimMatrix): Map<string, Map<string, number>> {
  const m = new Map<string, Map<string, number>>();
  for (const [k, v] of raw) {
    if (!v) continue;
    m.set(k, new Map(v));
  }
  return m;
}

export async function getSimilarityMatrix(): Promise<Map<string, Map<string, number>>> {
  try {
    const cached = await redis.get(SIM_CACHE_KEY);
    if (cached) return deserializeSim(JSON.parse(cached) as SimMatrix);
  } catch { /* redis down — recompute */ }

  // sample recent play events (bounded for matrix size)
  const events = await prisma.playEvent.findMany({
    where: { trackId: { not: null } },
    orderBy: { playedAt: "desc" },
    take: 40000,
    select: { userId: true, trackId: true, completed: true, playedAt: true },
  });
  const samples: PlaySample[] = events
    .filter((e) => e.trackId)
    .map((e) => ({
      userId: e.userId,
      trackId: e.trackId!,
      completed: e.completed,
      playedAt: e.playedAt.getTime(),
    }));
  const sim = buildItemSimilarity(samples);
  try {
    await redis.set(SIM_CACHE_KEY, JSON.stringify(serializeSim(sim)), "EX", SIM_CACHE_TTL);
  } catch { /* non-fatal */ }
  return sim;
}

export async function invalidateSimCache(): Promise<void> {
  try { await redis.del(SIM_CACHE_KEY); } catch { /* non-fatal */ }
}

export type CatalogTrack = TrackCandidate & {
  durationMs: number;
  artworkUrl: string | null;
  albumTitle: string | null;
  artistName: string;
  explicit: boolean;
  /** resolved playback info (filled by loadCatalog — no N+1) */
  playable: boolean;
  streamUrl: string | null;
  waveformUrl: string | null;
  streamReason: string | null;
  replayGainDb: number | null;
};

/** Load the playable catalog as recommender candidates (genre tags + streams). */
export async function loadCatalog(): Promise<CatalogTrack[]> {
  const tracks = await prisma.track.findMany({
    where: { sources: { some: { status: "READY" } } },
    include: {
      artist: { select: { name: true } },
      album: { select: { title: true, coverUrl: true } },
      genres: { select: { genre: { select: { name: true } } } },
      sources: { where: { status: "READY" }, orderBy: { tier: "asc" } },
    },
    take: 2000,
  });
  return tracks.map((t) => {
    const stream = resolveTrackStream(t, "high");
    return {
      id: t.id,
      title: t.title,
      artistId: t.artistId,
      albumId: t.albumId,
      features: (t.audioFeatures as FeatureVector | null) ?? {},
      genreTags: t.genres.map((g) => g.genre.name),
      durationMs: t.durationMs,
      artworkUrl: t.album?.coverUrl ?? null,
      albumTitle: t.album?.title ?? null,
      artistName: t.artist.name,
      explicit: t.explicit,
      playable: stream.kind !== "unavailable",
      streamUrl: stream.url,
      waveformUrl: stream.waveformUrl,
      streamReason: stream.reason,
      replayGainDb: (t.audioFeatures as { replayGainTrack?: number } | null)?.replayGainTrack ?? null,
    };
  });
}

export async function getUserTaste(userId: string): Promise<TasteProfile> {
  const profile = await prisma.profile.findUnique({ where: { userId }, select: { taste: true } });
  const taste = profile?.taste as TasteProfile | null;
  return Array.isArray(taste) ? taste : [];
}

export async function getRecentGenreCounts(userId: string, days = 30): Promise<Map<string, number>> {
  const since = new Date(Date.now() - days * 86400000);
  const events = await prisma.playEvent.findMany({
    where: { userId, playedAt: { gte: since }, trackId: { not: null } },
    select: { track: { select: { genres: { select: { genre: { select: { name: true } } } } } } },
    take: 2000,
  });
  const counts = new Map<string, number>();
  for (const e of events) {
    for (const g of e.track?.genres ?? []) {
      counts.set(g.genre.name, (counts.get(g.genre.name) ?? 0) + 1);
    }
  }
  return counts;
}

/** Home feed: Jump Back In + Made For You + Daily Mixes + Release Radar + Discover Weekly. */
export async function buildHomeFeed(userId: string) {
  const [catalog, sim, taste, recentGenres] = await Promise.all([
    loadCatalog(),
    getSimilarityMatrix(),
    getUserTaste(userId),
    getRecentGenreCounts(userId),
  ]);

  const poolById = new Map(catalog.map((t) => [t.id, t]));

  // Jump Back In: recently played (completed preferred), deduped
  const recentEvents = await prisma.playEvent.findMany({
    where: { userId, trackId: { not: null } },
    orderBy: { playedAt: "desc" },
    take: 60,
    include: {
      track: {
        include: {
          artist: { select: { name: true } },
          album: { select: { title: true, coverUrl: true } },
          sources: { where: { status: "READY" }, orderBy: { tier: "asc" } },
        },
      },
    },
  });
  const seen = new Set<string>();
  const jumpBackIn: CatalogTrack[] = [];
  for (const e of recentEvents) {
    if (!e.track || seen.has(e.track.id)) continue;
    seen.add(e.track.id);
    const stream = resolveTrackStream(e.track, "high");
    jumpBackIn.push({
      id: e.track.id,
      title: e.track.title,
      artistId: e.track.artistId,
      albumId: e.track.albumId,
      features: (e.track.audioFeatures as FeatureVector | null) ?? {},
      durationMs: e.track.durationMs,
      artworkUrl: e.track.album?.coverUrl ?? null,
      albumTitle: e.track.album?.title ?? null,
      artistName: e.track.artist.name,
      explicit: e.track.explicit,
      playable: stream.kind !== "unavailable",
      streamUrl: stream.url,
      waveformUrl: stream.waveformUrl,
      streamReason: stream.reason,
      replayGainDb: (e.track.audioFeatures as { replayGainTrack?: number } | null)?.replayGainTrack ?? null,
    });
    if (jumpBackIn.length >= 12) break;
  }

  // Made For You: CF over recently completed tracks
  const completedIds = recentEvents.filter((e) => e.completed && e.trackId).map((e) => e.trackId!) as string[];
  const madeForYou = buildMadeForYou(completedIds, sim, catalog, {
    taste,
    size: 12,
    excludeIds: new Set(jumpBackIn.map((t) => t.id)),
  });

  // Daily Mixes 1–6 (weekly rotation)
  const ws = weekSeed();
  const dailyMixes: CatalogTrack[][] = [];
  for (let mix = 1; mix <= 6; mix++) {
    const picks = buildDailyMix(catalog, {
      taste,
      recentGenreCounts: recentGenres,
      mixNumber: mix,
      weekSeed: ws,
      size: 15,
      excludeIds: new Set([...jumpBackIn.map((t) => t.id), ...madeForYou.map((t) => t.id)]),
    });
    dailyMixes.push(picks);
  }

  // Release Radar: newest tracks the user hasn't played
  const playedIds = new Set(
    (await prisma.playEvent.findMany({ where: { userId }, select: { trackId: true }, take: 5000 }))
      .map((e) => e.trackId)
      .filter(Boolean) as string[],
  );
  const releaseRadar = catalog
    .filter((t) => !playedIds.has(t.id))
    .sort((a, b) => (b.id > a.id ? 1 : -1)) // stable-ish; real radar uses releaseDate
    .slice(0, 10);

  // Discover Weekly: taste genres the user under-explores
  const tasteGenres = new Set(taste.map((t) => t.genre));
  const discovered = new Set<string>();
  const discoverWeekly: CatalogTrack[] = [];
  for (const t of catalog) {
    if (playedIds.has(t.id) || discovered.has(t.id)) continue;
    if ((t.genreTags ?? []).some((g) => tasteGenres.has(g))) {
      discovered.add(t.id);
      discoverWeekly.push(t);
    }
    if (discoverWeekly.length >= 10) break;
  }

  return { jumpBackIn, madeForYou, dailyMixes, releaseRadar, discoverWeekly };
}

/** Track radio station (50 tracks) — audio-feature + metadata similarity. */
export async function buildRadioStation(seedTrackId: string, size = 50): Promise<CatalogTrack[]> {
  const [catalog, played] = await Promise.all([
    loadCatalog(),
    prisma.playEvent.findMany({ where: { trackId: { not: null } }, select: { trackId: true }, take: 20000 }),
  ]);
  const seed = catalog.find((t) => t.id === seedTrackId);
  if (!seed) return [];
  const exclude = new Set(played.map((e) => e.trackId).filter(Boolean) as string[]);
  exclude.delete(seedTrackId);
  return buildRadio(seed, catalog, { size, excludeIds: exclude });
}

/** Similar tracks for a track (auto-queue, "more by", sidebars). */
export async function getSimilarTracks(trackId: string, limit = 10): Promise<CatalogTrack[]> {
  const [catalog, sim] = await Promise.all([loadCatalog(), getSimilarityMatrix()]);
  const poolById = new Map(catalog.map((t) => [t.id, t]));
  const neighbors = similarTo(sim, trackId, limit);
  let out = neighbors.map((n) => poolById.get(n.trackId)).filter(Boolean) as CatalogTrack[];
  if (out.length < limit) {
    // top up with feature-similarity
    const seed = poolById.get(trackId);
    if (seed) {
      const seeded = buildRadio(seed, catalog, { size: limit + out.length, excludeIds: new Set([trackId, ...out.map((t) => t.id)]) });
      out = [...out, ...seeded].slice(0, limit);
    }
  }
  return out;
}

/** Auto-queue continuation for the player. */
export async function getAutoQueue(lastPlayedIds: string[], size = 10): Promise<CatalogTrack[]> {
  const [catalog, sim] = await Promise.all([loadCatalog(), getSimilarityMatrix()]);
  const poolById = new Map(catalog.map((t) => [t.id, t]));
  return autoQueueFor(lastPlayedIds, sim, poolById, size);
}

/** Enhance: recommended injections for a playlist. */
export async function getEnhancements(playlistTrackIds: string[], limit: number): Promise<string[]> {
  const [catalog, sim] = await Promise.all([loadCatalog(), getSimilarityMatrix()]);
  const exclude = new Set(playlistTrackIds);
  const scores = new Map<string, number>();
  for (const id of playlistTrackIds.slice(-10)) {
    for (const n of similarTo(sim, id, 5, exclude)) {
      scores.set(n.trackId, (scores.get(n.trackId) ?? 0) + n.score);
    }
  }
  // blend feature similarity for coverage
  const poolById = new Map(catalog.map((t) => [t.id, t]));
  for (const [id] of scores) {
    const t = poolById.get(id);
    if (t) scores.set(id, (scores.get(id) ?? 0) + cosineSimilarity(featuresToVector(t.features), featuresToVector({})) * 0.01);
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}