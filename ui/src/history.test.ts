import assert from "node:assert/strict";
import { describeChange, newestFirst, type Change } from "./history.ts";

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
assert.equal(say({ kind: "reopened" }), "다시 열기");
assert.equal(say({ kind: "call_linked", call_id: "c" }), "통화 메모 연결");
assert.equal(say({ kind: "split", child_ids: ["a", "b", "c"] }), "하위 할일 3개 추가");
assert.deepEqual(newestFirst(undefined), [], "servers before history send none");
assert.deepEqual(newestFirst([{ at, kind: "started" }, { at, kind: "paused" }]).map((c) => c.kind), ["paused", "started"]);
console.log("history ok");
