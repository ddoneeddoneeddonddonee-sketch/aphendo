import { format } from "date-fns";
import { Check, CornerDownRight, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { STAGE_LABEL, stageStates, summary, tasksOf, type Project } from "./projects";
import type { Todo } from "./todo-detail";
import { dueDate, isOverdue } from "./todo-item";

/** The whole project drawn from the same data as the edit view: stages run top to bottom along one spine,
 *  and each stage's work hangs off it diagonally, below and to the right, to read as "inside this stage". */
export function ProjectMap({ project, byId, focus, onEditStage, onOpen, onShowInEdit }: { project: Project; byId: Map<string, Todo>; focus: string | null; onEditStage: (stageId: string) => void; onOpen: (todoId: string) => void; onShowInEdit: (todoId: string) => void }) {
  const tasks = project.stages.map((s) => tasksOf(s, byId));
  const states = stageStates(tasks);
  return (
    <div>
      <p className="mb-4 flex flex-wrap gap-x-4 text-xs text-white/60">
        <span className="flex-1">화살표는 단계 순서, 비스듬히 달린 상자는 그 단계 다음에 할 업무입니다. 위아래 순서가 선행 조건은 아닙니다.</span>
        <span>업무를 누르면 상세 보기</span>
      </p>
      <ol>
        {project.stages.map((stage, si) => {
          const list = tasks[si];
          const last = si === project.stages.length - 1;
          return (
            <li key={stage.id} className="relative">
              {!last && <span aria-hidden className="absolute bottom-0 left-[27px] top-6 w-px bg-white/25" />}
              {si > 0 && (
                <svg aria-hidden width="12" height="8" viewBox="0 0 12 8" className="relative ml-[22px] block text-white/45">
                  <path d="M1 1 L6 7 L11 1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
              <div className="relative flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className={cn("w-60 max-w-full rounded-md border px-3 py-2", states[si] === "current" ? "border-orange-500/60 bg-orange-500/10" : "border-white/[0.14] bg-surface")}>
                  <span className="block break-keep font-semibold">{stage.name}</span>
                  <span className="mt-0.5 flex items-center gap-1 text-xs text-white/65">
                    {states[si] === "done" && list.length > 0 && <Check size={12} aria-hidden />}
                    {list.length ? `${STAGE_LABEL[states[si]]} · ${summary(list)}` : "업무 없음"}
                  </span>
                </div>
                <button type="button" className="rounded-sm px-1.5 py-1 text-xs text-white/65 underline-offset-2 hover:text-white hover:underline" onClick={() => onEditStage(stage.id)}>
                  이 구간 편집
                </button>
              </div>
              {list.length > 0 ? (
                <div className="relative ml-[28px] pb-5 pl-11">
                  <svg aria-hidden width="40" height="30" viewBox="0 0 40 30" className="absolute left-0 top-0 text-white/35">
                    <path d="M0.5 0 L35 25" fill="none" stroke="currentColor" strokeWidth="1.25" />
                    <circle cx="35" cy="25" r="2" fill="currentColor" />
                  </svg>
                  <ul className="flex flex-wrap gap-2 pt-4">
                    {list.map((t) => (
                      <TaskBox key={t.id} t={t} focused={focus === t.id} onOpen={() => onOpen(t.id)} onShowInEdit={() => onShowInEdit(t.id)} />
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="h-5" />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function TaskBox({ t, focused, onOpen, onShowInEdit }: { t: Todo; focused: boolean; onOpen: () => void; onShowInEdit: () => void }) {
  const checks = t.checklist ?? [];
  const notes = (t.notes ?? []).filter((n) => !n.deleted).length;
  const meta = [t.done ? "완료" : t.due ? `${format(dueDate(t.due), "M/d")} 마감` : "마감 없음", checks.length > 0 && `세부 ${checks.filter((c) => c.done).length}/${checks.length}`].filter(Boolean).join(" · ");
  return (
    <li className="relative w-[15rem] max-w-full">
      <button
        type="button"
        onClick={onOpen}
        className={cn("block h-full w-full rounded-md border py-2 pl-3 pr-7 text-left hover:border-white/30", t.done ? "border-white/[0.08] bg-white/[0.02]" : "border-white/[0.14] bg-surface", focused && "anim-flash border-orange-500/60")}
      >
        <span className={cn("block break-keep text-sm leading-snug [overflow-wrap:anywhere]", t.done ? "text-white/55 line-through" : "text-white/90")}>{t.title}</span>
        <span className={cn("mt-1 flex items-center gap-2 text-xs", !t.done && isOverdue(t) ? "font-semibold text-red-300 light:text-red-700" : "text-white/60")}>
          {t.done && <Check size={12} aria-hidden />}
          {meta}
          {notes > 0 && (
            <span className="inline-flex items-center gap-0.5" title="댓글">
              <MessageSquare size={11} aria-hidden />
              {notes}
            </span>
          )}
        </span>
      </button>
      <button type="button" title="편집 화면에서 이 업무 보기" aria-label={`${t.title} 편집 위치로`} className="absolute right-1 top-1 rounded p-1 text-white/40 hover:bg-white/10 hover:text-white" onClick={onShowInEdit}>
        <CornerDownRight size={13} />
      </button>
    </li>
  );
}
