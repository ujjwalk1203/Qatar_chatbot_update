import { useSyncExternalStore } from "react";
import { getState, subscribe } from "../data/store.js";

// The whole (immutable) demo state. Components derive what they need with useMemo.
export function useAppState() {
  return useSyncExternalStore(subscribe, getState);
}
