import assert from "node:assert/strict";
import { format, parseISO } from "date-fns";
import { calendarFocus, stepCalendar } from "./calendar-view.ts";

const date = parseISO;
const key = (d: Date) => format(d, "yyyy-MM-dd");
assert.equal(key(calendarFocus("week", date("2026-11-30"), date("2026-12-03"))), "2026-12-03", "cross-month week keeps the chosen day");
assert.equal(key(calendarFocus("week", date("2026-12-14"), date("2026-12-03"))), "2026-12-14", "switching to day cannot jump back to an old week in the same month");
assert.equal(key(calendarFocus("month", date("2026-11-01"), date("2026-12-01"))), "2026-12-01", "a clicked overflow cell keeps its date on switching views");
assert.equal(key(calendarFocus("month", date("2027-02-01"), date("2026-12-03"))), "2027-02-01", "navigating months must not reopen an invisible old selection");

const sunday = stepCalendar("day", date("2026-12-04"), date("2026-12-05"), 1);
assert.equal(key(sunday.selected), "2026-12-06", "daily navigation includes weekends");
assert.equal(key(sunday.cursor), key(sunday.selected), "heading and selected task list use the same day");
assert.equal(key(stepCalendar("day", date("2026-12-31"), date("2026-12-31"), 1).selected), "2027-01-01");
assert.equal(key(stepCalendar("day", date("2027-01-01"), date("2027-01-01"), -1).selected), "2026-12-31");
assert.equal(key(stepCalendar("week", date("2026-12-28"), date("2026-12-31"), 1).selected), "2027-01-07", "week navigation preserves weekday across years");
const selected = date("2026-12-31");
const month = stepCalendar("month", date("2027-01-31"), selected, 1);
assert.equal(key(month.cursor), "2027-02-01");
assert.equal(month.selected, selected, "month navigation behavior remains unchanged");
assert.equal(key(selected), "2026-12-31", "navigation never mutates the caller's dates");
console.log("calendar view navigation ok");
