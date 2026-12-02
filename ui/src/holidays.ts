export type DayKind = "public" | "substitute" | "anniversary";
export type DayInfo = { name: string; kind: DayKind };
export type Tone = "holiday" | "sunday" | "saturday";

// Source: 한국천문연구원 특일정보 https://astro.kasi.re.kr/life/post/calendarData?year=2026 (and year=2027).
// A year missing from this table has no public holidays until it is confirmed and added.
const pub = (name: string): DayInfo => ({ name, kind: "public" });
const sub = (of: string): DayInfo => ({ name: `대체공휴일(${of})`, kind: "substitute" });

const PUBLIC: Record<string, DayInfo> = {
  "2026-01-01": pub("신정"),
  "2026-02-16": pub("설날 연휴"),
  "2026-02-17": pub("설날"),
  "2026-02-18": pub("설날 연휴"),
  "2026-03-01": pub("삼일절"),
  "2026-03-02": sub("삼일절"),
  "2026-05-05": pub("어린이날"),
  "2026-05-24": pub("부처님오신날"),
  "2026-05-25": sub("부처님오신날"),
  "2026-06-03": pub("전국동시지방선거"),
  "2026-06-06": pub("현충일"),
  "2026-07-17": pub("제헌절"),
  "2026-08-15": pub("광복절"),
  "2026-08-17": sub("광복절"),
  "2026-09-24": pub("추석 연휴"),
  "2026-09-25": pub("추석"),
  "2026-09-26": pub("추석 연휴"),
  "2026-10-03": pub("개천절"),
  "2026-10-05": sub("개천절"),
  "2026-10-09": pub("한글날"),
  "2026-12-25": pub("기독탄신일"),

  "2027-01-01": pub("신정"),
  "2027-02-06": pub("설날 연휴"),
  "2027-02-07": pub("설날"),
  "2027-02-08": pub("설날 연휴"),
  "2027-02-09": sub("설날"),
  "2027-03-01": pub("삼일절"),
  "2027-05-01": pub("노동절"),
  "2027-05-03": sub("노동절"),
  "2027-05-05": pub("어린이날"),
  "2027-05-13": pub("부처님오신날"),
  "2027-06-06": pub("현충일"),
  "2027-07-17": pub("제헌절"),
  "2027-07-19": sub("제헌절"),
  "2027-08-15": pub("광복절"),
  "2027-08-16": sub("광복절"),
  "2027-09-14": pub("추석 연휴"),
  "2027-09-15": pub("추석"),
  "2027-09-16": pub("추석 연휴"),
  "2027-10-03": pub("개천절"),
  "2027-10-04": sub("개천절"),
  "2027-10-09": pub("한글날"),
  "2027-10-11": sub("한글날"),
  "2027-12-25": pub("기독탄신일"),
  "2027-12-27": sub("기독탄신일"),
};

/** 동서대학교 개교기념일. Not a public holiday, so it never colors the date. */
const ANNIVERSARY: Record<string, DayInfo> = { "05-28": { name: "동서대학교 개교기념일", kind: "anniversary" } };

const iso = (d: Date | string) =>
  typeof d === "string" ? d : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The holiday or special day on `d` (a local Date or a `yyyy-MM-dd` string), if any. */
export const dayInfo = (d: Date | string): DayInfo | null => {
  const k = iso(d);
  return PUBLIC[k] ?? ANNIVERSARY[k.slice(5)] ?? null;
};

/** Public holidays beat weekends, so a holiday on a Saturday is red. */
export const dayTone = (d: Date | string): Tone | null => {
  const k = iso(d);
  if (PUBLIC[k]) return "holiday";
  const wd = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)).getDay();
  return wd === 0 ? "sunday" : wd === 6 ? "saturday" : null;
};

/** Text colors that read on the dark background (400 shades) and on the light theme (600 shades). */
export const TONE_TEXT: Record<Tone, string> = {
  holiday: "text-red-400 light:text-red-600",
  sunday: "text-red-400 light:text-red-600",
  saturday: "text-blue-400 light:text-blue-600",
};
