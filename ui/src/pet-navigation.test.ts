import assert from "node:assert/strict";
import { resolvePetTodos } from "./pet-navigation.ts";
import type { Todo } from "./todo-detail";

const todo = (id: string, patch: Partial<Todo> = {}): Todo => ({
  id,
  title: "같은 업무 제목",
  capture_id: "capture-original",
  due: "2026-12-02",
  sender: "담당자",
  method: "전자결재",
  contact: null,
  detail: "입력해 둔 비고",
  done: false,
  done_at: null,
  done_note: null,
  priority: 3,
  repeat: null,
  created_at: "2026-12-01T00:00:00Z",
  ...patch,
});

const first = todo("original");
const sameTitle = todo("another");
const renamed = todo("renamed", { title: "알림 후 수정한 업무 제목", due: "2026-12-07", detail: "최신 입력 정보" });
const completed = todo("completed", { done: true, done_at: "2026-12-02T01:00:00Z", done_note: "완료한 기록" });
const state = Object.freeze([Object.freeze(first), Object.freeze(sameTitle), Object.freeze(renamed), Object.freeze(completed)]);

assert.deepEqual(resolvePetTodos([], state), { todos: [], missing: 0 }, "a generic reaction never chooses an arbitrary task");

const exact = resolvePetTodos([sameTitle.id], state);
assert.equal(exact.todos.length, 1);
assert.equal(exact.todos[0], sameTitle, "same titles cannot redirect a notification to another task");
assert.equal(exact.missing, 0);

const latest = resolvePetTodos([renamed.id], state);
assert.equal(latest.todos[0], renamed, "return the current original object, including renamed title and changed date");
assert.equal(latest.todos[0].detail, "최신 입력 정보");

const finished = resolvePetTodos([completed.id], state);
assert.equal(finished.todos[0], completed, "completion after an alert does not make its details disappear");
assert.equal(finished.todos[0].done_note, "완료한 기록");

const grouped = resolvePetTodos([renamed.id, first.id, renamed.id, "deleted", "deleted"], state);
assert.deepEqual(grouped.todos, [renamed, first], "grouped alerts preserve their target order without duplicate rows or unrelated tasks");
assert.equal(grouped.missing, 1, "count missing tasks once even when requested repeatedly");
assert.deepEqual(resolvePetTodos(["deleted"], state), { todos: [], missing: 1 }, "deleted target never opens a blank task or a similarly named task");
assert.deepEqual(resolvePetTodos([first.id], []), { todos: [], missing: 1 }, "empty latest state never re-creates a task from notification data");
assert.equal(state.length, 4, "resolution does not mutate application state");

console.log("pet-navigation ok");
