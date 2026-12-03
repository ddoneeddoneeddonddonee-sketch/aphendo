import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, isSameWeek, isWithinInterval, startOfDay, startOfMonth, startOfWeek } from "date-fns";

export type CalendarView = "month" | "week" | "day";

/** Keep a selected date while it belongs to the visible calendar, including month overflow cells. */
export function calendarFocus(view: CalendarView, cursor: Date, selected: Date): Date {
  if (view === "day") return selected;
  const visible = view === "week"
    ? isSameWeek(cursor, selected, { weekStartsOn: 1 })
    : isWithinInterval(selected, { start: startOfWeek(startOfMonth(cursor)), end: endOfWeek(endOfMonth(cursor)) });
  return visible ? selected : cursor;
}

export function stepCalendar(view: CalendarView, cursor: Date, selected: Date, amount: number) {
  // Month navigation keeps its existing independently selected day.
  if (view === "month") return { cursor: addMonths(startOfMonth(cursor), amount), selected };
  const from = calendarFocus(view, cursor, selected);
  const next = startOfDay(view === "day" ? addDays(from, amount) : addWeeks(from, amount));
  return { cursor: next, selected: next };
}
