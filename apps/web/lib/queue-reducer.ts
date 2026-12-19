/**
 * Queue state machine — pure reducer shared by the player provider and its
 * unit tests. Handles enqueue, play-next, drag reorder, removal, shuffle
 * orders, repeat modes and auto-queue continuation.
 */

import { fisherYates, smartShuffle, type Rng } from "./shuffle";

export type QueueItemKind = "track" | "episode";

export type QueueItem = {
  id: string; // unique per queue entry (track:<id> or episode:<id>)
  kind: QueueItemKind;
  refId: string; // underlying track/episode id
  title: string;
  subtitle: string; // artist or show
  artworkUrl: string | null;
  durationMs: number;
  /** stream info resolved lazily by the engine */
  stream?: { kind: "hls" | "preview" | "unavailable"; url: string | null; waveformUrl: string | null; reason: string | null };
  /** set when auto-queued (similar tracks / radio continuation) */
  auto?: boolean;
  /** set when added via "play next" */
  upNext?: boolean;
};

export type RepeatMode = "off" | "all" | "one";
export type ShuffleMode = "off" | "classic" | "smart";

export type QueueState = {
  items: QueueItem[];
  /** index in items of the currently playing entry (-1 when empty) */
  currentIndex: number;
  /** playback order: positions into items (shuffle order when shuffling) */
  order: number[];
  /** position within order of the current entry */
  orderPos: number;
  shuffleMode: ShuffleMode;
  repeat: RepeatMode;
  /** recently played ids (for smart shuffle) */
  recentIds: string[];
  history: string[]; // item ids, most recent last
  version: number; // bumps on every change (drives persistence)
};

export const initialQueueState: QueueState = {
  items: [],
  currentIndex: -1,
  order: [],
  orderPos: -1,
  shuffleMode: "off",
  repeat: "off",
  recentIds: [],
  history: [],
  version: 0,
};

export type QueueAction =
  | { type: "LOAD_CONTEXT"; items: QueueItem[]; startIndex?: number; contextId?: string; shuffle?: ShuffleMode; repeat?: RepeatMode }
  | { type: "PLAY_INDEX"; index: number }
  | { type: "NEXT"; auto?: boolean }
  | { type: "PREV" }
  | { type: "ADD"; items: QueueItem[] }
  | { type: "ADD_NEXT"; items: QueueItem[] }
  | { type: "REMOVE"; itemId: string }
  | { type: "MOVE"; fromIndex: number; toIndex: number }
  | { type: "CLEAR" }
  | { type: "SET_SHUFFLE"; mode: ShuffleMode; rng?: Rng }
  | { type: "SET_REPEAT"; mode: RepeatMode }
  | { type: "MARK_PLAYED"; itemId: string }
  | { type: "APPEND_AUTO"; items: QueueItem[] };

function rebuildOrder(state: QueueState, shuffleMode: ShuffleMode, rng?: Rng): number[] {
  const indices = state.items.map((_, i) => i);
  if (shuffleMode === "off") return indices;
  if (shuffleMode === "smart") {
    const recent = new Set(state.recentIds.slice(-30));
    const shuffled = smartShuffle(indices, recent, (i) => state.items[i].id, rng);
    return shuffled;
  }
  return fisherYates(indices, rng);
}

function currentItemId(state: QueueState): string | null {
  if (state.currentIndex < 0 || state.currentIndex >= state.items.length) return null;
  return state.items[state.currentIndex].id;
}

export function queueReducer(state: QueueState, action: QueueAction): QueueState {
  switch (action.type) {
    case "LOAD_CONTEXT": {
      const items = action.items;
      if (items.length === 0) return { ...initialQueueState, version: state.version + 1 };
      const shuffleMode = action.shuffle ?? state.shuffleMode;
      const repeat = action.repeat ?? state.repeat;
      const startIdx = Math.min(Math.max(action.startIndex ?? 0, 0), items.length - 1);
      const base: QueueState = {
        ...initialQueueState,
        items,
        currentIndex: -1,
        shuffleMode,
        repeat,
        recentIds: state.recentIds,
        history: state.history,
        version: state.version + 1,
      };
      // build order and place the start item first
      let order = rebuildOrder(base, shuffleMode);
      const startPos = order.indexOf(startIdx);
      if (startPos > 0) {
        order = [order[startPos], ...order.slice(0, startPos), ...order.slice(startPos + 1)];
      }
      const realIndex = order[0];
      return {
        ...base,
        order,
        orderPos: 0,
        currentIndex: realIndex,
        items: markUpNext(base.items, realIndex),
      };
    }

    case "PLAY_INDEX": {
      if (action.index < 0 || action.index >= state.items.length) return state;
      const orderPos = state.order.indexOf(action.index);
      const newOrderPos = orderPos >= 0 ? orderPos : 0;
      return {
        ...state,
        currentIndex: action.index,
        orderPos: newOrderPos,
        items: markUpNext(state.items, action.index),
        version: state.version + 1,
      };
    }

    case "NEXT": {
      if (state.items.length === 0) return state;
      if (state.repeat === "one" && !action.auto) {
        // replay same item — handled by engine via position reset
        return { ...state, version: state.version + 1 };
      }
      const nextPos = state.orderPos + 1;
      if (nextPos >= state.order.length) {
        if (state.repeat === "all") {
          const order = state.shuffleMode !== "off" ? rebuildOrder(state, state.shuffleMode) : state.order;
          return {
            ...state,
            order,
            orderPos: 0,
            currentIndex: order[0],
            items: markUpNext(state.items, order[0]),
            version: state.version + 1,
          };
        }
        // end of queue — stay put; UI shows "queue finished"
        return { ...state, version: state.version + 1 };
      }
      const idx = state.order[nextPos];
      return {
        ...state,
        orderPos: nextPos,
        currentIndex: idx,
        items: markUpNext(state.items, idx),
        version: state.version + 1,
      };
    }

    case "PREV": {
      if (state.items.length === 0) return state;
      const prevPos = state.orderPos - 1;
      if (prevPos < 0) {
        // restart current track (engine decides) — signal by keeping position
        return { ...state, version: state.version + 1 };
      }
      const idx = state.order[prevPos];
      return {
        ...state,
        orderPos: prevPos,
        currentIndex: idx,
        items: markUpNext(state.items, idx),
        version: state.version + 1,
      };
    }

    case "ADD": {
      const items = [...state.items, ...action.items];
      const order = [...state.order, ...action.items.map((_, i) => state.items.length + i)];
      return { ...state, items, order, version: state.version + 1 };
    }

    case "ADD_NEXT": {
      const insertAt = state.currentIndex >= 0 ? state.currentIndex + 1 : state.items.length;
      const items = [...state.items.slice(0, insertAt), ...action.items, ...state.items.slice(insertAt)];
      // insertion lands right after the current item; current keeps its index
      const order = items.map((_, i) => i);
      const orderPos = state.currentIndex >= 0 ? state.currentIndex : 0;
      return {
        ...state,
        items,
        order,
        orderPos: Math.max(0, Math.min(orderPos, Math.max(0, order.length - 1))),
        currentIndex: state.currentIndex,
        version: state.version + 1,
      };
    }

    case "REMOVE": {
      const idx = state.items.findIndex((it) => it.id === action.itemId);
      if (idx === -1) return state;
      const items = state.items.filter((_, i) => i !== idx);
      if (items.length === 0) return { ...initialQueueState, recentIds: state.recentIds, history: state.history, version: state.version + 1 };
      // rebuild indices
      let currentIndex = state.currentIndex;
      if (idx === state.currentIndex) currentIndex = -1; // engine will pick next
      else if (idx < state.currentIndex) currentIndex--;
      const order = items.map((_, i) => i);
      let orderPos = currentIndex >= 0 ? order.indexOf(currentIndex) : -1;
      if (orderPos === -1 && items.length > 0) orderPos = 0;
      return {
        ...state,
        items,
        order,
        currentIndex: currentIndex >= 0 ? currentIndex : orderPos >= 0 ? order[orderPos] : -1,
        orderPos: orderPos >= 0 ? orderPos : -1,
        version: state.version + 1,
      };
    }

    case "MOVE": {
      const { fromIndex, toIndex } = action;
      if (
        fromIndex === toIndex ||
        fromIndex < 0 || fromIndex >= state.items.length ||
        toIndex < 0 || toIndex >= state.items.length
      ) {
        return state;
      }
      const items = state.items.slice();
      const [moved] = items.splice(fromIndex, 1);
      items.splice(toIndex, 0, moved);
      // remap current index
      let currentIndex = state.currentIndex;
      if (currentIndex === fromIndex) currentIndex = toIndex;
      else if (fromIndex < currentIndex && currentIndex <= toIndex) currentIndex--;
      else if (toIndex <= currentIndex && currentIndex < fromIndex) currentIndex++;
      // shuffle order becomes invalid after a manual move — rebuild preserving order semantics
      const order = state.shuffleMode === "off" ? items.map((_, i) => i) : rebuildOrder({ ...state, items }, state.shuffleMode);
      const orderPos = currentIndex >= 0 ? order.indexOf(currentIndex) : -1;
      return { ...state, items, currentIndex, order, orderPos: Math.max(0, orderPos), version: state.version + 1 };
    }

    case "CLEAR":
      return { ...initialQueueState, recentIds: state.recentIds, history: state.history, version: state.version + 1 };

    case "SET_SHUFFLE": {
      if (action.mode === state.shuffleMode) return state;
      const currentId = currentItemId(state);
      const order = rebuildOrder({ ...state, shuffleMode: action.mode }, action.mode, action.rng);
      let orderPos = 0;
      if (currentId) {
        const idx = state.items.findIndex((it) => it.id === currentId);
        const p = order.indexOf(idx);
        if (p >= 0) {
          order.splice(p, 1);
          order.unshift(idx);
          orderPos = 0;
        }
      }
      return { ...state, shuffleMode: action.mode, order, orderPos, currentIndex: order[orderPos] ?? state.currentIndex, version: state.version + 1 };
    }

    case "SET_REPEAT":
      return { ...state, repeat: action.mode, version: state.version + 1 };

    case "MARK_PLAYED": {
      const recentIds = [...state.recentIds.filter((id) => id !== action.itemId), action.itemId].slice(-100);
      const history = [...state.history, action.itemId].slice(-200);
      return { ...state, recentIds, history, version: state.version + 1 };
    }

    case "APPEND_AUTO": {
      // auto-queue similar tracks when the queue is running low
      const items = [...state.items, ...action.items.map((it) => ({ ...it, auto: true }))];
      const order = [...state.order, ...action.items.map((_, i) => state.items.length + i)];
      return { ...state, items, order, version: state.version + 1 };
    }

    default:
      return state;
  }
}

/** Mark items after the current index as "up next" candidates (UI affordance). */
function markUpNext(items: QueueItem[], currentIndex: number): QueueItem[] {
  return items.map((it, i) => (i > currentIndex ? { ...it, upNext: true } : { ...it, upNext: false }));
}

/** Compute how many items remain after the current position. */
export function remainingCount(state: QueueState): number {
  if (state.currentIndex < 0) return state.items.length;
  return state.items.length - state.currentIndex - 1;
}