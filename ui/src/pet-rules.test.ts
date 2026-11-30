import assert from "node:assert/strict";
import { forEnabled, reactions } from "./pet-rules.ts";
import { parsePet } from "./pet-settings.ts";

const todo = (id: string, o: Record<string, unknown> = {}) =>
  ({ id, title: `t-${id}`, due: null, done: false, done_at: null, parent_id: null, created_at: `2026-01-0${id.length}`, ...o }) as never;
const TODAY = "2026-11-30";
const none = () => new Set<string>();
const lines = (rs: ReturnType<typeof reactions>, c: string) => rs.filter((r) => r.character === c).map((r) => r.line);

assert.deepEqual(reactions(null, [todo("a", { done: true })], TODAY, none()), [], "first poll never celebrates an already-done todo");

const finished = reactions(
  [todo("a", { due: "2026-12-01" }), todo("b", { due: "2026-12-05" }), todo("c", { due: "2026-12-02" })],
  [todo("a", { due: "2026-12-01", done: true }), todo("b", { due: "2026-12-05" }), todo("c", { due: "2026-12-02" })],
  TODAY,
  none(),
);
assert.equal(finished.length, 2);
assert.deepEqual(lines(finished, "eaty"), ['좋아, 다음! "t-c"'], "eaty points at the earliest-due open todo");
assert.equal(lines(finished, "sophie").length, 1, "sophie cheers once");

const lastOne = reactions([todo("a")], [todo("a", { done: true })], TODAY, none());
assert.deepEqual(lines(lastOne, "eaty"), ["좋아, 다음!"], "no next todo, no title");

const overdueSet = [todo("o", { due: "2026-11-29" }), todo("kid", { due: "2026-11-01", parent_id: "o" }), todo("fine", { due: TODAY }), todo("d", { due: "2026-11-01", done: true })];
const nag = reactions(overdueSet, overdueSet, TODAY, none());
assert.deepEqual(nag.map((r) => r.key), [`overdue:o:${TODAY}`], "only top-level, open, past-due todos nag");
assert.equal(nag[0].character, "norty");
assert.deepEqual(reactions(overdueSet, overdueSet, TODAY, new Set([`overdue:o:${TODAY}`])), [], "a nag already seen today stays quiet");
assert.ok(reactions(overdueSet, overdueSet, "2026-12-01", new Set([`overdue:o:${TODAY}`])).some((r) => r.key === "overdue:o:2026-12-01"), "it comes back the next day");

const many = Array.from({ length: 6 }, (_, i) => todo(`m${i}`, { due: `2026-11-0${i + 1}` }));
assert.equal(reactions(many, many, TODAY, none()).length, 3, "a backlog nags a few at a time");

const crowded = [todo("x1", { due: "2026-12-03" }), todo("x2", { due: "2026-12-03" }), todo("x3", { due: "2026-12-03" }), todo("x4", { due: "2026-12-03", done: true })];
const busy = reactions(crowded, crowded, TODAY, none());
assert.equal(busy.length, 1);
assert.match(busy[0].line, /12\/03.*3개.*업무 집중/);
assert.ok(!busy[0].line.includes("충돌"));
const far = [todo("y1", { due: "2026-12-20" }), todo("y2", { due: "2026-12-20" }), todo("y3", { due: "2026-12-20" })];
assert.deepEqual(reactions(far, far, TODAY, none()), [], "beyond 7 days is not crowded yet");
const two = [todo("z1", { due: "2026-12-03" }), todo("z2", { due: "2026-12-03" })];
assert.deepEqual(reactions(two, two, TODAY, none()), [], "two is not crowded");

const everyone = reactions([todo("a")], [todo("a", { done: true })], TODAY, none());
assert.deepEqual(forEnabled(everyone, { eaty: false, norty: true, sophie: true }).map((r) => r.character), ["sophie"], "a disabled character says nothing");
assert.deepEqual(forEnabled(everyone, { eaty: false, norty: false, sophie: false }), []);

const dflt = { visible: false, characters: { eaty: true, norty: true, sophie: true } };
assert.deepEqual(parsePet(null), dflt);
assert.deepEqual(parsePet("{not json"), dflt, "corrupt storage falls back to the default");
assert.deepEqual(parsePet('{"visible":true,"characters":{"norty":false,"eaty":"x"}}'), { visible: true, characters: { eaty: true, norty: false, sophie: true } });
console.log("pet-rules ok");
