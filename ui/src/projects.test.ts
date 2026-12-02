import assert from "node:assert/strict";
import { fromWire } from "./draft.ts";
import { clampTo, currentStages, defaultDue, inPeriod, locate, periodOf, records, stageLines, sameTask, stageStates, step, summary, tasksOf, type Project } from "./projects.ts";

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
const range = periodOf({ start: "2026-08-01", end: "2027-02-28" })!;
assert.deepEqual([periodOf({}), periodOf({ start: "2026-08-01" }), periodOf({ start: "2027-01-01", end: "2026-01-01" }), periodOf(undefined)], [null, null, null, null], "an old or broken project has no period");
assert.deepEqual(["2026-07-31", "2026-08-01", "2027-02-28", "2027-03-01"].map((d) => inPeriod(range, d)), [false, true, true, false]);
assert.deepEqual(["2026-01-01", "2026-09-09", "2028-01-01"].map((d) => clampTo(range, d)), ["2026-08-01", "2026-09-09", "2027-02-28"]);
const dated = new Map([["a", { due: "2026-09-10" }], ["b", { due: null }], ["c", { due: "2026-10-05" }], ["d", { due: "2030-01-01" }]]);
assert.equal(defaultDue(range, { id: "s", name: "s", todo_ids: ["a", "b", "c", "b"] }, dated), "2026-10-05", "the stage's last dated task");
assert.equal(defaultDue(range, { id: "s", name: "s", todo_ids: [] }, dated), "2026-08-01", "an empty stage starts at the period's start");
assert.equal(defaultDue(range, { id: "s", name: "s", todo_ids: ["a", "d"] }, dated), "2026-08-01", "a last date outside the period is not offered");

console.log("projects ok");

{
  const ax = fromWire(
    {
      name: "AX브릿지",
      stages: [
        { name: "사전 요구도 조사", tasks: [{ title: "요구도 조사", due: "2026-07-10", detail: null }] },
        { name: "교과목 개발 및 정산", tasks: [{ title: "교과목 개발", due: "2026-08-19", detail: null }, { title: "중간 점검", due: "2026-08-31", detail: null }, { title: "정산 서류 제출", due: "2026-12-31", detail: null }] },
        { name: "결과 보고", tasks: [{ title: "결과 보고서", due: "2027-01-15", detail: null }] },
      ],
    },
    "2026-12-01",
  );
  const todos = ax.stages.flatMap((s) => s.tasks).map((t) => ({ id: t.key, done: t.done }));
  const project: Project = { id: "ax", name: ax.name, created_at: "", stages: ax.stages.map((s) => ({ id: s.key, name: s.name, todo_ids: s.tasks.map((t) => t.key) })) };
  const now = currentStages(project, new Map(todos.map((t) => [t.id, t])));
  assert.deepEqual(now.map((id) => project.stages.find((s) => s.id === id)?.name), ["교과목 개발 및 정산"], "past-due tasks created done leave the stage in progress as current");
}

{
  const named = new Map([{ id: "a", title: "예산 계획서  취합", done: false }, { id: "c", title: "Final Report", done: false }].map((t) => [t.id, t]));
  assert.equal(sameTask(p, named, "예산계획서 취합")?.id, "a", "spacing does not make a task new");
  assert.equal(sameTask(p, named, " final report ")?.id, "c", "nor does case, and it looks in every stage");
  assert.equal(sameTask(p, named, "예산 계획서 검토"), undefined);
}
