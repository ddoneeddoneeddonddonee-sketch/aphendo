import assert from "node:assert/strict";
import { dateProblem, dateProblems, edit, fromWire, hasDone, isDocument, problem, taskCount, todayLocal, toWire } from "./draft.ts";

const wire = {
  name: "AX브릿지",
  period: { start: "2026-08-01", end: "2027-02-28" },
  stages: [
    { name: "예산 계획", tasks: [{ title: "계획서 제출", due: "2026-08-31", detail: "일정: 26.08.31." }] },
    { name: "교과목 개발", tasks: [{ title: "교과목 개발", due: null, detail: null }, { title: "중간 점검", due: "2026-10-15", detail: null }] },
    { name: "결과 보고", tasks: [] },
  ],
};
const names = (d: ReturnType<typeof fromWire>) => d.stages.map((s) => `${s.name}:${s.tasks.map((t) => t.title).join(",")}`);

const TODAY = "2026-12-01";
let d = fromWire(wire, TODAY);
const withDone = (w: typeof wire, flags: boolean[]) => ({ ...w, stages: w.stages.map((s) => ({ ...s, tasks: s.tasks.map((t) => ({ ...t, done: flags.shift()! })) })) });
assert.deepEqual(toWire(d), withDone(wire, [true, false, true]), "an untouched draft goes back as it came, with past-due tasks marked done");
assert.equal(d.periodFromTasks, false, "the document gave the period");
assert.equal(taskCount(d), 3);

const edge = fromWire({ name: "n", stages: [{ name: "s", tasks: [{ title: "어제", due: "2026-11-30", detail: null }, { title: "오늘", due: TODAY, detail: null }, { title: "내일", due: "2026-12-02", detail: null }, { title: "없음", due: null, detail: null }] }] }, TODAY);
assert.deepEqual(edge.stages[0].tasks.map((t) => t.done), [true, false, false, false], "only a due date before today starts done");
assert.equal(hasDone(edge), true);
assert.equal(hasDone(fromWire(wire, "2026-01-01")), false, "nothing past due, nothing pre-checked");
assert.equal(todayLocal(new Date(2026, 0, 5, 23, 59)), "2026-01-05", "local calendar date, zero padded");
let toggled = edit.task(edge, 0, 0, { done: false });
toggled = edit.task(toggled, 0, 2, { done: true });
assert.deepEqual(toggled.stages[0].tasks.map((t) => t.done), [false, false, true, false], "ticking is an ordinary edit");
assert.deepEqual(toWire(toggled).stages[0].tasks.map((t) => t.done), [false, false, true, false], "the choice goes out with the import");
assert.equal(taskCount(toggled), 4, "done tasks still count");

d = edit.moveTask(d, 1, 1, 2);
d = edit.moveStage(d, 2, -1);
d = edit.moveStage(d, 0, -1);
assert.deepEqual(names(d), ["예산 계획:계획서 제출", "결과 보고:중간 점검", "교과목 개발:교과목 개발"], "a moved task lands at the end of its new stage; the first stage cannot go higher");

d = edit.removeStage(edit.renameStage(d, 0, " 예산 "), 2);
assert.deepEqual(names(d), [" 예산 :계획서 제출", "결과 보고:중간 점검"], "a removed stage takes its tasks");
assert.equal(toWire(d).stages[0].name, "예산", "names are trimmed on the way out");

d = edit.addTask(d, 1);
assert.equal(problem(d), "내용이 빈 업무가 있습니다. 쓰거나 지우세요.");
d = edit.task(d, 1, 1, { title: "결과보고서", due: "" });
assert.equal(toWire(d).stages[1].tasks[1].due, null, "a cleared date input is no due date");
assert.equal(problem(d), "날짜가 없거나 기간 밖인 업무 1개를 고치세요", "an undated task blocks the draft");
d = edit.task(d, 1, 1, { due: "2027-03-01" });
assert.equal(problem(d), "날짜가 없거나 기간 밖인 업무 1개를 고치세요", "so does one past the period");
d = edit.period(d, { end: "2027-03-31" });
assert.equal(problem(d), null, "widening the period makes the date fit");
d = edit.addStage(d);
assert.equal(problem(d), "이름이 빈 단계가 있습니다");
assert.equal(problem(edit.renameStage(d, 2, "정산")), null);
d = edit.renameStage(d, 2, "정산");
assert.equal(problem(d), null);
assert.equal(problem(edit.period(d, { start: null })), "프로젝트 기간(시작일·종료일)을 정하세요");
assert.equal(problem(edit.period(d, { start: "2027-04-01" })), "시작일이 종료일보다 늦습니다");
assert.deepEqual(toWire(edit.period(d, { end: "" })).period, { start: "2026-08-01", end: null }, "a cleared end goes out as null");
assert.equal(problem(edit.name(d, " ")), "프로젝트 이름을 입력하세요");

const old = fromWire({ name: "n", stages: [{ name: "a", tasks: [{ title: "x", due: "2026-10-15", detail: null }, { title: "y", due: null, detail: null }] }, { name: "b", tasks: [{ title: "z", due: "2026-08-31", detail: null }, { title: "w", due: "2027-02-26", detail: null }] }] }, TODAY);
assert.deepEqual([old.start, old.end, old.periodFromTasks], ["2026-08-31", "2027-02-26", true], "an older server sends no period: the earliest and latest due stand in");
assert.deepEqual([fromWire({ ...wire, period: null }, TODAY).start, fromWire({ ...wire, period: { start: null, end: null } }, TODAY).end], ["2026-08-31", "2026-10-15"], "a null period, or null ends, fall back too");
const half = fromWire({ ...wire, period: { start: "2026-08-01", end: null } }, TODAY);
assert.deepEqual([half.start, half.end, half.periodFromTasks], ["2026-08-01", "2026-10-15", true], "one known end is kept");
const none = fromWire({ name: "n", stages: [{ name: "a", tasks: [{ title: "x", due: null, detail: null }] }] }, TODAY);
assert.deepEqual([none.start, none.end, problem(none)], [null, null, "프로젝트 기간(시작일·종료일)을 정하세요"], "no dates anywhere: the user must enter a period");
const edges = fromWire(wire, TODAY);
assert.deepEqual(["2026-07-31", "2026-08-01", "2027-02-28", "2027-03-01", null].map((due) => dateProblem(edges, { due })), ["outside", null, null, "outside", "missing"], "both ends of the period are inside");
assert.equal(dateProblems(edges), 1, "the one undated task");
assert.equal(dateProblem(edit.period(edges, { start: null }), { due: "2030-01-01" }), null, "no period yet: only a missing date is a task's own problem");

assert.deepEqual(["계획.PDF", "계획.hwpx", "계획.hwp", "계획.docx", "hwpx"].map(isDocument), [true, true, true, false, false]);
console.log("draft ok");
