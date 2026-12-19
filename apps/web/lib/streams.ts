import { prisma } from "./db";

/**
 * Stream resolution — turns catalog rows into playable URLs.
 *
 * Priority per track:
 *   1. ARCHIVE source (full-length, HLS ladder from MinIO)
 *   2. IMPORT source (files the user owns, HLS ladder)
 *   3. DEEZER_PREVIEW (real 30s preview — legal fallback)
 *   4. unavailable (visible reason, never a silent break)
 */

export type ResolvedStream = {
  kind: "hls" | "preview" | "unavailable";
  url: string | null;
  waveformUrl: string | null;
  reason: string | null;
  durationMs: number;
  quality: "high" | "medium" | "low";
};

function minioUrl(key: string): string {
  const base = (process.env.MINIO_PUBLIC_URL ?? "http://localhost:9000").replace(/\/$/, "");
  const bucket = process.env.MINIO_BUCKET ?? "resonance-media";
  return `${base}/${bucket}/${key.replace(/^\//, "")}`;
}

export type TrackStreamInput = {
  id: string;
  durationMs: number;
  unavailableReason: string | null;
  sources: Array<{
    tier: string;
    status: string;
    hlsKey: string | null;
    previewUrl: string | null;
    durationMs: number | null;
  }>;
};

export function resolveTrackStream(
  track: TrackStreamInput,
  quality: "high" | "medium" | "low" = "high",
): ResolvedStream {
  const ready = track.sources.filter((s) => s.status === "READY");
  // sources arrive ordered by tier asc — YTMUSIC (preferred) sorts before ARCHIVE/IMPORT
  const full = ready.find((s) => s.tier === "YTMUSIC" || s.tier === "ARCHIVE" || s.tier === "IMPORT" || s.tier === "YTDLP");
  if (full?.hlsKey) {
    return {
      kind: "hls",
      url: minioUrl(`${full.hlsKey}/master.m3u8`),
      waveformUrl: minioUrl(`wave/${track.id}.png`),
      reason: null,
      durationMs: full.durationMs ?? track.durationMs,
      quality,
    };
  }
  const preview = ready.find((s) => s.tier === "DEEZER_PREVIEW" && s.previewUrl);
  if (preview?.previewUrl) {
    return {
      kind: "preview",
      url: preview.previewUrl,
      waveformUrl: null,
      reason: "Playing a 30-second preview — full audio is not available in any connected catalog.",
      durationMs: preview.durationMs ?? 30000,
      quality,
    };
  }
  return {
    kind: "unavailable",
    url: null,
    waveformUrl: null,
    reason:
      track.unavailableReason ??
      "No playable source yet. The ingestion queue will retry, or you can add the file yourself via Settings → Import.",
    durationMs: track.durationMs,
    quality,
  };
}

/** Resolve a track by id (single query, sources included). */
export async function getTrackStream(trackId: string, quality: "high" | "medium" | "low" = "high"): Promise<ResolvedStream> {
  const track = await prisma.track.findUnique({
    where: { id: trackId },
    include: { sources: { orderBy: { tier: "asc" } } },
  });
  if (!track) {
    return { kind: "unavailable", url: null, waveformUrl: null, reason: "Track not found", durationMs: 0, quality };
  }
  return resolveTrackStream(track, quality);
}

export async function getEpisodeStream(episodeId: string): Promise<ResolvedStream> {
  const ep = await prisma.episode.findUnique({ where: { id: episodeId } });
  if (!ep?.audioKey) {
    return { kind: "unavailable", url: null, waveformUrl: null, reason: "Episode audio not available", durationMs: ep?.durationMs ?? 0, quality: "high" };
  }
  return {
    kind: "hls",
    url: minioUrl(`${ep.audioKey}/master.m3u8`),
    waveformUrl: null,
    reason: null,
    durationMs: ep.durationMs,
    quality: "high",
  };
}

export { minioUrl };