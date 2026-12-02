// Mirrors core's store::projects. Pure helpers only, so node can test this file directly.
import type { Change } from "./history";

export type CheckItem = { id: string; text: string; done: boolean };
export type Note = { id: string; at: string; text: string; edited_at?: string | null; deleted?: boolean };
/** `todo_ids`: the work between this stage and the next, in display order. */
export type Stage = { id: string; name: string; todo_ids: string[] };
/** The document a project was drafted from; `stored_as` is relative to the data dir. */
export type SourceDoc = { filename: string; stored_as: string; added_at: string };
/** `start`/`end` (YYYY-MM-DD): absent on a project saved before periods existed, until the user sets them. */
export type Project = { id: string; name: string; created_at: string; start?: string | null; end?: string | null; stages: Stage[]; notes?: Note[]; source?: SourceDoc };

/** The days a project's tasks may fall on, both ends included. YYYY-MM-DD strings compare as dates. */
export type Period = { start: string; end: string };

export const periodOf = (p: Pick<Project, "start" | "end"> | null | undefined): Period | null => (p?.start && p.end && p.start <= p.end ? { start: p.start, end: p.end } : null);

export const inPeriod = (period: Period, due: string) => due >= period.start && due <= period.end;

export const clampTo = (period: Period, due: string) => (due < period.start ? period.start : due > period.end ? period.end : due);

/** Where a task added to `stage` starts: the due of the stage's last dated task, or else the period's start. */
export function defaultDue(period: Period, stage: Stage, byId: Map<string, { due: string | null }>): string {
  const dues = stage.todo_ids.flatMap((id) => byId.get(id)?.due ?? []);
  const last = dues[dues.length - 1];
  return last && inPeriod(period, last) ? last : period.start;
}

type Task = { id: string; done: boolean };

export const tasksOf = <T extends Task>(stage: Stage, byId: Map<string, T>): T[] => stage.todo_ids.flatMap((id) => byId.get(id) ?? []);

export function summary(tasks: readonly Task[]): string {
  if (!tasks.length) return "업무 없음";
  const open = tasks.filter((t) => !t.done).length;
  return `업무 ${tasks.length}개 · ${open ? `미완료 ${open}` : "모두 완료"}`;
}

export type StageState = "done" | "current" | "upcoming";
export const STAGE_LABEL: Record<StageState, string> = { done: "완료", current: "진행 중", upcoming: "예정" };

/** The first stage with open work is current; finished stages before it are done; the rest are upcoming.
 *  An empty stage takes the state of where it sits. */
export function stageStates(tasks: readonly (readonly Task[])[]): StageState[] {
  const current = tasks.findIndex((ts) => ts.some((t) => !t.done));
  return tasks.map((ts, i) => (current < 0 ? (ts.length ? "done" : "upcoming") : i < current ? "done" : i === current ? "current" : "upcoming"));
}

/** Ids of the current stage, the one open until the user folds or unfolds stages. */
export function currentStages(project: Project | undefined, byId: Map<string, Task>): string[] {
  if (!project) return [];
  const states = stageStates(project.stages.map((s) => tasksOf(s, byId)));
  return project.stages.filter((_, i) => states[i] === "current").map((s) => s.id);
}

export type Place = { project: Project; stage: Stage; index: number };

export function locate(projects: readonly Project[], todoId: string): Place | null {
  for (const project of projects)
    for (const stage of project.stages) {
      const index = stage.todo_ids.indexOf(todoId);
      if (index >= 0) return { project, stage, index };
    }
  return null;
}

/** One step up or down for a todo at `place`: within its stage, or across into the end of the previous
 *  stage / start of the next. Null at the very top or bottom. */
export function step(project: Project, place: { stageId: string; index: number }, dir: -1 | 1): { stageId: string; index: number } | null {
  const si = project.stages.findIndex((s) => s.id === place.stageId);
  const len = project.stages[si]?.todo_ids.length ?? 0;
  const index = place.index + dir;
  if (index >= 0 && index < len) return { stageId: place.stageId, index };
  const next = project.stages[si + dir];
  if (!next) return null;
  return { stageId: next.id, index: dir < 0 ? next.todo_ids.length : 0 };
}

export type Entry = { kind: "note"; at: string; note: Note } | { kind: "change"; at: string; change: Change };
export type RecordFilter = "all" | "notes" | "changes";

/** Comments and change history in one thread, oldest first. Deleted comments drop out; their deletion
 *  stays in the history. */
export function records(todo: { notes?: Note[]; history?: Change[] }, filter: RecordFilter): Entry[] {
  const notes: Entry[] = filter === "changes" ? [] : (todo.notes ?? []).filter((n) => !n.deleted).map((note) => ({ kind: "note", at: note.at, note }));
  const changes: Entry[] = filter === "notes" ? [] : (todo.history ?? []).map((change) => ({ kind: "change", at: change.at, change }));
  // Stable sort keeps same-instant entries in the order the server wrote them.
  return [...notes, ...changes].sort((a, b) => a.at.localeCompare(b.at));
}

export const stageLines = (text: string) => text.split("\n").map((s) => s.trim()).filter(Boolean);

/** A task the AI suggests adding to a stage. It is not a task until the user adopts it. */
export type Suggestion = { title: string; due: string | null; detail: string | null };
/** A date the AI suggests for the project's undated task `todo_id`. */
export type DueSuggestion = { todo_id: string; title: string; due: string };
export type Suggested = { tasks: Suggestion[]; dues: DueSuggestion[]; from_document: boolean };

const titleKey = (s: string) => s.normalize("NFC").replace(/\s+/g, "").toLowerCase();

/** The project's task a suggested title repeats, ignoring spacing and case; the user decides what to do about it. */
export function sameTask<T extends Task & { title: string }>(project: Project, byId: Map<string, T>, title: string): T | undefined {
  const key = titleKey(title);
  return project.stages.flatMap((s) => tasksOf(s, byId)).find((t) => titleKey(t.title) === key);
}
