import type { Todo } from "./todo-detail";

/** Resolve notification IDs against freshly loaded state, without copying stale task fields. */
export function resolvePetTodos(ids: readonly string[], todos: readonly Todo[]): { todos: Todo[]; missing: number } {
  const byId = new Map(todos.map((todo) => [todo.id, todo]));
  const resolved: Todo[] = [];
  let missing = 0;
  for (const id of new Set(ids)) {
    const todo = byId.get(id);
    if (todo) resolved.push(todo);
    else missing += 1;
  }
  return { todos: resolved, missing };
}
