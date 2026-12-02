import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { format } from "date-fns";
import { FolderPlus, Link2, Pencil, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { CompletionCheckbox } from "./brand-mark";
import { describeChange } from "./history";
import { placeTodo, send } from "./project-api";
import { locate, records, stageLines, type Project, type RecordFilter } from "./projects";
import type { Todo } from "./todo-detail";

// These sections sit inside TodoDetail's <form>: every Enter must be stopped from submitting it, and every
// change is saved on its own right away, apart from the form's 저장.

const input = "w-full rounded-sm border border-white/[0.12] bg-white/[0.03] px-2 py-1.5 text-sm text-white outline-none focus:border-orange-500/60";
const quiet = "inline-flex items-center gap-1 rounded-sm border border-white/[0.12] px-2 py-1 text-xs text-white/75 hover:bg-white/10 disabled:opacity-40";
const enter = (e: KeyboardEvent, go: () => void) => {
  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
  e.preventDefault();
  go();
};
const when = (at: string) => format(new Date(at), "M/d HH:mm");

type Props = { todo: Todo; onChanged: () => void; onError: (m: string) => void };

/** Runs `call`, reports its failure, refreshes either way. True on success. */
async function attempt(call: () => Promise<unknown>, onChanged: () => void, onError: (m: string) => void) {
  try {
    await call();
    onError("");
    return true;
  } catch (e) {
    onError((e as Error).message);
    return false;
  } finally {
    onChanged();
  }
}

export function Checklist({ todo, onChanged, onError }: Props) {
  const items = todo.checklist ?? [];
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const base = `/api/todos/${todo.id}/checklist`;
  const add = async () => {
    if (text.trim() && (await attempt(() => send(base, "POST", { text }), onChanged, onError))) setText("");
  };
  const save = (id: string, body: object) => attempt(() => send(`${base}/${id}`, "PATCH", body), onChanged, onError);
  return (
    <div className="text-xs text-white/50">
      세부 체크리스트 {items.length > 0 && <span className="tabular-nums">{items.filter((c) => c.done).length}/{items.length}</span>}
      <ul className="mt-1 space-y-0.5">
        {items.map((c, i) => (
          <li key={c.id} className="anim-rise group flex items-center gap-2 rounded-sm px-1 py-0.5 hover:bg-white/[0.04]" style={{ "--i": i } as React.CSSProperties}>
            <CompletionCheckbox size={16} aria-label={`${c.text} ${c.done ? "완료 해제" : "완료"}`} checked={c.done} onChange={(e) => save(c.id, { done: e.target.checked })} />
            {editing?.id === c.id ? (
              <input
                autoFocus
                aria-label="세부 항목 내용"
                className={input}
                value={editing.text}
                onChange={(e) => setEditing({ id: c.id, text: e.target.value })}
                onBlur={() => setEditing(null)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") return e.preventDefault(), e.stopPropagation(), setEditing(null);
                  enter(e, () => {
                    if (editing.text.trim() && editing.text.trim() !== c.text) save(c.id, { text: editing.text });
                    setEditing(null);
                  });
                }}
              />
            ) : (
              <span className={cn("min-w-0 flex-1 break-words text-sm", c.done ? "text-white/50 line-through" : "text-white/85")}>{c.text}</span>
            )}
            <button type="button" className="rounded p-0.5 text-white/40 opacity-60 hover:bg-white/10 hover:text-white group-hover:opacity-100" aria-label={`${c.text} 고치기`} title="고치기" onClick={() => setEditing({ id: c.id, text: c.text })}>
              <Pencil size={12} />
            </button>
            <button type="button" className="rounded p-0.5 text-white/40 opacity-60 hover:bg-white/10 hover:text-red-300 group-hover:opacity-100" aria-label={`${c.text} 빼기`} title="빼기" onClick={() => attempt(() => send(`${base}/${c.id}`, "DELETE"), onChanged, onError)}>
              <X size={13} />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-1 flex gap-2">
        <input className={input} placeholder="세부 항목 입력 후 Enter" aria-label="새 세부 항목" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => enter(e, add)} />
        <button type="button" className={cn(quiet, "shrink-0")} disabled={!text.trim()} onClick={add}>
          <Plus size={12} aria-hidden /> 추가
        </button>
      </div>
    </div>
  );
}

const FILTERS: [RecordFilter, string][] = [
  ["all", "전체"],
  ["notes", "댓글·메모"],
  ["changes", "변경 이력"],
];

/** Comments and automatic history in one thread, oldest first, with the composer underneath. */
export function Records({ todo, onChanged, onError }: Props) {
  const [filter, setFilter] = useState<RecordFilter>("all");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const rows = records(todo, filter);
  const base = `/api/todos/${todo.id}/notes`;
  // Newest is at the bottom, next to the composer.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [rows.length, filter]);
  const add = async () => {
    if (text.trim() && (await attempt(() => send(base, "POST", { text }), onChanged, onError))) setText("");
  };
  const saveEdit = async () => {
    if (editing && (await attempt(() => send(`${base}/${editing.id}`, "PATCH", { text: editing.text }), onChanged, onError))) setEditing(null);
  };
  return (
    <div className="text-xs text-white/50">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1">댓글·기록</span>
        <div role="group" aria-label="기록 종류" className="flex rounded-md border border-white/[0.12] p-0.5">
          {FILTERS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={cn("rounded px-2 py-0.5", filter === k ? "bg-white/[0.12] font-semibold text-white" : "text-white/60 hover:text-white")}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {rows.length ? (
        <ul ref={list} className="mt-1.5 max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {rows.map((r, i) =>
            r.kind === "change" ? (
              <li key={`c-${i}`} className="flex items-baseline gap-2 px-1 text-[13px] text-white/65">
                <span className="w-[5.5rem] shrink-0 tabular-nums text-white/45">{when(r.at)}</span>
                <span className="min-w-0 break-words">{describeChange(r.change)}</span>
              </li>
            ) : (
              <li key={r.note.id} className="rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1.5">
                <div className="flex items-baseline gap-2">
                  <span className="font-semibold text-white/80">나</span>
                  <span className="tabular-nums text-white/45">{when(r.at)}</span>
                  {r.note.edited_at && <span className="text-white/45">수정됨 · {when(r.note.edited_at)}</span>}
                  <span className="flex-1" />
                  <button type="button" className="rounded p-0.5 text-white/40 hover:bg-white/10 hover:text-white" aria-label="댓글 고치기" title="고치기" onClick={() => setEditing({ id: r.note.id, text: r.note.text })}>
                    <Pencil size={12} />
                  </button>
                  <button type="button" className="rounded p-0.5 text-white/40 hover:bg-white/10 hover:text-red-300" aria-label="댓글 삭제" title="삭제 (원문은 기록에 남음)" onClick={() => attempt(() => send(`${base}/${r.note.id}`, "DELETE"), onChanged, onError)}>
                    <Trash2 size={12} />
                  </button>
                </div>
                {editing?.id === r.note.id ? (
                  <div className="mt-1 space-y-1">
                    <textarea
                      autoFocus
                      rows={2}
                      aria-label="댓글 고치기"
                      className={cn(input, "resize-y")}
                      value={editing.text}
                      onChange={(e) => setEditing({ id: editing.id, text: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") return e.preventDefault(), e.stopPropagation(), setEditing(null);
                        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.preventDefault(), saveEdit();
                      }}
                    />
                    <div className="flex justify-end gap-1.5">
                      <button type="button" className={quiet} onClick={() => setEditing(null)}>
                        취소
                      </button>
                      <button type="button" className={quiet} disabled={!editing.text.trim()} onClick={saveEdit}>
                        저장
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-white/85">{r.note.text}</p>
                )}
              </li>
            ),
          )}
        </ul>
      ) : (
        <p className="mt-1.5 px-1 text-sm text-white/45">{filter === "changes" ? "아직 변경 이력이 없습니다." : "아직 댓글이 없습니다. 처리 과정이나 변경 이유를 남겨 두세요."}</p>
      )}
      <div className="mt-1.5 flex items-end gap-2">
        <textarea
          rows={2}
          className={cn(input, "resize-y")}
          placeholder="댓글·메모 (Ctrl+Enter 추가)"
          aria-label="새 댓글"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.preventDefault(), add();
          }}
        />
        <button type="button" className={cn(quiet, "shrink-0")} disabled={!text.trim()} onClick={add}>
          기록 추가
        </button>
      </div>
    </div>
  );
}

/** Where the todo sits in a project, and the ways to link it to one. */
export function ProjectLine({ todo, projects, onChanged, onError }: Props & { projects: Project[] }) {
  const at = locate(projects, todo.id);
  const [mode, setMode] = useState<"link" | "new" | null>(null);
  const [pick, setPick] = useState({ project: at?.project.id ?? projects[0]?.id ?? "", stage: at?.stage.id ?? "" });
  // The todo's saved title, never the memo or the capture's reading.
  const [name, setName] = useState(todo.title);
  const [stages, setStages] = useState("진행");
  // The task keeps its date, so the new project's period must hold it: it starts as that one day and can be widened.
  const [start, setStart] = useState(todo.due ?? "");
  const [end, setEnd] = useState(todo.due ?? "");
  const ranged = !!start && !!end && start <= end && !!todo.due && todo.due >= start && todo.due <= end;
  const chosen = projects.find((p) => p.id === pick.project);
  const stageId = chosen?.stages.some((s) => s.id === pick.stage) ? pick.stage : chosen?.stages[0]?.id;
  const link = async () => {
    if (!chosen || !stageId) return;
    const end = chosen.stages.find((s) => s.id === stageId)!.todo_ids.filter((id) => id !== todo.id).length;
    if (await attempt(() => placeTodo(chosen.id, todo.id, stageId, end), onChanged, onError)) setMode(null);
  };
  const create = async () => {
    if (await attempt(() => send("/api/projects", "POST", { name, start, end, stages: stageLines(stages), todo_id: todo.id }), onChanged, onError)) setMode(null);
  };
  return (
    <div className="text-xs text-white/50">
      <div className="flex flex-wrap items-center gap-2">
        <span>프로젝트</span>
        {at ? (
          <span className="min-w-0 break-keep text-sm text-white/85">
            {at.project.name} <span className="text-white/45">›</span> {at.stage.name}
          </span>
        ) : (
          <span className="text-sm text-white/45">연결 안 됨</span>
        )}
        <span className="flex-1" />
        <button type="button" className={quiet} aria-expanded={mode === "link"} disabled={!projects.length} title={projects.length ? undefined : "프로젝트가 아직 없습니다"} onClick={() => setMode(mode === "link" ? null : "link")}>
          <Link2 size={12} aria-hidden /> {at ? "위치 변경" : "기존 프로젝트에 연결"}
        </button>
        {at ? (
          <button type="button" className={quiet} title="할 일 목록·캘린더·기록은 그대로 두고 프로젝트 연결만 풉니다" onClick={() => attempt(() => send(`/api/projects/${at.project.id}/todos/${todo.id}`, "DELETE"), onChanged, onError)}>
            프로젝트에서 빼기
          </button>
        ) : (
          <button type="button" className={quiet} aria-expanded={mode === "new"} onClick={() => setMode(mode === "new" ? null : "new")}>
            <FolderPlus size={12} aria-hidden /> 이 업무로 새 프로젝트 만들기
          </button>
        )}
      </div>
      {mode === "link" && (
        <div className="anim-rise mt-1.5 flex flex-wrap gap-2 rounded-md border border-white/[0.1] p-2">
          <select aria-label="프로젝트" className={cn(input, "w-auto min-w-0 flex-1")} value={pick.project} onChange={(e) => setPick({ project: e.target.value, stage: "" })}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select aria-label="단계" className={cn(input, "w-auto min-w-0 flex-1")} value={stageId ?? ""} onChange={(e) => setPick({ ...pick, stage: e.target.value })}>
            {chosen?.stages.map((s, i) => (
              <option key={s.id} value={s.id}>
                {i + 1}. {s.name}
              </option>
            ))}
          </select>
          <button type="button" className={quiet} disabled={!stageId} onClick={link}>
            이 단계 끝에 연결
          </button>
        </div>
      )}
      {mode === "new" && (
        <div className="anim-rise mt-1.5 space-y-2 rounded-md border border-white/[0.1] p-2">
          <label className="block">
            프로젝트 이름
            <input className={cn(input, "mt-1")} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => enter(e, create)} />
          </label>
          <label className="block">
            큰 단계 (한 줄에 하나) · 이 업무는 첫 단계의 첫 업무가 됩니다
            <textarea rows={3} className={cn(input, "mt-1 resize-y")} value={stages} onChange={(e) => setStages(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1">
              시작일
              <input type="date" required className={cn(input, "w-36")} value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label className="flex items-center gap-1">
              종료일
              <input type="date" required className={cn(input, "w-36")} value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          <div className="flex items-center justify-end gap-2">
            {!todo.due ? <span className="mr-auto text-red-300 light:text-red-700">프로젝트 업무는 날짜가 있어야 합니다. 먼저 이 업무의 마감일을 정하세요.</span> : !ranged && <span className="mr-auto text-red-300 light:text-red-700">기간은 이 업무의 마감일({todo.due})을 포함해야 합니다.</span>}
            <button type="button" className={quiet} disabled={!name.trim() || !stageLines(stages).length || !ranged} onClick={create}>
              만들기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
