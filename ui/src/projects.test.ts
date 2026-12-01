import assert from "node:assert/strict";
import { currentStages, locate, records, stageLines, stageStates, step, summary, tasksOf, type Project } from "./projects.ts";

const open = (id: string) => ({ id, done: false });
const done = (id: string) => ({ id, done: true });

assert.equal(summary([open("a"), done("b"), open("c")]), "업무 3개 · 미완료 2");
assert.equal(summary([done("a"), done("b")]), "업무 2개 · 모두 완료");
assert.equal(summary([]), "업무 없음");

assert.deepEqual(stageStates([[done("a")], [], [open("b"), done("c")], [open("d")], []]), ["done", "done", "current", "upcoming", "upcoming"]);
assert.deepEqual(stageStates([[done("a")], []]), ["done", "upcoming"], "all finished: empty stages are still to come");

const byId = new Map([open("a"), done("b")].map((t) => [t.id, t]));
assert.deepEqual(tasksOf({ id: "s", name: "s", todo_ids: ["b", "gone", "a"] }, byId).map((t) => t.id), ["b", "a"], "ids of deleted todos are skipped");

const p: Project = {
  id: "p",
  name: "브릿지",
  created_at: "",
  stages: [
    { id: "s1", name: "접수", todo_ids: ["a", "b"] },
    { id: "s2", name: "심사", todo_ids: [] },
    { id: "s3", name: "결과", todo_ids: ["c"] },
  ],
};
assert.equal(locate([p], "b")?.stage.name, "접수");
assert.deepEqual(currentStages(p, new Map([done("a"), done("b"), open("c")].map((t) => [t.id, t]))), ["s3"], "the first stage with open work");
assert.equal(locate([p], "b")?.index, 1);
assert.equal(locate([p], "z"), null);
assert.deepEqual(step(p, { stageId: "s1", index: 1 }, -1), { stageId: "s1", index: 0 });
assert.deepEqual(step(p, { stageId: "s1", index: 1 }, 1), { stageId: "s2", index: 0 }, "past the last task: into the next stage");
assert.deepEqual(step(p, { stageId: "s3", index: 0 }, -1), { stageId: "s2", index: 0 }, "past the first task: end of the previous stage");
assert.equal(step(p, { stageId: "s1", index: 0 }, -1), null);
assert.equal(step(p, { stageId: "s3", index: 0 }, 1), null);

const todo = {
  notes: [
    { id: "n1", at: "2026-11-18T01:00:00Z", text: "일정 확인 요청" },
    { id: "n2", at: "2026-11-19T01:00:00Z", text: "지운 댓글", deleted: true },
  ],
  history: [
    { at: "2026-11-17T01:00:00Z", kind: "project_linked" as const, project: "브릿지", stage: "접수" },
    { at: "2026-11-20T01:00:00Z", kind: "note_deleted" as const, note_id: "n2" },
  ],
};
assert.deepEqual(records(todo, "all").map((r) => (r.kind === "note" ? r.note.id : r.change.kind)), ["project_linked", "n1", "note_deleted"]);
assert.deepEqual(records(todo, "notes").map((r) => r.kind), ["note"]);
assert.deepEqual(records(todo, "changes").map((r) => r.kind), ["change", "change"]);
assert.deepEqual(records({}, "all"), [], "todos from before records have none");

assert.deepEqual(stageLines(" 계획·공고 \n\n신청서 접수\n  "), ["계획·공고", "신청서 접수"]);
console.log("projects ok");
