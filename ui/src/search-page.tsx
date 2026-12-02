import { useEffect, useRef, useState } from "react";
import { ChevronRight, LoaderCircle, Search, X } from "lucide-react";
import { API } from "./api";
import type { Todo } from "./todo-detail";
import "./sophie.css";

type SearchResult = { todo: Todo; project_names: string[]; match_excerpt: string };
type Status = "all" | "incomplete" | "complete";
const FILTERS: [Status, string][] = [["all", "전체"], ["incomplete", "미완료"], ["complete", "완료"]];

export function SearchPage({ onOpen, refreshKey }: { onOpen: (id: string) => void; refreshKey?: unknown }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("all");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [total, setTotal] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const criteria = useRef("");
  const term = query.trim();

  useEffect(() => {
    const token = ++request.current;
    const controller = new AbortController();
    setError("");
    const nextCriteria = `${status}\n${term}`;
    if (criteria.current !== nextCriteria) {
      criteria.current = nextCriteria;
      setResults([]);
      setTotal(0);
    }
    if (!term) { setPending(false); return; }
    setPending(true);
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`${API}/api/search?${new URLSearchParams({ q: term, status })}`, { signal: controller.signal });
        if (!response.ok) throw new Error("검색 결과를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.");
        const body = await response.json() as { results: SearchResult[]; total: number };
        if (!Array.isArray(body.results)) throw new Error("검색 결과를 읽지 못했습니다.");
        if (request.current === token && !controller.signal.aborted) {
          setResults(body.results);
          setTotal(body.total);
        }
      } catch (e) {
        if (!controller.signal.aborted && request.current === token) setError(e instanceof Error ? e.message : "검색에 실패했습니다.");
      } finally {
        if (!controller.signal.aborted && request.current === token) setPending(false);
      }
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [term, status, refreshKey, retry]);

  return <section className="task-search" aria-labelledby="task-search-title">
    <header className="task-search-heading">
      <h1 id="task-search-title">업무 검색</h1>
      <p>제목, 상세 내용, 메모, 담당자와 프로젝트를 검색합니다.</p>
    </header>
    <div className="task-search-field">
      <Search size={19} aria-hidden />
      <input ref={input} autoFocus maxLength={500} aria-label="업무 검색어" placeholder="어떤 업무를 찾으세요?" value={query} onChange={(e) => setQuery(e.target.value)} />
      {query && <button type="button" aria-label="검색어 지우기" onClick={() => { setQuery(""); input.current?.focus(); }}><X size={17} /></button>}
    </div>
    <div className="task-search-filters" role="group" aria-label="업무 완료 상태">
      {FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}>{label}</button>)}
      <span>AI 연결 없이 검색</span>
    </div>
    <div className="task-search-results" aria-busy={pending}>
      {!term && <div className="task-search-empty"><Search size={27} aria-hidden /><p>기억나는 단어부터 입력해보세요.</p><small>예: 브릿지교과목, 심사위원, 평가표</small></div>}
      {term && pending && results.length === 0 && <p className="task-search-message" role="status"><LoaderCircle size={16} className="sophie-spinner" aria-hidden />업무를 찾고 있습니다.</p>}
      {error && <div className="task-search-message" role="alert">{error}<button type="button" onClick={() => setRetry((n) => n + 1)}>다시 시도</button></div>}
      {term && (!pending || results.length > 0) && !error && <>
        <p className="task-search-count" role="status">검색 결과 <strong>{total}개</strong>{total > results.length && ` 중 ${results.length}개 표시`}{pending && <span className="task-search-refresh"> · 갱신 중</span>}</p>
        {results.length === 0 && <div className="task-search-empty"><p>일치하는 업무가 없습니다.</p><small>검색어를 짧게 바꾸거나 완료 상태를 ‘전체’로 바꿔보세요.</small></div>}
        <ul className="task-search-list">
          {results.map(({ todo, project_names, match_excerpt }) => <li key={todo.id}>
            <button type="button" className="task-search-result" onClick={() => onOpen(todo.id)}>
              <span className={`sophie-status ${todo.done ? "is-done" : todo.started_at ? "is-working" : ""}`}>{todo.done ? "완료" : todo.started_at ? "진행 중" : "미완료"}</span>
              <span className="task-search-result-content">
                <strong>{todo.title}</strong>
                <span className="task-search-result-meta">{project_names.length ? `${project_names.join(" · ")} · ` : ""}{todo.due ? `마감 ${todo.due}` : "마감일 없음"}{todo.priority > 0 ? ` · ${"★".repeat(Math.min(3, todo.priority))}` : ""}</span>
                {match_excerpt && match_excerpt.trim() !== todo.title.trim() && <span className="task-search-excerpt">{match_excerpt}</span>}
              </span>
              <ChevronRight size={17} aria-hidden />
            </button>
          </li>)}
        </ul>
      </>}
    </div>
  </section>;
}
