import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronsUpDown, Ellipsis, FileText, FileUp, ListTodo, Plus, Undo2, Workflow, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { API } from "./api";
import { useLayer } from "./layer";
import { send } from "./project-api";
import { ProjectDraftDialog } from "./project-draft";
import { ProjectEdit } from "./project-edit";
import { ProjectMap } from "./project-map";
import { currentStages, locate, periodOf, stageLines, stageStates, tasksOf, type DueSuggestion, type Project, type Suggestion } from "./projects";
import type { Todo } from "./todo-detail";
import { actions } from "./todo-item";

/** What the user is in the middle of on one project. Lives here, above both tabs, so switching tabs keeps it. */
export type Work = {
  /** Open stages; null until the user folds or unfolds one, meaning only the current stage is open. */
  expanded: string[] | null;
  /** The inline add box: where it sits and what is typed so far. */
  draft: { stageId: string; index: number; text: string; due: string } | null;
  /** The task last opened or moved, highlighted in both views. */
  focus: string | null;
  /** Scroll the edit view to this once. */
  reveal: { stageId: string; todoId?: string } | null;
  /** The AI's suggestions per stage id. Not tasks: they are kept here only so a tab switch does not lose them. */
  suggest: Record<string, Suggest>;
};
export type Suggest = { s: "loading" } | { s: "ready"; tasks: Suggestion[]; dues: DueSuggestion[]; fromDocument: boolean };
const FRESH: Work = { expanded: null, draft: null, focus: null, reveal: null, suggest: {} };

/** Runs a change; `action` resolves to the toast text. With `undo`, the toast offers 되돌리기. */
export type Run = (action: () => Promise<string>, undo?: () => Promise<unknown>) => Promise<boolean>;

type Tab = "edit" | "map";
type Toast = { text: string; undo?: () => Promise<unknown>; error?: boolean };

const readSelected = () => {
  try {
    return localStorage.getItem("project");
  } catch {
    return null;
  }
};

const field = "w-full rounded-sm border border-white/[0.15] bg-white/[0.04] px-2 py-1.5 text-sm text-white outline-none focus:border-orange-500/70";

/** `doc`: a document dropped or picked to draft a project from; the draft dialog is open while it is set. */
export function ProjectPage({ projects, todos, onChanged, doc, onDoc }: { projects: Project[]; todos: Todo[]; onChanged: () => Promise<void> | void; doc: File | null; onDoc: (f: File | null) => void }) {
  const [selected, setSelected] = useState(readSelected);
  const project = projects.find((p) => p.id === selected) ?? projects[0];
  const select = (id: string) => {
    setSelected(id);
    try {
      localStorage.setItem("project", id);
    } catch {}
  };
  const [tab, setTab] = useState<Tab>("edit");
  const [works, setWorks] = useState<Record<string, Work>>({});
  const work = (project && works[project.id]) || FRESH;
  const setWork = (f: (w: Work) => Work) => project && setWorks((ws) => ({ ...ws, [project.id]: f(ws[project.id] ?? FRESH) }));
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const byId = useMemo(() => new Map(todos.map((t) => [t.id, t])), [todos]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undo ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const run: Run = async (action, undo) => {
    try {
      const text = await action();
      await onChanged();
      setToast({ text, undo });
      return true;
    } catch (e) {
      await onChanged();
      setToast({ text: (e as Error).message, error: true });
      return false;
    }
  };

  // Each tab keeps its own scroll position in the page's scroller (the app's <main>).
  const root = useRef<HTMLDivElement>(null);
  const scrolls = useRef<Partial<Record<Tab, number>>>({});
  const switchTab = (next: Tab) => {
    const el = root.current?.closest("main");
    if (el) scrolls.current[tab] = el.scrollTop;
    setTab(next);
  };
  useLayoutEffect(() => {
    const el = root.current?.closest("main");
    if (el && !(tab === "edit" && work.reveal)) el.scrollTop = scrolls.current[tab] ?? 0;
  }, [tab]);

  const showInEdit = (stageId: string, todoId?: string) => {
    setWork((w) => ({ ...w, focus: todoId ?? w.focus, reveal: { stageId, todoId }, expanded: [...new Set([...(w.expanded ?? []), stageId, ...currentStages(project, byId)])] }));
    switchTab("edit");
  };

  return (
    <div ref={root} className="mx-auto max-w-4xl px-4 pb-24 pt-5 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {projects.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={p.id === project?.id}
            onClick={() => select(p.id)}
            className={cn("max-w-full truncate rounded-full border px-3 py-1 text-sm", p.id === project?.id ? "border-orange-500/60 bg-orange-500/15 font-semibold text-orange-300 light:text-orange-700" : "border-white/[0.14] text-white/75 hover:bg-white/[0.06]")}
          >
            {p.name}
          </button>
        ))}
        <button type="button" onClick={() => setCreating(!creating)} aria-expanded={creating} className="press-squash inline-flex items-center gap-1 rounded-full border border-dashed border-white/25 px-3 py-1 text-sm text-white/75 hover:bg-white/[0.06]">
          <Plus size={14} aria-hidden /> 새 프로젝트
        </button>
        <label title="계획 문서(PDF·HWP·HWPX)를 넣으면 AI가 단계와 업무 초안을 만듭니다. 끌어다 놓아도 됩니다." className="press-squash inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed border-white/25 px-3 py-1 text-sm text-white/75 focus-within:border-orange-500/70 hover:bg-white/[0.06]">
          <FileUp size={14} aria-hidden /> 문서로 만들기
          <input
            type="file"
            accept=".pdf,.hwpx,.hwp"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) onDoc(f);
            }}
          />
        </label>
      </div>

      {doc && (
        <ProjectDraftDialog
          key={`${doc.name}:${doc.lastModified}:${doc.size}`}
          file={doc}
          onClose={() => onDoc(null)}
          onCreated={async (p, count) => {
            onDoc(null);
            await onChanged();
            select(p.id);
            setCreating(false);
            setToast({ text: `‘${p.name}’ 프로젝트를 만들었습니다 · 업무 ${count}개` });
          }}
        />
      )}

      {creating && (
        <NewProject
          onCancel={() => setCreating(false)}
          onCreate={async (name, start, end, stages) => {
            try {
              const p = await send<Project>("/api/projects", "POST", { name, start, end, stages });
              await onChanged();
              select(p.id);
              setCreating(false);
              return "";
            } catch (e) {
              return (e as Error).message;
            }
          }}
        />
      )}

      {!project ? (
        !creating && (
          <div className="rounded-lg border border-dashed border-white/[0.18] p-6 text-sm text-white/70">
            <p className="font-semibold text-white/90">아직 프로젝트가 없습니다.</p>
            <p className="mt-1">여러 단계를 거치는 업무를 단계별로 묶어 관리합니다. 프로젝트 업무는 할 일 목록·캘린더의 할일과 같은 항목입니다.</p>
            <p className="mt-1">계획 문서(PDF·HWP·HWPX)를 이 화면에 끌어다 놓거나 ‘문서로 만들기’로 고르면 단계와 업무 초안을 만들어 줍니다.</p>
            <button type="button" className="press-squash mt-3 rounded-sm bg-orange-500 px-3 py-1.5 text-sm font-medium text-[#fff] hover:bg-orange-600" onClick={() => setCreating(true)}>
              첫 프로젝트 만들기
            </button>
          </div>
        )
      ) : (
        <>
          <ProjectHeader key={project.id} project={project} byId={byId} run={run} onDeleted={() => setSelected(null)} />
          <div className="mb-4 flex items-end gap-1 border-b border-white/[0.1]">
            {(
              [
                ["edit", "업무 편집", ListTodo],
                ["map", "전체 흐름도", Workflow],
              ] as const
            ).map(([k, label, Icon]) => (
              <button
                key={k}
                type="button"
                aria-pressed={tab === k}
                onClick={() => tab !== k && switchTab(k)}
                className={cn("-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm", tab === k ? "border-orange-500 font-semibold text-white" : "border-transparent text-white/60 hover:text-white/85")}
              >
                <Icon size={15} aria-hidden />
                {label}
              </button>
            ))}
            <span className="flex-1" />
            {tab === "edit" && (
              <button
                type="button"
                className="mb-1 inline-flex items-center gap-1 rounded-sm px-2 py-1 text-xs text-white/65 hover:bg-white/[0.06] hover:text-white"
                onClick={() => {
                  const all = project.stages.map((s) => s.id);
                  const open = work.expanded ?? currentStages(project, byId);
                  setWork((w) => ({ ...w, expanded: open.length === all.length ? [] : all }));
                }}
              >
                <ChevronsUpDown size={13} aria-hidden />
                {(work.expanded ?? currentStages(project, byId)).length === project.stages.length ? "모두 접기" : "모두 펼치기"}
              </button>
            )}
          </div>
          {tab === "edit" ? (
            <ProjectEdit project={project} byId={byId} work={work} setWork={setWork} run={run} />
          ) : (
            <ProjectMap
              project={project}
              byId={byId}
              focus={work.focus}
              onEditStage={(stageId) => showInEdit(stageId)}
              onOpen={(id) => {
                setWork((w) => ({ ...w, focus: id }));
                actions.open(id);
              }}
              onShowInEdit={(id) => {
                const at = locate([project], id);
                if (at) showInEdit(at.stage.id, id);
              }}
            />
          )}
        </>
      )}

      {toast && (
        <div role="status" className={cn("anim-toast fixed bottom-4 left-1/2 z-40 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-md border bg-popup px-3 py-2 text-sm shadow-xl", toast.error ? "border-red-500/50 text-red-300 light:text-red-700" : "border-white/[0.15]")}>
          <span className="break-keep">{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              className="press-squash inline-flex shrink-0 items-center gap-1 rounded-sm px-2 py-1 font-semibold text-orange-300 hover:bg-orange-500/15 light:text-orange-700"
              onClick={async () => {
                const undo = toast.undo!;
                setToast(null);
                run(async () => (await undo(), "되돌렸습니다"));
              }}
            >
              <Undo2 size={14} aria-hidden /> 되돌리기
            </button>
          )}
          <button type="button" className="shrink-0 rounded p-0.5 text-white/50 hover:bg-white/10" aria-label="알림 닫기" onClick={() => setToast(null)}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function ProjectHeader({ project, byId, run, onDeleted }: { project: Project; byId: Map<string, Todo>; run: Run; onDeleted: () => void }) {
  const [mode, setMode] = useState<"menu" | "rename" | "delete" | null>(null);
  const [name, setName] = useState(project.name);
  const tasks = project.stages.map((s) => tasksOf(s, byId));
  const states = stageStates(tasks);
  const now = project.stages[states.indexOf("current")];
  const count = tasks.flat().length;
  return (
    <div className="mb-3 flex flex-wrap items-start gap-x-3 gap-y-1">
      {mode === "rename" ? (
        <input
          autoFocus
          className={cn(field, "min-w-0 flex-1 text-lg font-semibold")}
          aria-label="프로젝트 이름"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => setMode(null)}
          onKeyDown={(e) => {
            if (e.key === "Escape") return e.stopPropagation(), setName(project.name), setMode(null);
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            setMode(null);
            if (name.trim() && name.trim() !== project.name) run(async () => (await send(`/api/projects/${project.id}`, "PATCH", { name }), "프로젝트 이름을 바꿨습니다"));
          }}
        />
      ) : (
        <h1 className="min-w-0 flex-1 break-keep text-xl font-semibold">{project.name}</h1>
      )}
      <span className="mt-1.5 text-sm text-white/65">{now ? `현재 · ${now.name}` : count ? "모든 업무 완료" : "업무를 추가해 보세요"}</span>
      <div className="relative">
        <button type="button" aria-label="프로젝트 메뉴" aria-expanded={!!mode} className="rounded p-1.5 text-white/55 hover:bg-white/10 hover:text-white" onClick={() => setMode(mode ? null : "menu")}>
          <Ellipsis size={17} />
        </button>
        {(mode === "menu" || mode === "delete") && (
          <HeaderMenu onClose={() => setMode(null)}>
            {mode === "menu" ? (
              <>
                <button type="button" className="flex w-full rounded-sm px-2.5 py-1.5 text-left hover:bg-white/10" onClick={() => (setName(project.name), setMode("rename"))}>
                  이름 변경
                </button>
                <button type="button" className="flex w-full rounded-sm px-2.5 py-1.5 text-left text-red-300 hover:bg-white/10 light:text-red-700" onClick={() => setMode("delete")}>
                  프로젝트 삭제…
                </button>
              </>
            ) : (
              <div className="space-y-2 p-1.5">
                <p className="break-keep text-sm text-white/85">
                  ‘{project.name}’ 프로젝트를 지울까요? 업무 {count}개는 지우지 않습니다. 할 일 목록과 캘린더에 그대로 남고, 댓글·기록도 유지되며 프로젝트 연결만 풀립니다.
                </p>
                <div className="flex justify-end gap-1.5">
                  <button type="button" data-autofocus className="rounded-sm border border-white/[0.12] px-2.5 py-1 text-sm hover:bg-white/10" onClick={() => setMode(null)}>
                    취소
                  </button>
                  <button
                    type="button"
                    className="rounded-sm bg-red-600 px-2.5 py-1 text-sm font-medium text-[#fff] hover:bg-red-700"
                    onClick={async () => {
                      setMode(null);
                      if (await run(async () => (await send(`/api/projects/${project.id}`, "DELETE"), "프로젝트를 지웠습니다. 업무는 할 일 목록에 남아 있습니다."))) onDeleted();
                    }}
                  >
                    프로젝트 삭제
                  </button>
                </div>
              </div>
            )}
          </HeaderMenu>
        )}
      </div>
      <PeriodRow project={project} run={run} />
      {project.source && (
        <a
          href={`${API}/api/projects/${project.id}/source`}
          download={project.source.filename}
          title="근거 문서 내려받기"
          className="inline-flex max-w-full basis-full items-center gap-1 text-xs text-white/65 hover:text-orange-300 hover:underline light:hover:text-orange-700"
        >
          <FileText size={13} aria-hidden className="shrink-0" />
          <span className="truncate">근거 문서: {project.source.filename}</span>
        </a>
      )}
    </div>
  );
}

/** The project's period as two date inputs. A change is saved once both ends are set and in order; the server
 *  refuses a period that leaves an open task outside it, and the inputs then go back to what is stored. */
function PeriodRow({ project, run }: { project: Project; run: Run }) {
  const [start, setStart] = useState(project.start ?? "");
  const [end, setEnd] = useState(project.end ?? "");
  useEffect(() => {
    setStart(project.start ?? "");
    setEnd(project.end ?? "");
  }, [project.start, project.end]);
  const has = !!periodOf(project);
  // Typing a year passes through years like 0002 on the way; save only once the input has been left alone.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later = (next: { start: string; end: string }) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save(next), 700);
  };
  const save = async (next: { start: string; end: string }) => {
    if (!next.start || !next.end || next.start > next.end || (next.start === project.start && next.end === project.end)) return;
    const was = { start: project.start, end: project.end };
    const ok = await run(
      async () => (await send(`/api/projects/${project.id}`, "PATCH", next), "프로젝트 기간을 바꿨습니다"),
      was.start && was.end ? () => send(`/api/projects/${project.id}`, "PATCH", was) : undefined,
    );
    if (!ok) (setStart(project.start ?? ""), setEnd(project.end ?? ""));
  };
  const input = "rounded-sm border bg-white/[0.04] px-1.5 py-0.5 text-sm tabular-nums text-white outline-none focus:border-orange-500/70";
  return (
    <div data-period className="flex basis-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-white/65">
      <span>프로젝트 기간</span>
      <input
        type="date"
        required
        aria-label="프로젝트 시작일"
        className={cn(input, start ? "border-white/[0.15]" : "border-red-400/70")}
        value={start}
        max={end || undefined}
        onChange={(e) => {
          setStart(e.target.value);
          later({ start: e.target.value, end });
        }}
      />
      <span aria-hidden>~</span>
      <input
        type="date"
        required
        aria-label="프로젝트 종료일"
        className={cn(input, end ? "border-white/[0.15]" : "border-red-400/70")}
        value={end}
        min={start || undefined}
        onChange={(e) => {
          setEnd(e.target.value);
          later({ start, end: e.target.value });
        }}
      />
      {!has && <span className="break-keep text-red-300 light:text-red-700">기간을 정해야 업무 날짜를 추가하거나 바꿀 수 있습니다.</span>}
    </div>
  );
}

function HeaderMenu({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(onClose, ref);
  useEffect(() => {
    const away = (e: PointerEvent) => !ref.current?.parentElement?.contains(e.target as Node) && onClose();
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, []);
  return (
    <div ref={ref} tabIndex={-1} className="anim-pop absolute right-0 top-full z-30 mt-1 w-72 origin-top-right rounded-md border border-white/[0.12] bg-popup p-1.5 text-sm shadow-xl outline-none">
      {children}
    </div>
  );
}

function NewProject({ onCreate, onCancel }: { onCreate: (name: string, start: string, end: string, stages: string[]) => Promise<string>; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [stages, setStages] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useLayer(onCancel, ref);
  const ranged = !!start && !!end && start <= end;
  const submit = async () => {
    const lines = stageLines(stages);
    if (!name.trim()) return setError("프로젝트 이름을 입력하세요");
    if (!lines.length) return setError("단계를 한 줄에 하나씩 입력하세요");
    setError(await onCreate(name, start, end, lines));
  };
  return (
    <div ref={ref} tabIndex={-1} className="anim-rise mb-5 space-y-3 rounded-lg border border-white/[0.14] bg-surface p-4 outline-none">
      <label className="block text-xs text-white/65">
        프로젝트 이름
        <input autoFocus className={cn(field, "mt-1")} value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 2026 브릿지교과목" />
      </label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-xs text-white/65">
          시작일
          <input type="date" required className={cn(field, "mt-1 w-40")} value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} />
        </label>
        <span aria-hidden className="pb-2 text-white/50">~</span>
        <label className="block text-xs text-white/65">
          종료일
          <input type="date" required className={cn(field, "mt-1 w-40")} value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <p className="min-w-0 flex-1 basis-48 pb-1.5 text-xs text-white/55">업무 날짜는 이 기간 안에서만 정할 수 있습니다.</p>
      </div>
      <label className="block text-xs text-white/65">
        큰 단계 (한 줄에 하나, 위에서 아래 순서)
        <textarea rows={5} className={cn(field, "mt-1 resize-y")} value={stages} onChange={(e) => setStages(e.target.value)} placeholder={"계획·공고\n신청서 접수\n심사\n결과 안내"} />
      </label>
      {error && <p className="text-xs text-red-300 light:text-red-700">{error}</p>}
      <div className="flex items-center justify-end gap-2">
        {start && end && start > end && <p className="mr-auto text-xs text-red-300 light:text-red-700">시작일이 종료일보다 늦습니다</p>}
        <button type="button" className="rounded-sm border border-white/[0.12] px-3 py-1.5 text-sm hover:bg-white/10" onClick={onCancel}>
          취소
        </button>
        <button type="button" disabled={!ranged} title={ranged ? undefined : "시작일과 종료일을 정하세요"} className="press-squash rounded-sm bg-orange-500 px-3 py-1.5 text-sm font-medium text-[#fff] hover:bg-orange-600 disabled:opacity-40" onClick={submit}>
          만들기
        </button>
      </div>
    </div>
  );
}
