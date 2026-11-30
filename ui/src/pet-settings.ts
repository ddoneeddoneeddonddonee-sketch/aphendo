export const CHARACTERS = ["eaty", "norty", "weaty", "sophie"] as const;
export type Character = (typeof CHARACTERS)[number];

/** Opt-in extras: off until the user turns them on. */
export type Extras = { miniGlyphs: boolean; chat: boolean };

export type PetSettings = { visible: boolean; characters: Record<Character, boolean>; extras: Extras };

const KEY = "pet";

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});

/** The one reader of the saved value: anything missing or malformed falls back to the default. */
export function parsePet(raw: string | null): PetSettings {
  let o: Raw = {};
  try {
    o = obj(JSON.parse(raw ?? "null"));
  } catch {}
  const chars = obj(o.characters);
  const extras = obj(o.extras);
  return {
    visible: o.visible === true,
    characters: Object.fromEntries(CHARACTERS.map((c) => [c, chars[c] !== false])) as Record<Character, boolean>,
    extras: { miniGlyphs: extras.miniGlyphs === true, chat: extras.chat === true },
  };
}

export const readPet = (): PetSettings => {
  try {
    return parsePet(localStorage.getItem(KEY));
  } catch {
    return parsePet(null);
  }
};

/** `storage` only fires in other windows, so same-window readers listen for this one. */
export const PET_CHANGED = "pet-settings-changed";

export const writePet = (p: PetSettings) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {}
  dispatchEvent(new Event(PET_CHANGED));
};

export const PET_KEY = KEY;
export const CHARACTER_LABEL: Record<Character, string> = { eaty: "이티", norty: "노티", weaty: "웨티", sophie: "쏘피" };
