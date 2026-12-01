import { API } from "./api";

/** The parsed body on success (null for 204); throws with the server's own message otherwise. */
export async function send<T = null>(path: string, method: string, body?: object): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body && JSON.stringify(body),
  }).catch(() => null);
  if (!r) throw new Error("로컬 서버에 연결할 수 없습니다.");
  if (!r.ok) throw new Error((await r.text()) || `요청 실패 (${r.status})`);
  return (r.status === 204 ? null : await r.json()) as T;
}

export const placeTodo = (projectId: string, todoId: string, stageId: string, index: number) =>
  send(`/api/projects/${projectId}/place`, "PUT", { todo_id: todoId, stage_id: stageId, index });
