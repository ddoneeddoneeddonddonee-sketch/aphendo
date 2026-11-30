/** Mirrors core's `ChangeKind`: the server tags each entry with `kind`. */
export type ChangeKind =
  | { kind: "edited"; field: string; before: string | null; after: string | null }
  | { kind: "started" }
  | { kind: "paused" }
  | { kind: "done"; done_on: string }
  | { kind: "reopened" }
  | { kind: "call_linked"; call_id: string }
  | { kind: "split"; child_ids: string[] };
export type Change = { at: string } & ChangeKind;

const md = (day: string) => `${day.slice(5, 7)}/${day.slice(8, 10)}`;

const FIELD_LABEL: Record<string, string> = { title: "업무내용", sender: "발신자", method: "제출방법", contact: "담당자", detail: "비고", priority: "중요도", repeat: "반복" };
const REPEAT_NAME: Record<string, string> = { weekly: "매주", monthly: "매월" };

function edited(c: Extract<ChangeKind, { kind: "edited" }>) {
  const val = (v: string | null) => (v === null ? "없음" : v);
  switch (c.field) {
    case "due":
      return `마감 ${c.before ? md(c.before) : "없음"} → ${c.after ? md(c.after) : "없음"}`;
    case "priority":
      return `중요도 ${val(c.before)} → ${val(c.after)}`;
    case "repeat":
      return `반복 ${REPEAT_NAME[c.before ?? ""] ?? "없음"} → ${REPEAT_NAME[c.after ?? ""] ?? "없음"}`;
    default:
      return `${FIELD_LABEL[c.field] ?? c.field} 수정`;
  }
}

/** One row per ChangeKind. A new kind from the server fails to compile here until it gets a sentence. */
const SENTENCE: { [K in ChangeKind["kind"]]: (c: Extract<ChangeKind, { kind: K }>) => string } = {
  edited,
  started: () => "시작",
  paused: () => "일시정지",
  done: (c) => `완료 ${md(c.done_on)}`,
  reopened: () => "다시 열기",
  call_linked: () => "통화 메모 연결",
  split: (c) => `하위 할일 ${c.child_ids.length}개 추가`,
};

export const describeChange = <K extends ChangeKind["kind"]>(c: Extract<ChangeKind, { kind: K }>): string => (SENTENCE[c.kind as K] as (c: ChangeKind) => string)(c);

/** Newest first. Entries arrive oldest first and may share a timestamp, so reversing keeps their order. */
export const newestFirst = (h: readonly Change[] | undefined): Change[] => [...(h ?? [])].reverse();
