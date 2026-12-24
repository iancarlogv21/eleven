import type { Project } from "./types";

export type History = { past: Project[]; now: Project; future: Project[]; tag: string; at: number };
export type Change =
  | { type: "edit"; make: (project: Project) => Project; tag?: string; at: number }
  | { type: "quiet"; make: (project: Project) => Project }
  | { type: "undo" }
  | { type: "redo" };

export const begin = (now: Project): History => ({ past: [], now, future: [], tag: "", at: 0 });

export function change(history: History, action: Change): History {
  if (action.type === "undo") {
    const now = history.past.at(-1);
    if (!now) return history;
    return { past: history.past.slice(0, -1), now, future: [history.now, ...history.future], tag: "", at: 0 };
  }
  if (action.type === "redo") {
    const [now, ...future] = history.future;
    if (!now) return history;
    return { past: [...history.past, history.now], now, future, tag: "", at: 0 };
  }
  // Pictures and voices that arrive on their own are not undo steps, and undo must not lose them.
  if (action.type === "quiet") {
    const { make } = action;
    return { ...history, past: history.past.map(make), now: make(history.now), future: history.future.map(make) };
  }
  const now = action.make(history.now);
  if (now === history.now) return history;
  // Typing in one box is one step, not one per letter.
  const same = action.tag && action.tag === history.tag && action.at - history.at < 1200;
  return {
    past: same ? history.past : [...history.past, history.now].slice(-100),
    now,
    future: [],
    tag: action.tag ?? "",
    at: action.at,
  };
}
