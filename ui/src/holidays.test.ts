import assert from "node:assert/strict";
import { dayInfo, dayTone } from "./holidays.ts";

assert.equal(dayTone("2026-09-25"), "holiday", "추석 is red");
assert.equal(dayInfo("2026-09-25")?.name, "추석");
assert.equal(dayTone("2026-09-26"), "holiday", "a holiday on a Saturday stays red, not blue");
assert.equal(dayTone("2026-05-25"), "holiday", "substitute holiday is red");
assert.equal(dayInfo("2026-05-25")?.kind, "substitute");
assert.equal(dayTone("2027-02-09"), "holiday", "설날 substitute 2027");
assert.equal(dayTone("2026-11-29"), "sunday");
assert.equal(dayTone("2026-11-28"), "saturday");
assert.equal(dayTone("2026-11-30"), null, "plain Monday");
assert.equal(dayTone(new Date(2026, 9, 5)), "holiday", "accepts a local Date");

for (const y of [2026, 2027]) {
  assert.equal(dayInfo(`${y}-05-28`)?.kind, "anniversary");
  assert.equal(dayInfo(`${y}-05-28`)?.name, "동서대학교 개교기념일");
}
assert.equal(dayTone("2026-05-28"), null, "개교기념일 (Thursday) is not colored");
assert.equal(dayTone("2027-05-28"), null, "개교기념일 (Friday) is not colored");
assert.equal(dayTone("2028-05-28"), "sunday", "개교기념일 keeps the weekend color but is still labeled");
assert.equal(dayInfo("2028-05-28")?.kind, "anniversary");
assert.equal(dayInfo("2026-05-27"), null);
assert.equal(dayTone("2025-01-01"), null, "unconfirmed years have no holiday table");
