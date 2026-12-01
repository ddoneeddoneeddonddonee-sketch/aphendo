import assert from "node:assert/strict";
import { edit, fromWire, isDocument, problem, taskCount, toWire } from "./draft.ts";

const wire = {
  name: "AX브릿지",
  stages: [
    { name: "예산 계획", tasks: [{ title: "계획서 제출", due: "2026-08-31", detail: "일정: 26.08.31." }] },
    { name: "교과목 개발", tasks: [{ title: "교과목 개발", due: null, detail: null }, { title: "중간 점검", due: "2026-10-15", detail: null }] },
    { name: "결과 보고", tasks: [] },
  ],
};
const names = (d: ReturnType<typeof fromWire>) => d.stages.map((s) => `${s.name}:${s.tasks.map((t) => t.title).join(",")}`);

let d = fromWire(wire);
assert.deepEqual(toWire(d), wire, "an untouched draft goes back as it came");
assert.equal(taskCount(d), 3);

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
