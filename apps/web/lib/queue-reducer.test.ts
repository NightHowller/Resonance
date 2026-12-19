/**
 * Unit tests for the queue state machine and the shuffle algorithms.
 */
import { describe, it, expect } from "vitest";
import {
  queueReducer,
  initialQueueState,
  remainingCount,
  type QueueItem,
} from "./queue-reducer";
import { fisherYates, smartShuffle, buildShuffleOrder } from "./shuffle";
import { mulberry32 } from "@resonance/shared";

function mkItem(id: string): QueueItem {
  return {
    id: `track::${id}`,
    kind: "track",
    refId: id,
    title: `Track ${id}`,
    subtitle: "Some Artist",
    artworkUrl: null,
    durationMs: 180000,
  };
}

function loaded(ids: string[], startIndex = 0) {
  return queueReducer(initialQueueState, {
    type: "LOAD_CONTEXT",
    items: ids.map(mkItem),
    startIndex,
  });
}

describe("LOAD_CONTEXT", () => {
  it("places the start item first and marks what follows as up-next", () => {
    const s = loaded(["a", "b", "c"], 0);
    expect(s.currentIndex).toBe(0);
    expect(s.order).toEqual([0, 1, 2]);
    expect(s.orderPos).toBe(0);
    expect(s.items[0].upNext).toBe(false);
    expect(s.items[1].upNext).toBe(true);
    expect(s.items[2].upNext).toBe(true);
    expect(s.version).toBe(1);
  });

  it("rotates a non-zero start index to the front", () => {
    const s = loaded(["a", "b", "c"], 2);
    expect(s.order[0]).toBe(2);
    expect(s.currentIndex).toBe(2);
    expect(s.orderPos).toBe(0);
  });

  it("resets on an empty context", () => {
    const s = queueReducer(loaded(["a"]), { type: "LOAD_CONTEXT", items: [], startIndex: 0 });
    expect(s.items).toEqual([]);
    expect(s.currentIndex).toBe(-1);
    expect(s.order).toEqual([]);
    expect(s.version).toBe(2);
  });
});

describe("NEXT / PREV", () => {
  it("advances and rewinds through the queue", () => {
    let s = loaded(["a", "b", "c"]);
    s = queueReducer(s, { type: "NEXT" });
    expect(s.currentIndex).toBe(1);
    s = queueReducer(s, { type: "NEXT" });
    expect(s.currentIndex).toBe(2);
    s = queueReducer(s, { type: "PREV" });
    expect(s.currentIndex).toBe(1);
  });

  it("stays at the end when repeat is off", () => {
    let s = loaded(["a", "b", "c"]);
    s = queueReducer(s, { type: "NEXT" });
    s = queueReducer(s, { type: "NEXT" });
    s = queueReducer(s, { type: "NEXT" }); // past the end
    expect(s.currentIndex).toBe(2); // stays put
    expect(s.version).toBe(4); // still bumped
  });

  it("wraps around with repeat=all", () => {
    let s = loaded(["a", "b", "c"]);
    s = queueReducer(s, { type: "SET_REPEAT", mode: "all" });
    s = queueReducer(s, { type: "NEXT" });
    s = queueReducer(s, { type: "NEXT" });
    s = queueReducer(s, { type: "NEXT" }); // past the end → wrap
    expect(s.currentIndex).toBe(0);
    expect(s.orderPos).toBe(0);
  });

  it("replays the same item with repeat=one (manual next)", () => {
    let s = loaded(["a", "b"]);
    s = queueReducer(s, { type: "SET_REPEAT", mode: "one" });
    s = queueReducer(s, { type: "NEXT" }); // manual → replay same
    expect(s.currentIndex).toBe(0);
    s = queueReducer(s, { type: "NEXT", auto: true }); // auto → advance
    expect(s.currentIndex).toBe(1);
  });

  it("PREV at the start keeps position (engine restarts the track)", () => {
    const s = loaded(["a", "b"]);
    const s2 = queueReducer(s, { type: "PREV" });
    expect(s2.currentIndex).toBe(0);
    expect(s2.orderPos).toBe(0);
  });

  it("PLAY_INDEX jumps and syncs orderPos", () => {
    const s = queueReducer(loaded(["a", "b", "c"]), { type: "PLAY_INDEX", index: 1 });
    expect(s.currentIndex).toBe(1);
    expect(s.orderPos).toBe(1);
    expect(s.items[0].upNext).toBe(false);
    expect(s.items[2].upNext).toBe(true); // only items after the current one
  });
});

describe("ADD / ADD_NEXT / REMOVE / MOVE", () => {
  it("ADD appends to items and order", () => {
    let s = loaded(["a", "b"]);
    s = queueReducer(s, { type: "ADD", items: [mkItem("c"), mkItem("d")] });
    expect(s.items.map((i) => i.id)).toEqual(["track::a", "track::b", "track::c", "track::d"]);
    expect(s.order).toEqual([0, 1, 2, 3]);
  });

  it("ADD_NEXT inserts right after the current item without moving it", () => {
    let s = loaded(["a", "b", "c"]);
    s = queueReducer(s, { type: "ADD_NEXT", items: [mkItem("x"), mkItem("y")] });
    expect(s.items.map((i) => i.refId)).toEqual(["a", "x", "y", "b", "c"]);
    expect(s.currentIndex).toBe(0); // still "a"
    expect(s.orderPos).toBe(0);
    s = queueReducer(s, { type: "NEXT" });
    expect(s.items[s.currentIndex].refId).toBe("x");
    s = queueReducer(s, { type: "NEXT" });
    expect(s.items[s.currentIndex].refId).toBe("y");
  });

  it("REMOVE shifts the current index when removing before it", () => {
    let s = loaded(["a", "b", "c"]);
    s = queueReducer(s, { type: "PLAY_INDEX", index: 2 }); // current = c
    s = queueReducer(s, { type: "REMOVE", itemId: "track::b" });
    expect(s.items.map((i) => i.refId)).toEqual(["a", "c"]);
    expect(s.currentIndex).toBe(1); // c moved from index 2 → 1
    expect(s.items[s.currentIndex].refId).toBe("c");
  });

  it("removing the current item promotes the first remaining one", () => {
    let s = loaded(["a", "b", "c"]);
    s = queueReducer(s, { type: "REMOVE", itemId: "track::a" });
    expect(s.items.map((i) => i.refId)).toEqual(["b", "c"]);
    expect(s.currentIndex).toBe(0); // b is now current
    expect(s.orderPos).toBe(0);
  });

  it("removing the last item resets to an empty queue", () => {
    let s = loaded(["a"]);
    s = queueReducer(s, { type: "REMOVE", itemId: "track::a" });
    expect(s.items).toEqual([]);
    expect(s.currentIndex).toBe(-1);
  });

  it("REMOVE ignores unknown ids", () => {
    const s = loaded(["a"]);
    expect(queueReducer(s, { type: "REMOVE", itemId: "nope" })).toBe(s);
  });

  it("MOVE reorders items and remaps the current index", () => {
    let s = loaded(["a", "b", "c"]);
    s = queueReducer(s, { type: "MOVE", fromIndex: 0, toIndex: 2 });
    expect(s.items.map((i) => i.refId)).toEqual(["b", "c", "a"]);
    expect(s.currentIndex).toBe(2); // a moved to the end
    expect(s.items[s.currentIndex].refId).toBe("a");
  });

  it("MOVE ignores out-of-range or same-position moves", () => {
    const s = loaded(["a", "b"]);
    expect(queueReducer(s, { type: "MOVE", fromIndex: 0, toIndex: 5 })).toBe(s);
    expect(queueReducer(s, { type: "MOVE", fromIndex: 1, toIndex: 1 })).toBe(s);
  });
});

describe("shuffle & repeat modes", () => {
  it("SET_SHUFFLE classic keeps the current track first", () => {
    let s = loaded(["a", "b", "c", "d"]);
    s = queueReducer(s, { type: "SET_SHUFFLE", mode: "classic", rng: mulberry32(7) });
    expect(s.shuffleMode).toBe("classic");
    expect(s.order[0]).toBe(0); // current (a) stays first
    expect(new Set(s.order).size).toBe(4); // still a permutation
    expect(s.currentIndex).toBe(0);
    expect(s.orderPos).toBe(0);
  });

  it("SET_SHUFFLE smart pushes recently played items to the end", () => {
    let s = loaded(["a", "b", "c", "d"]);
    s = queueReducer(s, { type: "MARK_PLAYED", itemId: "track::d" });
    s = queueReducer(s, { type: "SET_SHUFFLE", mode: "smart", rng: mulberry32(7) });
    expect(s.order[s.order.length - 1]).toBe(3); // d lands last
  });

  it("SET_SHUFFLE to the same mode is a no-op", () => {
    const s = loaded(["a", "b"]);
    expect(queueReducer(s, { type: "SET_SHUFFLE", mode: "off" })).toBe(s);
  });
});

describe("MARK_PLAYED & APPEND_AUTO", () => {
  it("tracks recent ids (deduped, most recent last) and history", () => {
    let s = loaded(["a", "b"]);
    s = queueReducer(s, { type: "MARK_PLAYED", itemId: "track::a" });
    s = queueReducer(s, { type: "MARK_PLAYED", itemId: "track::b" });
    s = queueReducer(s, { type: "MARK_PLAYED", itemId: "track::a" });
    expect(s.recentIds).toEqual(["track::b", "track::a"]);
    expect(s.history).toEqual(["track::a", "track::b", "track::a"]);
  });

  it("APPEND_AUTO marks injected items as auto", () => {
    let s = loaded(["a"]);
    s = queueReducer(s, { type: "APPEND_AUTO", items: [mkItem("z")] });
    expect(s.items.map((i) => i.refId)).toEqual(["a", "z"]);
    expect(s.items[1].auto).toBe(true);
    expect(s.order).toEqual([0, 1]);
  });
});

describe("remainingCount", () => {
  it("counts items after the current position", () => {
    let s = loaded(["a", "b", "c", "d"]);
    expect(remainingCount(s)).toBe(3);
    s = queueReducer(s, { type: "PLAY_INDEX", index: 3 });
    expect(remainingCount(s)).toBe(0);
  });

  it("counts everything when nothing is playing", () => {
    const empty = queueReducer(initialQueueState, { type: "LOAD_CONTEXT", items: [] });
    expect(remainingCount(empty)).toBe(0);
    const s = { ...loaded(["a", "b"]), currentIndex: -1 };
    expect(remainingCount(s)).toBe(2);
  });
});

describe("shuffle helpers", () => {
  it("fisherYates is deterministic with a seeded rng and preserves elements", () => {
    const a = fisherYates([1, 2, 3, 4, 5], mulberry32(42));
    const b = fisherYates([1, 2, 3, 4, 5], mulberry32(42));
    expect(a).toEqual(b);
    expect([...a].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5]);
  });

  it("smartShuffle pushes recent items to the end without losing any", () => {
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    const out = smartShuffle(items, new Set(["c"]), (x) => x.id, mulberry32(1));
    expect(out[out.length - 1].id).toBe("c");
    expect(out.map((x) => x.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("smartShuffle with everything recent just shuffles", () => {
    const items = [{ id: "a" }, { id: "b" }];
    const out = smartShuffle(items, ["a", "b"], (x) => x.id, mulberry32(2));
    expect(out.map((x) => x.id).sort()).toEqual(["a", "b"]);
  });

  it("buildShuffleOrder rotates the start index to the front", () => {
    const order = buildShuffleOrder(6, 3, mulberry32(9));
    expect(order[0]).toBe(3);
    expect([...order].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});