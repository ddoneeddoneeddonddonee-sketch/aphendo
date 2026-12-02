import { shadeOf, type Accessory, type Character, type Look } from "./pet-settings";

/** What makes each character itself, drawn whatever parts the user picks. */
const MARKS: Record<Character, string> = {
  eaty: "",
  norty: `<path d="M18 26 L28 30 M46 26 L36 30" stroke="#3a1614" stroke-width="2.6" stroke-linecap="round"/>`,
  weaty: `<path d="M50 14 L50 26 M44 20 L56 20" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity=".85"/>`,
  sophie: `<ellipse cx="19" cy="40" rx="4" ry="2.6" fill="#ffb3cf"/><ellipse cx="45" cy="40" rx="4" ry="2.6" fill="#ffb3cf"/>`,
};

const INK = "#2b1d1a";
const EYES: Record<Look["eyes"], string> = {
  round: `<circle cx="24" cy="34" r="4.4" fill="#fff"/><circle cx="40" cy="34" r="4.4" fill="#fff"/><circle cx="24.8" cy="34.6" r="2.4" fill="#222"/><circle cx="40.8" cy="34.6" r="2.4" fill="#222"/>`,
  sleepy: `<path d="M19 34 Q24 39 29 34 M35 34 Q40 39 45 34" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`,
  happy: `<path d="M19 36 Q24 29 29 36 M35 36 Q40 29 45 36" fill="none" stroke="${INK}" stroke-width="2.6" stroke-linecap="round"/>`,
};
const MOUTHS: Record<Look["mouth"], string> = {
  smile: `<path d="M27 43 Q32 48 37 43" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round"/>`,
  flat: `<path d="M27 46 L37 46" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>`,
  open: `<path d="M26 42 Q32 53 38 42 Z" fill="${INK}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`,
};
const ACCESSORIES: Record<Accessory, string> = {
  ribbon: `<path d="M46 12 L37 5 L37 19 Z M46 12 L55 5 L55 19 Z" fill="#e8527e"/><circle cx="46" cy="12" r="3" fill="#c23b66"/>`,
  glasses: `<circle cx="24" cy="34" r="7.5" fill="none" stroke="${INK}" stroke-width="2"/><circle cx="40" cy="34" r="7.5" fill="none" stroke="${INK}" stroke-width="2"/><path d="M31.5 33 L32.5 33" stroke="${INK}" stroke-width="2"/>`,
  hat: `<rect x="25" y="-5" width="14" height="15" rx="2" fill="#3b3350"/><rect x="25" y="3" width="14" height="3.5" fill="#e8527e"/><ellipse cx="32" cy="10" rx="15" ry="3.5" fill="#2c2640"/>`,
};

/** The whole figure as an SVG string, built from the character's look. */
export const blob = (c: Character, look: Look) => `
<svg viewBox="0 0 64 64" overflow="visible" aria-hidden="true">
  <path d="M32 6 C50 6 59 28 57 46 C56 57 48 60 32 60 C16 60 8 57 7 46 C5 28 14 6 32 6Z" fill="${look.body}"/>
  <path d="M10 50 C16 58 48 58 54 50 C53 58 46 60 32 60 C18 60 11 58 10 50Z" fill="${shadeOf(look.body)}" opacity=".55"/>
  <g class="eyes">${EYES[look.eyes]}</g>
  ${MARKS[c]}${MOUTHS[look.mouth]}${look.accessories.map((a) => ACCESSORIES[a]).join("")}
</svg>`;
