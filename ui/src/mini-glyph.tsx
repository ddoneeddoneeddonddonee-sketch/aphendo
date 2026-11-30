import { blob } from "./pet-art";
import { CHARACTER_LABEL, type Character } from "./pet-settings";
import { usePet } from "./use-pet";

const Glyph = ({ c, why }: { c: Character; why: string }) => (
  <span
    role="img"
    aria-label={`${CHARACTER_LABEL[c]}: ${why}`}
    title={`${CHARACTER_LABEL[c]}: ${why}`}
    className="anim-pop pointer-events-none inline-block size-4 [&>svg]:size-full"
    dangerouslySetInnerHTML={{ __html: blob(c) }}
  />
);

/** A tiny 노티 beside a late todo, 이티 beside one being worked on. Absolutely placed in the row's corner,
 *  so it adds no height and wraps nothing. Off unless the user turned it on, and per character. */
export function MiniGlyphs({ late, doing }: { late: boolean; doing: boolean }) {
  const { extras, characters } = usePet();
  if (!extras.miniGlyphs) return null;
  const showLate = late && characters.norty;
  const showDoing = doing && characters.eaty;
  if (!showLate && !showDoing) return null;
  return (
    <span className="absolute bottom-0.5 right-1 flex gap-0.5">
      {showDoing && <Glyph c="eaty" why="진행 중" />}
      {showLate && <Glyph c="norty" why="기한 초과" />}
    </span>
  );
}
