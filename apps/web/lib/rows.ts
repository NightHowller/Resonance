/**
 * Server-side row builders — turn Prisma catalog rows into the plain objects
 * the client components (TrackList, cards, player) consume. Kept serializable
 * (no Dates, no Prisma classes) so they cross the server→client boundary.
 */

import { prisma } from "./db";
import { resolveTrackStream } from "./streams";

export type Quality = "high" | "medium" | "low";

export function qualityFor(qualityWifi: string | undefined | null): Quality {
  return qualityWifi === "HIGH" ? "high" : qualityWifi === "MEDIUM" ? "medium" : "low";
}

/** Common include for track queries (artist + album + READY sources). */
export const trackInclude = {
  artist: { select: { id: true, name: true } },
  album: { select: { id: true, title: true, coverUrl: true } },
  sources: { where: { status: "READY" }, orderBy: { tier: "asc" } },
} as const;

export type TrackRowInput = {
  id: string;
  title: string;
  explicit: boolean;
  durationMs: number;
  unavailableReason: string | null;
  audioFeatures: unknown;
  artist: { id: string; name: string };
  album: { id: string; title: string; coverUrl: string | null } | null;
  sources: Array<{
    tier: string;
    status: string;
    hlsKey: string | null;
    previewUrl: string | null;
    durationMs: number | null;
  }>;
};

export function replayGainOf(t: { audioFeatures: unknown }): number | undefined {
  const f = t.audioFeatures as { replayGainTrack?: number } | null;
  return f?.replayGainTrack ?? undefined;
}

/** TrackList row shape (components/library/track-list.tsx). */
export function toTrackRow(t: TrackRowInput, liked: boolean, quality: Quality = "high") {
  const stream = resolveTrackStream(t, quality);
  return {
    id: t.id,
    title: t.title,
    artistId: t.artist.id,
    artistName: t.artist.name,
    albumId: t.album?.id ?? null,
    albumTitle: t.album?.title ?? null,
    artworkUrl: t.album?.coverUrl ?? null,
    durationMs: stream.durationMs || t.durationMs,
    explicit: t.explicit,
    liked,
    playable: stream.kind !== "unavailable",
    unavailableReason: t.unavailableReason ?? stream.reason,
    stream: {
      kind: stream.kind,
      url: stream.url,
      waveformUrl: stream.waveformUrl,
      reason: stream.reason,
    },
    replayGainDb: replayGainOf(t),
  };
}

/** PlayableItem shape (components/player/player-provider.tsx). */
export function toPlayableItem(t: TrackRowInput, quality: Quality = "high") {
  const stream = resolveTrackStream(t, quality);
  return {
    id: `track${t.id}`,
    kind: "track" as const,
    refId: t.id,
    title: t.title,
    subtitle: t.artist.name,
    artworkUrl: t.album?.coverUrl ?? null,
    albumId: t.album?.id ?? null,
    albumTitle: t.album?.title ?? undefined,
    durationMs: stream.durationMs || t.durationMs,
    stream: {
      kind: stream.kind,
      url: stream.url,
      waveformUrl: stream.waveformUrl,
      reason: stream.reason,
    },
    replayGainDb: replayGainOf(t),
  };
}

export type EpisodeRowInput = {
  id: string;
  title: string;
  durationMs: number;
  audioKey: string | null;
  show: { id: string; title: string; imageUrl: string | null };
};

/** Episode → playable queue item (speed control enabled). */
export function episodeToPlayable(ep: EpisodeRowInput, minioBase: string) {
  return {
    id: `episode${ep.id}`,
    kind: "episode" as const,
    refId: ep.id,
    title: ep.title,
    subtitle: ep.show.title,
    artworkUrl: ep.show.imageUrl,
    durationMs: ep.durationMs,
    speedEnabled: true,
    stream: {
      kind: ep.audioKey ? ("hls" as const) : ("unavailable" as const),
      url: ep.audioKey ? `${minioBase}/${ep.audioKey}/master.m3u8` : null,
      waveformUrl: null,
      reason: ep.audioKey ? null : "Audio not available",
    },
  };
}

/** Which of the given tracks the user has liked. */
export async function likedTrackSet(userId: string, trackIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(trackIds)].filter(Boolean);
  if (ids.length === 0) return new Set();
  const rows = await prisma.likedTrack.findMany({
    where: { userId, trackId: { in: ids } },
    select: { trackId: true },
  });
  return new Set(rows.map((r) => r.trackId));
}

/** Greeting by time of day (used on Home). */
export function greetingFor(hour: number): string {
  if (hour < 5) return "Good night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}