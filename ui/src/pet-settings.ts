export const CHARACTERS = ["eaty", "norty", "weaty", "sophie"] as const;
export type Character = (typeof CHARACTERS)[number];

export type PetSettings = { visible: boolean; characters: Record<Character, boolean> };

const KEY = "pet";

export function parsePet(raw: string | null): PetSettings {
  let o: { visible?: unknown; characters?: Record<string, unknown> } = {};
  try {
    const v = JSON.parse(raw ?? "null");
    if (v && typeof v === "object") o = v;
  } catch {}
  const chars = o.characters && typeof o.characters === "object" ? o.characters : {};
  return {
    visible: o.visible === true,
    characters: Object.fromEntries(CHARACTERS.map((c) => [c, chars[c] !== false])) as Record<Character, boolean>,
  };
}

export const readPet = (): PetSettings => {
  try {
    return parsePet(localStorage.getItem(KEY));
  } catch {
    return parsePet(null);
  }
};

export const writePet = (p: PetSettings) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {}
};

export const PET_KEY = KEY;
export const CHARACTER_LABEL: Record<Character, string> = { eaty: "이티", norty: "노티", weaty: "웨티", sophie: "쏘피" };
