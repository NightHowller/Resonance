/** Shared constants — genres, EQ presets, quality tiers. */

export const GENRES = [
  "lofi", "ambient", "electronic", "house", "techno", "jazz", "soul", "funk",
  "hip-hop", "r-and-b", "pop", "indie", "rock", "alternative", "metal", "classical",
  "instrumental", "chillhop", "synthwave", "dnb", "reggae", "blues", "country",
  "folk", "afrobeat", "latin", "k-pop", "j-pop", "drill", "trap", "garage", "idm",
] as const;

export type Genre = (typeof GENRES)[number];

export const EQ_PRESETS: Record<string, number[]> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bassBoost: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  vocal: [-2, 0, 2, 4, 5, 4, 2, 0, -1, -2],
  rock: [4, 3, 1, -1, -1, 1, 3, 4, 4, 3],
  jazz: [3, 2, 1, 2, -1, -1, 1, 2, 3, 4],
  electronic: [5, 4, 1, 0, -2, 0, 1, 3, 4, 5],
  podcast: [-1, 0, 2, 4, 5, 4, 2, 1, 0, -1],
};

export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const QUALITY_BITRATES: Record<string, number> = {
  high: 320,
  medium: 128,
  low: 64,
};

export const HLS_LADDER_DEFAULT = [64, 128, 256, 320];

export function hlsLadder(): number[] {
  const raw = process.env.HLS_LADDER;
  if (!raw) return [...HLS_LADDER_DEFAULT];
  const parsed = raw
    .split(",")
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  return parsed.length ? parsed : [...HLS_LADDER_DEFAULT];
}

/** Sleep timer options (minutes). 0 = end of track. */
export const SLEEP_TIMER_OPTIONS = [0, 5, 10, 15, 30, 45, 60] as const;

/** Podcast speed options. */
export const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

/** Skip-intro options (seconds). */
export const SKIP_OPTIONS = [30, 45, 60] as const;

export const APP_NAME = "Resonance";