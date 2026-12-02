import assert from "node:assert/strict";
import { describeChange, type Change } from "./history.ts";

const at = "2026-11-30T00:00:00Z";
const say = (c: Omit<Change, "at"> & Record<string, unknown>) => describeChange({ at, ...c } as Change);

assert.equal(say({ kind: "edited", field: "due", before: "2026-11-05", after: "2026-11-12" }), "마감 11/05 → 11/12");
assert.equal(say({ kind: "edited", field: "due", before: null, after: "2026-11-12" }), "마감 없음 → 11/12");
assert.equal(say({ kind: "edited", field: "priority", before: "1", after: "3" }), "중요도 1 → 3");
assert.equal(say({ kind: "edited", field: "repeat", before: null, after: "weekly" }), "반복 없음 → 매주");
assert.equal(say({ kind: "edited", field: "detail", before: "a", after: "b" }), "비고 수정");
assert.equal(say({ kind: "edited", field: "future", before: null, after: "b" }), "future 수정", "an unknown field still reads");
assert.equal(say({ kind: "started" }), "시작");
assert.equal(say({ kind: "paused" }), "일시정지");
assert.equal(say({ kind: "done", done_on: "2026-11-30" }), "완료 11/30");
assert.equal(say({ kind: "reopened" }), "완료 취소: 완료 → 진행 전");
assert.equal(say({ kind: "edited", field: "title", before: "심사지", after: "심사지 작성" }), "업무내용 변경: 심사지 → 심사지 작성");
assert.equal(say({ kind: "stage_moved", project: "브릿지", from: "신청서 접수", to: "심사" }), "소속 구간 변경: 신청서 접수 → 심사");
assert.equal(say({ kind: "project_linked", project: "브릿지", stage: "심사" }), "프로젝트 연결: 브릿지 · 심사");
assert.equal(say({ kind: "project_unlinked", project: "브릿지" }), "프로젝트에서 빠짐: 브릿지");
assert.equal(say({ kind: "checklist_checked", text: "배점 확인", done: false }), "세부 항목 완료 취소: 배점 확인");
assert.equal(say({ kind: "edited", field: "checklist", before: "배점", after: "배점 확인" }), "세부 항목 변경: 배점 → 배점 확인");
assert.equal(say({ kind: "note_deleted", note_id: "n" }), "댓글 삭제");
assert.equal(say({ kind: "call_linked", call_id: "c" }), "통화 메모 연결");
assert.equal(say({ kind: "split", child_ids: ["a", "b", "c"] }), "하위 할일 3개 추가");
console.log("history ok");
