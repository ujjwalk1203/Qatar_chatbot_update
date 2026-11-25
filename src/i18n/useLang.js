import { useSyncExternalStore } from "react";
import { getLang, subscribeLang } from "./index.js";

/** React hook: the current language code; re-renders when it changes. */
export function useLang() {
  return useSyncExternalStore(subscribeLang, getLang, getLang);
}
