// A project suggested from a document, as the user edits it before anything is stored. Mirrors core's
// remote::ProjectDraft plus client-only keys for stable list rows. Pure, so node can test it directly.

/** `done`: created already finished. Client-side; the AI never sends it. */
export type DraftTask = { key: string; title: string; due: string | null; detail: string | null; done: boolean };
export type DraftStage = { key: string; name: string; tasks: DraftTask[] };
export type Draft = { name: string; stages: DraftStage[] };
/** `chars`: characters read from the document; `truncated`: only the first part went to the AI. */
export type DraftSource = { filename: string; chars: number; truncated: boolean };

type WireTask = { title: string; due: string | null; detail: string | null; done?: boolean };
type Wire = { name: string; stages: { name: string; tasks: WireTask[] }[] };

/** The file kinds this flow takes. */
export const isDocument = (name: string) => /\.(pdf|hwpx|hwp)$/i.test(name);

let next = 0;
const key = () => `k${++next}`;

/** Today as YYYY-MM-DD on this machine's calendar. */
export const todayLocal = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/** A task whose due date has already passed starts done; one due today, later, or never stays open. */
export const fromWire = (w: Wire, today = todayLocal()): Draft => ({
  name: w.name,
  stages: w.stages.map((s) => ({
    key: key(),
    name: s.name,
    tasks: s.tasks.map((t) => ({ key: key(), title: t.title, due: t.due ?? null, detail: t.detail ?? null, done: t.due != null && t.due < today })),
  })),
});

export const toWire = (d: Draft): Wire => ({
  name: d.name.trim(),
  stages: d.stages.map((s) => ({ name: s.name.trim(), tasks: s.tasks.map((t) => ({ title: t.title.trim(), due: t.due || null, detail: t.detail, done: t.done })) })),
});

/** Why the draft cannot be created yet, or null when it can. */
export function problem(d: Draft): string | null {
  if (!d.name.trim()) return "프로젝트 이름을 입력하세요";
  if (d.stages.some((s) => !s.name.trim())) return "이름이 빈 단계가 있습니다";
  if (d.stages.some((s) => s.tasks.some((t) => !t.title.trim()))) return "내용이 빈 업무가 있습니다. 쓰거나 지우세요.";
  return null;
}

export const hasDone = (d: Draft) => d.stages.some((s) => s.tasks.some((t) => t.done));

export const taskCount = (d: Draft) => d.stages.reduce((n, s) => n + s.tasks.length, 0);

const withStage = (d: Draft, si: number, f: (s: DraftStage) => DraftStage): Draft => ({ ...d, stages: d.stages.map((s, i) => (i === si ? f(s) : s)) });

export const edit = {
  name: (d: Draft, name: string): Draft => ({ ...d, name }),
  renameStage: (d: Draft, si: number, name: string) => withStage(d, si, (s) => ({ ...s, name })),
  /** The stage's tasks go with it. */
  removeStage: (d: Draft, si: number): Draft => ({ ...d, stages: d.stages.filter((_, i) => i !== si) }),
  moveStage(d: Draft, si: number, dir: -1 | 1): Draft {
    const to = si + dir;
    if (to < 0 || to >= d.stages.length) return d;
    const stages = [...d.stages];
    [stages[si], stages[to]] = [stages[to], stages[si]];
    return { ...d, stages };
  },
  addStage: (d: Draft): Draft => ({ ...d, stages: [...d.stages, { key: key(), name: "", tasks: [] }] }),
  task: (d: Draft, si: number, ti: number, patch: Partial<Omit<DraftTask, "key">>) => withStage(d, si, (s) => ({ ...s, tasks: s.tasks.map((t, i) => (i === ti ? { ...t, ...patch } : t)) })),
  removeTask: (d: Draft, si: number, ti: number) => withStage(d, si, (s) => ({ ...s, tasks: s.tasks.filter((_, i) => i !== ti) })),
  addTask: (d: Draft, si: number) => withStage(d, si, (s) => ({ ...s, tasks: [...s.tasks, { key: key(), title: "", due: null, detail: null, done: false }] })),
  /** Appends the task to the end of stage `to`. */
  moveTask(d: Draft, si: number, ti: number, to: number): Draft {
    const task = d.stages[si]?.tasks[ti];
    if (!task || to === si || !d.stages[to]) return d;
    return withStage(edit.removeTask(d, si, ti), to, (s) => ({ ...s, tasks: [...s.tasks, task] }));
  },
};
