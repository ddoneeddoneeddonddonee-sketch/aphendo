import { useRef, useState } from "react";
import { format } from "date-fns";
import { Plus, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { send } from "./project-api";
import type { Run, Suggest, Work } from "./project-page";
import { clampTo, defaultDue, inPeriod, periodOf, sameTask, type Project, type Stage, type Suggestion } from "./projects";
import type { Todo } from "./todo-detail";
import { dueDate } from "./todo-item";

const shortDate = (due: string) => format(dueDate(due), "M/d");
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const ADOPT_MS = 240;

type SetWork = (f: (w: Work) => Work) => void;

/** The 'AI 추천' control under a stage's add box, and what the AI suggested. Nothing here is a task, counts
 *  toward progress, or reaches the schedule until the user adopts it; adopting uses the same add-task
 *  route as typing it. */
export function SuggestPanel({ project, stage, byId, work, setWork, run }: { project: Project; stage: Stage; byId: Map<string, Todo>; work: Work; setWork: SetWork; run: Run }) {
  const state = work.suggest[stage.id];
  const loading = state?.s === "loading";
  const [leaving, setLeaving] = useState<string[]>([]);
  /** Title → the date chosen so far, for a suggestion whose own date is missing or outside the period. */
  const [picking, setPicking] = useState<Record<string, string>>({});
  const period = periodOf(project);
  const adopting = useRef(new Set<string>());
  const patch = (next: Suggest | null) =>
    setWork((w) => {
      const { [stage.id]: _, ...rest } = w.suggest;
      return { ...w, suggest: next ? { ...rest, [stage.id]: next } : rest };
    });

  const ask = () =>
    run(async () => {
      patch({ s: "loading" });
      try {
        const r = await send<{ tasks: Suggestion[]; dues: { todo_id: string; title: string; due: string }[]; from_document: boolean }>(`/api/projects/${project.id}/stages/${stage.id}/suggest`, "POST");
        patch({ s: "ready", tasks: r.tasks, dues: r.dues, fromDocument: r.from_document });
        return r.tasks.length || r.dues.length ? `추천 업무 ${r.tasks.length}개 · 마감 추천 ${r.dues.length}개 (저장 전)` : "추천할 내용이 없습니다. 직접 추가할 수 있습니다.";
      } catch (e) {
        patch(state?.s === "ready" ? state : null);
        throw e;
      }
    });

  const needsDate = (s: Suggestion) => !s.due || !period || !inPeriod(period, s.due);
  const adopt = async (s: Suggestion, due: string) => {
    if (adopting.current.has(s.title)) return;
    adopting.current.add(s.title);
    let created = "";
    const ok = await run(
      async () => {
        const r = await send<{ todo: Todo; matches: { todo_id: string }[] }>(`/api/projects/${project.id}/stages/${stage.id}/todos`, "POST", { title: s.title, due, detail: s.detail });
        created = r.todo.id;
        return r.matches.length ? `‘${s.title}’을 추가했습니다 · 비슷한 업무가 이미 ${r.matches.length}개 있습니다. 확인해 보세요.` : `‘${s.title}’을 추가했습니다`;
      },
      async () => {
        // Undoing an add leaves nothing behind, not even a trash entry.
        await send(`/api/todos/${created}`, "DELETE");
        await send(`/api/trash/purge`, "POST", { ids: [created], confirm: true });
        setWork((w) => {
          const cur = w.suggest[stage.id];
          return cur?.s === "ready" && !cur.tasks.some((t) => t.title === s.title) ? { ...w, suggest: { ...w.suggest, [stage.id]: { ...cur, tasks: [s, ...cur.tasks] } } } : w;
        });
      },
    );
    if (ok) {
      setWork((w) => ({ ...w, focus: created }));
      setLeaving((l) => [...l, s.title]);
      await new Promise((r) => setTimeout(r, reduced() ? 0 : ADOPT_MS));
      setWork((w) => {
        const cur = w.suggest[stage.id];
        return cur?.s === "ready" ? { ...w, suggest: { ...w.suggest, [stage.id]: { ...cur, tasks: cur.tasks.filter((t) => t.title !== s.title) } } } : w;
      });
      setLeaving((l) => l.filter((t) => t !== s.title));
    }
    adopting.current.delete(s.title);
    setPicking(({ [s.title]: _, ...rest }) => rest);
  };

  const ready = state?.s === "ready" ? state : null;
  return (
    <li className="my-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          disabled={loading}
          onClick={ask}
          title="문서와 기존 업무를 보고 이 단계에 필요한 업무와 마감일을 추천합니다. 추가하기 전에는 저장되지 않습니다."
          className="press-squash inline-flex items-center gap-1 rounded-full border border-orange-500/40 px-2.5 py-1 text-xs text-orange-300 hover:bg-orange-500/10 disabled:opacity-60 light:text-orange-700"
        >
          <Sparkles size={13} aria-hidden />
          {loading ? "추천 받는 중" : ready ? "다시 추천" : "AI 추천"}
        </button>
        {loading && (
          <span role="status" className="inline-flex items-center gap-1 text-xs text-white/65">
            <span aria-hidden className="inline-flex gap-0.5">
              {[0, 1, 2].map((i) => (
                <span key={i} style={{ "--i": i } as React.CSSProperties} className="anim-think size-1 rounded-full bg-orange-400" />
              ))}
            </span>
            ‘{stage.name}’에 필요한 업무를 찾고 있어요
          </span>
        )}
        {ready && (
          <>
            <span className="text-xs text-white/60">{ready.fromDocument ? "근거 문서와 기존 업무 기준" : "단계와 기존 업무 기준"} · 추가하기 전에는 저장되지 않습니다</span>
            <button type="button" className="rounded p-0.5 text-white/50 hover:bg-white/10" aria-label="추천 닫기" onClick={() => patch(null)}>
              <X size={13} />
            </button>
          </>
        )}
      </div>
      {ready && ready.tasks.length > 0 && (
        <ul aria-label="AI 추천 업무" className="mt-1.5 space-y-1">
          {ready.tasks.map((s, i) => {
            const same = sameTask(project, byId, s.title);
            const choosing = picking[s.title];
            return (
              <li key={s.title} style={{ "--i": i } as React.CSSProperties} className={cn("anim-rise flex items-center gap-2 rounded-md border px-2.5 py-1.5", same ? "border-white/[0.1] bg-white/[0.02]" : "border-orange-500/30 bg-orange-500/[0.05]", leaving.includes(s.title) && "anim-adopt")}>
                <span className="min-w-0 flex-1">
                  <span className={cn("block break-keep text-sm", same ? "text-white/60" : "text-white/90")}>{s.title}</span>
                  {same ? (
                    <span className="block break-keep text-xs text-white/55">
                      <span className="mr-1 rounded-sm bg-white/10 px-1 py-px font-semibold text-white/75">이미 있음</span>기존 업무: {same.title}
                    </span>
                  ) : (
                    s.detail && <span className="block break-keep text-xs text-white/55">{s.detail}</span>
                  )}
                </span>
                {choosing !== undefined ? (
                  <input
                    type="date"
                    required
                    autoFocus
                    aria-label={`‘${s.title}’ 마감일`}
                    min={period?.start}
                    max={period?.end}
                    value={choosing}
                    onChange={(e) => setPicking((p) => ({ ...p, [s.title]: e.target.value }))}
                    className="anim-rise w-36 shrink-0 rounded-sm border border-white/[0.15] bg-white/[0.04] px-1.5 py-0.5 text-xs text-white outline-none focus:border-orange-500/70"
                  />
                ) : (
                  s.due && <span className={cn("shrink-0 text-xs tabular-nums", needsDate(s) ? "text-red-300 light:text-red-700" : "text-white/65")}>{shortDate(s.due)} 마감{needsDate(s) && " · 기간 밖"}</span>
                )}
                <button
                  type="button"
                  disabled={leaving.includes(s.title) || !period || (choosing !== undefined && (!choosing || !inPeriod(period, choosing)))}
                  title={period ? undefined : "프로젝트 기간을 먼저 정하세요"}
                  onClick={() => {
                    if (!period) return;
                    if (!needsDate(s)) return adopt(s, s.due!);
                    if (choosing === undefined) return setPicking((p) => ({ ...p, [s.title]: s.due ? clampTo(period, s.due) : defaultDue(period, stage, byId) }));
                    adopt(s, choosing);
                  }}
                  aria-label={same ? `‘${s.title}’ 그래도 추가` : `‘${s.title}’ 추가`}
                  className={cn("press-squash inline-flex shrink-0 items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium", same ? "border border-white/[0.15] text-white/75 hover:bg-white/10" : "bg-orange-500 text-[#fff] hover:bg-orange-600")}
                >
                  <Plus size={13} aria-hidden />
                  {choosing !== undefined ? "이 날짜로 추가" : same ? "그래도 추가" : needsDate(s) ? "날짜 정해 추가" : "추가"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {ready && ready.tasks.length === 0 && <p className="mt-1 text-xs text-white/55">{ready.dues.length ? "추가할 업무 추천은 없습니다." : "추천할 내용이 없습니다. 위의 입력칸으로 직접 추가할 수 있습니다."}</p>}
    </li>
  );
}

/** '마감 추천 12/15' on a task with no date: one click sets it, 되돌리기 clears it. */
export function DueChip({ todo, due, setWork, run }: { todo: Todo; due: string; setWork: SetWork; run: Run }) {
  return (
    <button
      type="button"
      title="AI가 추천한 마감일입니다. 누르면 이 날짜로 정합니다."
      onClick={() =>
        run(
          async () => {
            await send(`/api/todos/${todo.id}`, "PATCH", { due });
            setWork((w) => ({ ...w, focus: todo.id }));
            return `‘${todo.title}’ 마감을 ${shortDate(due)}로 정했습니다`;
          },
          () => send(`/api/todos/${todo.id}`, "PATCH", { due: null }),
        )
      }
      className="press-squash inline-flex items-center gap-1 rounded-full border border-orange-500/40 px-2 py-0.5 text-xs text-orange-300 hover:bg-orange-500/10 light:text-orange-700"
    >
      <Sparkles size={11} aria-hidden />
      마감 추천 {shortDate(due)}
    </button>
  );
}
