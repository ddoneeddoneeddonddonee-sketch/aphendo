import type { Character } from "./pet-settings";

const COLORS: Record<Character, { body: string; shade: string }> = {
  eaty: { body: "#f4a340", shade: "#d9822b" },
  norty: { body: "#e5675f", shade: "#c24a43" },
  weaty: { body: "#5dbfc9", shade: "#3d9aa6" },
  sophie: { body: "#f08bb4", shade: "#d56a97" },
};
const FACES: Record<Character, string> = {
  eaty: `<path d="M27 43 Q32 48 37 43" fill="none" stroke="#3a2a14" stroke-width="2.2" stroke-linecap="round"/>`,
  norty: `<path d="M18 26 L28 30 M46 26 L36 30" stroke="#3a1614" stroke-width="2.6" stroke-linecap="round"/><path d="M27 46 L37 46" stroke="#3a1614" stroke-width="2.4" stroke-linecap="round"/>`,
  weaty: `<path d="M26 44 Q32 47 38 44" fill="none" stroke="#10383d" stroke-width="2.2" stroke-linecap="round"/><path d="M50 14 L50 26 M44 20 L56 20" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".85"/>`,
  sophie: `<ellipse cx="19" cy="40" rx="4" ry="2.6" fill="#ffb3cf"/><ellipse cx="45" cy="40" rx="4" ry="2.6" fill="#ffb3cf"/><path d="M27 42 Q32 49 37 42" fill="none" stroke="#5a1f3a" stroke-width="2.2" stroke-linecap="round"/>`,
};
export const blob = (c: Character) => `
<svg viewBox="0 0 64 64" aria-hidden="true">
  <path d="M32 6 C50 6 59 28 57 46 C56 57 48 60 32 60 C16 60 8 57 7 46 C5 28 14 6 32 6Z" fill="${COLORS[c].body}"/>
  <path d="M10 50 C16 58 48 58 54 50 C53 58 46 60 32 60 C18 60 11 58 10 50Z" fill="${COLORS[c].shade}" opacity=".55"/>
  <g class="eyes"><circle cx="24" cy="34" r="4.4" fill="#fff"/><circle cx="40" cy="34" r="4.4" fill="#fff"/><circle cx="24.8" cy="34.6" r="2.4" fill="#222"/><circle cx="40.8" cy="34.6" r="2.4" fill="#222"/></g>
  ${FACES[c]}
</svg>`;
