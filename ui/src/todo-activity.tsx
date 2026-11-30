import { useState } from "react";
import { format } from "date-fns";
import { Link2, Pause, Play, Unlink } from "lucide-react";
import { API, type CallNote } from "./api";
import { cn } from "@/lib/utils";
import { describeChange, newestFirst } from "./history";
import type { Todo } from "./todo-detail";

/** Empty string on success, else the text to show. */
async function request(url: string, method: string, body: object): Promise<string> {
  const r = await fetch(`${API}${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (r?.ok) return "";
  return r ? await r.text() : "로컬 서버에 연결할 수 없습니다.";
}

const quiet = "rounded-sm border border-white/[0.12] px-2 py-1 text-xs text-white/70 hover:bg-white/10 disabled:opacity-40";

/** Start or pause work. A done todo has no such state. */
export function ProgressToggle({ todo, onChanged, onError }: { todo: Todo; onChanged: () => void; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (todo.done) return null;
  const on = !!todo.started_at;
  return (
    <div className="flex items-center gap-2 text-xs text-white/50">
      <button
        type="button"
        disabled={busy}
        aria-pressed={on}
        className={cn(quiet, "inline-flex items-center gap-1 transition-colors duration-200", on && "border-orange-500/50 bg-orange-500/10 text-orange-300 light:text-orange-700")}
        onClick={async () => {
          setBusy(true);
          const m = await request(`/api/todos/${todo.id}`, "PATCH", { in_progress: !on });
          setBusy(false);
          onError(m);
          onChanged();
        }}
      >
        {on ? <Pause size={12} aria-hidden /> : <Play size={12} aria-hidden />}
        {on ? "일시정지" : "시작"}
      </button>
      <span>{on ? `진행 중 · ${format(new Date(todo.started_at!), "M/d HH:mm")}부터` : "진행 중이 아님"}</span>
    </div>
  );
}

/** Memos linked to this todo, and a picker to link a memo that has no todo yet. */
export function LinkedCalls({ todo, calls, onChanged, onError }: { todo: Todo; calls: CallNote[]; onChanged: () => void; onError: (m: string) => void }) {
  const [pick, setPick] = useState("");
  const linked = calls.filter((c) => c.todo_id === todo.id);
  const free = calls.filter((c) => !c.todo_id);
  const link = async (id: string, todoId: string | null) => {
    onError(await request(`/api/calls/${id}`, "PATCH", { todo_id: todoId }));
    onChanged();
  };
  if (!linked.length && !free.length) return null;
  return (
    <div className="text-xs text-white/50">
      연결된 통화 메모
      {linked.map((c) => (
        <div key={c.id} className="mt-1 flex items-start gap-2 rounded-sm border border-white/[0.1] bg-white/[0.03] px-2 py-1.5 text-sm text-white">
          <div className="min-w-0 flex-1">
            <span className="font-medium">{c.who || "상대 미기재"}</span>
            <span className="ml-2 text-xs text-white/45">{format(new Date(c.created_at), "M/d HH:mm")}</span>
            {c.memo && <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-white/70">{c.memo}</p>}
          </div>
          <button type="button" className="shrink-0 rounded p-1 text-white/50 hover:bg-white/10 hover:text-white" title="연결 해제" aria-label="통화 메모 연결 해제" onClick={() => link(c.id, null)}>
            <Unlink size={13} />
          </button>
        </div>
      ))}
      {free.length > 0 && (
        <div className="mt-1 flex gap-2">
          <select className="min-w-0 flex-1 rounded-sm border border-white/[0.12] bg-white/[0.03] px-2 py-1.5 text-sm text-white outline-none focus:border-orange-500/60" aria-label="연결할 통화 메모" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">통화 메모 연결…</option>
            {[...free].reverse().map((c) => (
              <option key={c.id} value={c.id}>
                {c.who || "상대 미기재"} · {format(new Date(c.created_at), "M/d")} · {c.memo.slice(0, 20)}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!pick}
            className={cn(quiet, "inline-flex shrink-0 items-center gap-1")}
            onClick={async () => {
              await link(pick, todo.id);
              setPick("");
            }}
          >
            <Link2 size={12} aria-hidden />
            연결
          </button>
        </div>
      )}
    </div>
  );
}

export function HistoryList({ todo }: { todo: Todo }) {
  const rows = newestFirst(todo.history);
  return (
    <div className="text-xs text-white/50">
      변경 이력
      {rows.length ? (
        <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
          {rows.map((c, i) => (
            <li key={`${c.at}-${i}`} className="flex items-baseline gap-2 text-sm text-white/80">
              <span className="w-[6.5rem] shrink-0 text-xs tabular-nums text-white/45">{format(new Date(c.at), "M/d HH:mm")}</span>
              <span className="min-w-0 break-words">{describeChange(c)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-sm text-white/45">아직 기록이 없습니다.</p>
      )}
    </div>
  );
}
