import { z } from "zod";

/**
 * Zod input schemas for every API surface. Route handlers validate with these
 * and return typed Result objects.
 */

export const idParams = z.object({ id: z.string().min(1).max(64) });

export const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const searchQuery = z.object({
  q: z.string().min(1).max(200),
  type: z
    .enum(["all", "tracks", "albums", "artists", "playlists", "shows", "episodes"])
    .default("all"),
  limit: z.coerce.number().int().min(1).max(50).default(8),
});

export const createPlaylist = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  isPublic: z.boolean().default(true),
  isCollaborative: z.boolean().default(false),
  folderId: z.string().optional(),
});

export const updatePlaylist = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).nullable().optional(),
  isPublic: z.boolean().optional(),
  isCollaborative: z.boolean().optional(),
  commentsEnabled: z.boolean().optional(),
  enhanced: z.boolean().optional(),
  coverUrl: z.string().url().nullable().optional(),
});

export const reorderPlaylist = z.object({
  /** Ordered list of playlistTrack ids in their new order. */
  trackIds: z.array(z.string()).min(1).max(5000),
});

export const addTracksToPlaylist = z.object({
  trackIds: z.array(z.string().min(1)).min(1).max(500),
  episodeIds: z.array(z.string().min(1)).min(1).max(500).optional(),
  position: z.number().int().min(0).optional(),
});

export const likeToggle = z.object({
  entityType: z.enum(["track", "album", "playlist"]),
  entityId: z.string().min(1),
});

export const followToggle = z.object({
  entityType: z.enum(["artist", "user"]),
  entityId: z.string().min(1),
});

export const playbackSync = z.object({
  deviceId: z.string().min(1).max(64),
  trackId: z.string().nullable().optional(),
  episodeId: z.string().nullable().optional(),
  positionMs: z.number().int().min(0).default(0),
  isPlaying: z.boolean().default(false),
  contextUri: z.string().max(200).nullable().optional(),
  contextId: z.string().max(64).nullable().optional(),
  contextType: z.string().max(40).nullable().optional(),
  shuffle: z.boolean().optional(),
  shuffleMode: z.enum(["OFF", "CLASSIC", "SMART"]).optional(),
  repeat: z.enum(["OFF", "ALL", "ONE"]).optional(),
  speed: z.number().min(0.5).max(2).optional(),
});

export const playEventsBatch = z.object({
  events: z
    .array(
      z.object({
        trackId: z.string().nullable().optional(),
        episodeId: z.string().nullable().optional(),
        contextUri: z.string().max(200).nullable().optional(),
        completed: z.boolean().default(false),
        skipped: z.boolean().default(false),
        deviceType: z.string().max(20).nullable().optional(),
        playedAt: z.string().datetime().optional(),
      }),
    )
    .min(1)
    .max(200),
});

export const downloadRequest = z.object({
  entityType: z.enum(["TRACK", "ALBUM", "PLAYLIST", "EPISODE"]),
  entityId: z.string().min(1),
});

export const importRequest = z.object({
  type: z.enum(["CSV", "PLAYLIST_URL", "TEXT_LIST", "SPOTIFY_EXPORT"]),
  source: z.string().min(1).max(500_000),
  playlistId: z.string().optional(),
});

export const partyCreate = z.object({
  name: z.string().min(1).max(80),
  isPublic: z.boolean().default(false),
});

export const partyJoin = z.object({ code: z.string().length(6) });

export const partyVote = z.object({ trackId: z.string().min(1) });

export const eqUpdate = z.object({
  preset: z.string().max(20),
  gains: z.array(z.number().min(-12).max(12)).length(10),
});

export const settingsUpdate = z.object({
  theme: z.enum(["dark", "light", "oled", "system"]).optional(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  qualityWifi: z.enum(["HIGH", "MEDIUM", "LOW"]).optional(),
  qualityCellular: z.enum(["HIGH", "MEDIUM", "LOW"]).optional(),
  qualityOffline: z.enum(["HIGH", "MEDIUM", "LOW"]).optional(),
  storageCapMb: z.number().int().min(128).max(102400).optional(),
  crossfadeSecs: z.number().int().min(0).max(12).optional(),
  gapless: z.boolean().optional(),
  normalize: z.boolean().optional(),
  explicitFilter: z.boolean().optional(),
  privateSession: z.boolean().optional(),
});

export const tasteUpdate = z.object({
  taste: z.array(z.object({ genre: z.string().min(1).max(40), weight: z.number().min(0).max(1) })).max(64),
});

export const commentCreate = z.object({ text: z.string().min(1).max(2000) });

export const registerSchema = z.object({
  name: z.string().min(1).max(80),
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

export const onboardingSchema = z.object({
  artistNames: z.array(z.string().min(1).max(80)).min(3).max(10),
});

export type SearchQueryInput = z.infer<typeof searchQuery>;
export type CreatePlaylistInput = z.infer<typeof createPlaylist>;
export type PlaybackSyncInput = z.infer<typeof playbackSync>;
export type PlayEventsBatchInput = z.infer<typeof playEventsBatch>;
export type DownloadRequestInput = z.infer<typeof downloadRequest>;
export type ImportRequestInput = z.infer<typeof importRequest>;