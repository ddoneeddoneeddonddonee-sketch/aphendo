import assert from "node:assert/strict";
import { edit, fromWire, hasDone, isDocument, problem, taskCount, todayLocal, toWire } from "./draft.ts";

const wire = {
  name: "AX브릿지",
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
d = edit.addStage(d);
assert.equal(problem(d), "이름이 빈 단계가 있습니다");
d = edit.renameStage(d, 2, "정산");
assert.equal(problem(d), null);
assert.equal(problem(edit.name(d, " ")), "프로젝트 이름을 입력하세요");

assert.deepEqual(["계획.PDF", "계획.hwpx", "계획.hwp", "계획.docx", "hwpx"].map(isDocument), [true, true, true, false, false]);
console.log("draft ok");
