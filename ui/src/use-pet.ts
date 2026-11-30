import { useSyncExternalStore } from "react";
import { PET_CHANGED, PET_KEY, parsePet, type PetSettings } from "./pet-settings";

let cache: { raw: string | null; value: PetSettings } | null = null;
function snapshot(): PetSettings {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(PET_KEY);
  } catch {}
  if (!cache || cache.raw !== raw) cache = { raw, value: parsePet(raw) };
  return cache.value;
}
function subscribe(cb: () => void) {
  addEventListener(PET_CHANGED, cb);
  addEventListener("storage", cb);
  return () => {
    removeEventListener(PET_CHANGED, cb);
    removeEventListener("storage", cb);
  };
}

/** Live pet settings for components: re-renders when they change in this window or another. */
export const usePet = () => useSyncExternalStore(subscribe, snapshot);
