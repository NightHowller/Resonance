/**
 * Unit tests for the pure recommender functions (item-item CF + feature
 * similarity radio + daily mixes). DB wiring lives in reco-service.ts.
 */
import { describe, it, expect } from "vitest";
import {
  featuresToVector,
  buildItemSimilarity,
  similarTo,
  buildRadio,
  buildDailyMix,
  buildMadeForYou,
  autoQueueFor,
  weekSeed,
  type TrackCandidate,
} from "./recommender";

const BASE = 1_000_000; // arbitrary epoch-ms baseline

describe("featuresToVector", () => {
  it("imputes neutral 0.5 for missing features", () => {
    expect(featuresToVector({})).toEqual([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
  });

  it("normalizes tempo across 60..190 BPM and clamps", () => {
    expect(featuresToVector({ tempo: 60 })[0]).toBe(0);
    expect(featuresToVector({ tempo: 125 })[0]).toBeCloseTo(0.5);
    expect(featuresToVector({ tempo: 190 })[0]).toBe(1);
    expect(featuresToVector({ tempo: 250 })[0]).toBe(1); // clamped high
    expect(featuresToVector({ tempo: 10 })[0]).toBe(0); // clamped low
  });

  it("normalizes loudness across -40..0 dB", () => {
    expect(featuresToVector({ loudness: -40 })[5]).toBe(0);
    expect(featuresToVector({ loudness: -20 })[5]).toBeCloseTo(0.5);
    expect(featuresToVector({ loudness: 0 })[5]).toBe(1);
  });

  it("uses the fallback for missing features, real values win", () => {
    expect(featuresToVector({}, { energy: 0.8 })[1]).toBe(0.8);
    expect(featuresToVector({ energy: 0.2 }, { energy: 0.8 })[1]).toBe(0.2);
  });
});

describe("buildItemSimilarity", () => {
  it("pairs co-played completed tracks and drops weak pairs", () => {
    const sim = buildItemSimilarity([
      { userId: "u1", trackId: "t1", completed: true, playedAt: BASE },
      { userId: "u1", trackId: "t2", completed: true, playedAt: BASE + 1000 },
      { userId: "u1", trackId: "t3", completed: false, playedAt: BASE + 2000 },
    ]);
    // both completed → weight 2; each played once → value = 2 / sqrt(1*1)
    expect(sim.get("t1")?.get("t2")).toBe(2);
    // single co-occurrence (weight 1) is below the default minCooccurrence of 2
    expect(sim.get("t1")?.has("t3")).toBe(false);
    // t2's only pair was the weak one → its row is dropped entirely
    expect(sim.has("t2")).toBe(false);
  });

  it("respects the sliding window", () => {
    const sim = buildItemSimilarity([
      { userId: "u1", trackId: "t1", completed: true, playedAt: BASE },
      { userId: "u1", trackId: "t2", completed: true, playedAt: BASE + 1 },
      { userId: "u1", trackId: "t3", completed: true, playedAt: BASE + 2 },
    ], { windowSize: 2, minCooccurrence: 1 });
    expect(sim.get("t1")?.has("t2")).toBe(true);
    expect(sim.get("t2")?.has("t3")).toBe(true);
    expect(sim.get("t1")?.has("t3")).toBe(false); // t1/t3 are 2 plays apart — outside a window of 2
  });

  it("keeps users independent", () => {
    const sim = buildItemSimilarity([
      { userId: "u1", trackId: "t1", completed: true, playedAt: BASE },
      { userId: "u1", trackId: "t2", completed: true, playedAt: BASE + 1 },
      { userId: "u2", trackId: "t3", completed: true, playedAt: BASE + 2 },
      { userId: "u2", trackId: "t4", completed: true, playedAt: BASE + 3 },
    ], { minCooccurrence: 1 });
    expect(sim.get("t1")?.has("t2")).toBe(true);
    expect(sim.get("t3")?.has("t4")).toBe(true);
    expect(sim.get("t1")?.has("t3")).toBe(false);
  });
});

describe("similarTo", () => {
  const sim = new Map([
    ["t1", new Map([["t2", 3], ["t3", 1]])],
  ]);

  it("returns neighbors sorted by score, honoring the limit", () => {
    expect(similarTo(sim, "t1", 10)).toEqual([
      { trackId: "t2", score: 3 },
      { trackId: "t3", score: 1 },
    ]);
    expect(similarTo(sim, "t1", 1)).toEqual([{ trackId: "t2", score: 3 }]);
  });

  it("applies exclusions and handles unknown ids", () => {
    expect(similarTo(sim, "t1", 10, new Set(["t2"]))).toEqual([{ trackId: "t3", score: 1 }]);
    expect(similarTo(sim, "nope")).toEqual([]);
  });
});

describe("buildRadio", () => {
  const seed: TrackCandidate = {
    id: "s1", title: "A", artistId: "art1", albumId: "al1", features: {}, genreTags: ["rock"],
  };
  const pool: TrackCandidate[] = [
    { id: "p1", title: "B", artistId: "art1", albumId: "al1", features: {}, genreTags: ["rock"] },
    { id: "p2", title: "C", artistId: "art2", albumId: "al2", features: {}, genreTags: ["rock"] },
    { id: "p3", title: "D", artistId: "art3", albumId: "al3", features: {}, genreTags: [] },
  ];

  it("ranks same-artist first, then same-genre, then unrelated", () => {
    const out = buildRadio(seed, pool);
    expect(out.map((t) => t.id)).toEqual(["p1", "p2", "p3"]);
  });

  it("caps at size and excludes the seed itself", () => {
    const out = buildRadio(seed, [seed, ...pool], { size: 2 });
    expect(out).toHaveLength(2);
    expect(out.map((t) => t.id)).toEqual(["p1", "p2"]);
  });

  it("is deterministic", () => {
    expect(buildRadio(seed, pool).map((t) => t.id)).toEqual(buildRadio(seed, pool).map((t) => t.id));
  });
});

describe("buildDailyMix", () => {
  const mk = (id: string, genre: string): TrackCandidate => ({
    id, title: id, artistId: `a-${id}`, albumId: null, features: {}, genreTags: [genre],
  });
  const pool = [
    mk("m1", "rock"), mk("m2", "rock"), mk("m3", "jazz"),
    mk("d1", "electronic"), mk("d2", "electronic"), mk("d3", "classical"), mk("x1", "rock"),
  ];

  it("returns at most `size` unique tracks, honoring excludes", () => {
    const out = buildDailyMix(pool, {
      taste: [{ genre: "rock", weight: 1 }],
      recentGenreCounts: new Map([["rock", 3]]),
      mixNumber: 1,
      weekSeed: 12345,
      size: 4,
      excludeIds: new Set(["x1"]),
    });
    expect(out).toHaveLength(4);
    expect(new Set(out.map((t) => t.id)).size).toBe(4);
    expect(out.some((t) => t.id === "x1")).toBe(false);
  });

  it("is deterministic for the same week seed", () => {
    const opts = {
      taste: [{ genre: "rock", weight: 1 }],
      recentGenreCounts: new Map<string, number>([["jazz", 2]]),
      mixNumber: 2,
      weekSeed: 777,
      size: 5,
    };
    const a = buildDailyMix(pool, { ...opts }).map((t) => t.id);
    const b = buildDailyMix(pool, { ...opts }).map((t) => t.id);
    expect(a).toEqual(b);
  });
});

describe("buildMadeForYou", () => {
  it("ranks CF neighbors of recent completions first", () => {
    const sim = new Map([["t1", new Map([["t2", 2]])]]);
    const pool: TrackCandidate[] = [
      { id: "t2", title: "B", artistId: "a", albumId: null, features: {} },
      { id: "t3", title: "C", artistId: "b", albumId: null, features: {} },
    ];
    const out = buildMadeForYou(["t1"], sim, pool);
    expect(out.map((t) => t.id)).toEqual(["t2"]);
  });

  it("blends taste-profile genre boosts", () => {
    const sim = new Map([["t1", new Map([["t2", 2]])]]);
    const pool: TrackCandidate[] = [
      { id: "t2", title: "B", artistId: "a", albumId: null, features: {}, genreTags: [] },
      { id: "t3", title: "C", artistId: "b", albumId: null, features: {}, genreTags: ["jazz"] },
    ];
    const out = buildMadeForYou(["t1"], sim, pool, { taste: [{ genre: "jazz", weight: 2 }] });
    // t2 scores 2 from CF; t3 scores 2 * 0.05 genre boost
    expect(out.map((t) => t.id)).toEqual(["t2", "t3"]);
  });

  it("defaults taste to empty and respects excludeIds", () => {
    const sim = new Map([["t1", new Map([["t2", 2], ["t3", 1]])]]);
    const pool: TrackCandidate[] = [
      { id: "t2", title: "B", artistId: "a", albumId: null, features: {} },
      { id: "t3", title: "C", artistId: "b", albumId: null, features: {} },
    ];
    const out = buildMadeForYou(["t1"], sim, pool, { excludeIds: new Set(["t3"]) });
    expect(out.map((t) => t.id)).toEqual(["t2"]);
  });
});

describe("autoQueueFor", () => {
  it("queues CF neighbors of the last played ids, capped by size", () => {
    const sim = new Map([
      ["t1", new Map([["t2", 2], ["t3", 1]])],
      ["t9", new Map([["t4", 5]])],
    ]);
    const poolById = new Map([
      ["t2", { id: "t2", title: "B", artistId: "a", albumId: null, features: {} } as TrackCandidate],
      ["t3", { id: "t3", title: "C", artistId: "b", albumId: null, features: {} } as TrackCandidate],
      ["t4", { id: "t4", title: "D", artistId: "c", albumId: null, features: {} } as TrackCandidate],
    ]);
    const out = autoQueueFor(["t1", "t9"], sim, poolById, 3);
    expect(out.map((t) => t.id)).toEqual(["t4", "t2", "t3"]); // by score: 5, 2, 1
  });

  it("skips ids missing from the pool", () => {
    const sim = new Map([["t1", new Map([["ghost", 1]])]]);
    const poolById = new Map<string, TrackCandidate>();
    const out = autoQueueFor(["t1"], sim, poolById, 5);
    expect(out).toEqual([]);
  });
});

describe("weekSeed", () => {
  it("anchors to the Monday of the ISO week (UTC)", () => {
    // 2026-12-10 is a Thursday; that week's Monday is 2026-12-07
    const thu = weekSeed(new Date(Date.UTC(2026, 11, 10)));
    expect(thu).toBe(Math.floor(Date.UTC(2026, 11, 7) / 86400000));
    expect(weekSeed(new Date(Date.UTC(2026, 11, 13)))).toBe(thu); // Sunday — same week
    expect(weekSeed(new Date(Date.UTC(2026, 11, 14)))).toBe(thu + 7); // next Monday — seeds are day numbers
  });
});