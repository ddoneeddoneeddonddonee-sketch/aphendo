import type { Character } from "./pet-settings";
import type { Todo } from "./todo-detail";

export type Reaction = { character: Character; key: string; line: string };

const OVERDUE_PER_POLL = 3;
const BUSY_THRESHOLD = 3;
const BUSY_WINDOW_DAYS = 7;

const byDue = (a: Todo, b: Todo) => (a.due ?? "9999-99-99").localeCompare(b.due ?? "9999-99-99") || a.created_at.localeCompare(b.created_at);

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** `seen` holds keys already shown; the caller adds each returned key to it. Day-scoped keys make a nag repeat tomorrow, not on every poll. */
export function reactions(prev: Todo[] | null, next: Todo[], today: string, seen: Set<string>): Reaction[] {
  const out: Reaction[] = [];
  const open = next.filter((t) => !t.done);

  if (prev) {
    const wasOpen = new Set(prev.filter((t) => !t.done).map((t) => t.id));
    for (const t of next) {
      if (!t.done || !wasOpen.has(t.id)) continue;
      const upNext = open.filter((o) => o.id !== t.id).sort(byDue)[0];
      out.push({ character: "eaty", key: `done:${t.id}`, line: upNext ? `좋아, 다음! "${upNext.title}"` : "좋아, 다음!" });
      out.push({ character: "sophie", key: `cheer:${t.id}`, line: `"${t.title}" 해냈다! 잘했어요!` });
    }
  }

  open
    .filter((t) => !t.parent_id && t.due && t.due < today)
    .sort(byDue)
    .map((t) => ({ character: "norty" as const, key: `overdue:${t.id}:${today}`, line: `"${t.title}" 기한 지났다. 언제 할 거야?` }))
    .filter((r) => !seen.has(r.key))
    .slice(0, OVERDUE_PER_POLL)
    .forEach((r) => out.push(r));

  for (let i = 0; i <= BUSY_WINDOW_DAYS; i++) {
    const day = addDays(today, i);
    const n = open.filter((t) => t.due === day).length;
    const key = `busy:${day}:${today}`;
    if (n >= BUSY_THRESHOLD && !seen.has(key)) {
      out.push({ character: "norty", key, line: `${day.slice(5).replace("-", "/")}에 ${n}개 몰렸다. 업무 집중!` });
    }
  }

  return out;
}

export const forEnabled = (rs: Reaction[], enabled: Record<Character, boolean>) => rs.filter((r) => enabled[r.character]);
