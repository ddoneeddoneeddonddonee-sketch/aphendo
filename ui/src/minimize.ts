import type { PetSettings } from "./pet-settings";

/** Hiding leaves the taskbar; only a character on screen can bring the window back, so hide only then. */
export const minimizeMode = (pet: Pick<PetSettings, "visible" | "characters">): "hide" | "minimize" =>
  pet.visible && Object.values(pet.characters).some(Boolean) ? "hide" : "minimize";
