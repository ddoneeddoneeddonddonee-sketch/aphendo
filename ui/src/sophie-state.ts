export type SophieSuggestion = { title: string; detail: string; due: string | null };
export type SophieReply = {
  reply: string;
  todo_ids: string[];
  suggestions: SophieSuggestion[];
  mode: "ai" | "local";
  notice?: string;
};
export type ConversationTurn = {
  id: number;
  message: string;
  status: "pending" | "ok" | "error";
  response?: SophieReply;
  error?: string;
};

/** Failed and in-flight requests must not become facts in the next conversation. */
export function conversationHistory(turns: ConversationTurn[]) {
  return turns.filter((turn) => turn.status === "ok" && turn.response).flatMap((turn) => [
    { role: "user" as const, content: turn.message.slice(0, 4000) },
    { role: "assistant" as const, content: turn.response!.reply.slice(0, 4000) },
  ]).slice(-20);
}

/** Keep the local calendar date; UTC can be the previous day on a Korean desktop. */
export function localToday(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function readSophieReply(value: unknown): SophieReply {
  if (!value || typeof value !== "object") throw new Error("답변 형식을 읽을 수 없습니다. 다시 시도해주세요.");
  const body = value as Record<string, unknown>;
  if (typeof body.reply !== "string" || !Array.isArray(body.todo_ids) || !Array.isArray(body.suggestions) || !["ai", "local"].includes(String(body.mode))) {
    throw new Error("답변 형식을 읽을 수 없습니다. 다시 시도해주세요.");
  }
  return {
    reply: body.reply,
    todo_ids: [...new Set(body.todo_ids.filter((id): id is string => typeof id === "string" && !!id))],
    suggestions: body.suggestions.filter((item): item is SophieSuggestion => {
      if (!item || typeof item !== "object") return false;
      const s = item as Record<string, unknown>;
      return typeof s.title === "string" && !!s.title.trim() && typeof s.detail === "string" && (s.due === null || typeof s.due === "string");
    }).slice(0, 6),
    mode: body.mode as SophieReply["mode"],
    notice: typeof body.notice === "string" ? body.notice : undefined,
  };
}
