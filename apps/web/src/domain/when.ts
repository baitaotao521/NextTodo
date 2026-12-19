// A due written in a title, as “明天下午 3 点” or “fri 3pm”, or a span, as “周五 14:00–15:30”
// (docs/design/dates.md#写在标题里的时间).

import type { WeekStart } from "../api/types/WeekStart";
import { type Now, before } from "./board";
import { day, isoDate, isoTime, minutesOf } from "./dates";
import type { Span } from "./text";

/** A due written in a text, and the day and time it means; written as a span, the time it `starts` at that day. */
export interface Written extends Span {
  date: string;
  time?: string;
  starts?: string;
}

type Period = "am" | "noon" | "pm";

const PERIODS: Record<string, Period> = { 上午: "am", 早上: "am", 中午: "noon", 下午: "pm", 晚上: "pm" };
const ZH_DAYS: Record<string, [number, Period?]> = { 今天: [0], 明天: [1], 后天: [2], 大后天: [3], 今晚: [0, "pm"], 明早: [1, "am"], 明晚: [1, "pm"] };
const EN_WEEK: Record<string, number> = {
  sunday: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tues: 2,
  tue: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thurs: 4,
  thur: 4,
  thu: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
};

// A number of up to two digits in Chinese: 三, 两, 十五, 二十, 零五; and those written as two digits are.
const ZH_NUM = "[二三四五]?十[一二三四五六七八九]?|零?[一二三四五六七八九]|两|零";
const ZH_TWO = "[二三四五]?十[一二三四五六七八九]?|零[一二三四五六七八九]";
const ZH_DAY_NUM = "[二三]?十[一二三四五六七八九]?|[一二三四五六七八九]";
const ZH_DIGIT = /[零〇一二两三四五六七八九十百千万]/;
const ZH_DAY = /大后天|后天|明天|今天|今晚|明早|明晚/y;
const ZH_WEEK = /(下|这|本)?(?:周|星期|礼拜)([一二三四五六日天])/y;
const MONTH_DAY = new RegExp(`(\\d{1,2}|十[一二]?|[一二三四五六七八九])(?:\\s*月\\s*(\\d{1,2}|${ZH_DAY_NUM})\\s*[日号]|\\/(\\d{1,2})(?![\\d/]))`, "y");
// Not 3 号楼, 2 号线, 五号电池 and the like.
const DAY_OF = new RegExp(`(\\d{1,2}|${ZH_DAY_NUM})\\s*号(?![楼线店门院馆厅房室位床台车机码字球窗口电])`, "y");
// The end of a month, 12月底 or 下个月底; of a year, 年底 or 明年年底; and the start of the next, 下月初 and
// 明年初 (这个月初 is gone, or as good as).
// Not 底薪.
const ZH_MONTH_END = /(?:(\d{1,2}|十[一二]?|[一二三四五六七八九])\s*|(本|这个?|下个?))?月(?:底(?!薪)|末|(初))/y;
const ZH_YEAR_END = /(今|明)?年年?(?:底(?!薪)|末|(初))/y;
// What makes a bare 月底 or 年底 some other one's, besides a date or a number before it: 3个月底, 每月底, 去年底;
// a full-width number too, as in １２月底, a date not read.
const OF_ANOTHER = /[\p{N}个上每去前]/u;
const EN_END = /end\s+of\s+(?:(?:the|this)\s+)?(next\s+)?(month|year)/iy;
const EN_DAY = new RegExp(`(today|tomorrow)|(?:(next)\\s+)?(${Object.keys(EN_WEEK).join("|")})`, "iy");
const JOIN = /\s*(?:at\s+)?/iy;
// What joins the times a span starts and ends at: 14:00-15:00, 3点到4点, 3pm to 4pm.
const UNTIL = /\s*(?:[-–~]|到)\s*|\s+to\s+/iy;
const PERIOD = /(上午|早上|中午|下午|晚上)\s*/y;
const EN_TIME = /(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?/iy;
const ZH_TIME = new RegExp(`(\\d{1,2}|${ZH_NUM})(?:[:：](\\d{2})|\\s*点(?:(钟)|\\s*(半|一刻|三刻)|\\s*(\\d{1,2}|${ZH_NUM})\\s*分|(\\d{2}|${ZH_TWO}))?)`, "y");
const QUARTERS: Record<string, number> = { 半: 30, 一刻: 15, 三刻: 45 };
// A part of a while: 3天, 5分钟, 两个小时, 一个半小时, 半个钟头; after it the blanks before the next part.
const ZH_PART = new RegExp(`(?:(\\d{1,3}|${ZH_NUM})\\s*(?:(天)|(分钟)|(?:个(?:\\s*(半))?\\s*)?(?:小时|钟头))|半(?:\\s*个)?\\s*(?:小时|钟头))\\s*`, "y");
// What ends a while from now: 后, 以后, 之后; not the 后 of 后端 or 后台.
const ZH_LATER = /[以之]?后(?![端台])/y;
const EN_IN = /in\s+/iy;
const EN_PART = /(?:(\d{1,3})\s*(?:(days?)|(minutes?|mins?)|hours?|hrs?)|an?\s+(?:(day)|hour)|(half)\s+an\s+hour)/iy;
const EN_AND = /\s*(?:,\s*)?(?:and\s+)?/iy;
// What makes it part of a while not read, as in an hour and a half or in 1.5 hours, or one from another time than
// now, as in 2 hours before departure; not a time of the day, as in 3 days 3pm.
const EN_ON = /\s*(?:,\s*)?(?:and\s+)?(?:a\s+half\b|\d+(?:\.\d+)?\s*(?:minutes?|mins?|hours?|hrs?|days?)\b|before\b|after\b)/iy;

/** Where `re` matches `text` at `i`, and where that ends. */
function at(re: RegExp, text: string, i: number): [RegExpExecArray, number] | null {
  re.lastIndex = i;
  const m = re.exec(text);
  return m && [m, re.lastIndex];
}

/** Whether `c`, beside an English word, sets it apart: none, a blank or a stop, but not the apostrophe
 * of “today's”. */
const apart = (c: string | undefined) => c === undefined || (/[\s\p{P}\p{S}]/u.test(c) && !"'’".includes(c));
/** The character before `i` in `text`, and the one at `i`: whole, should one be outside the BMP, as an
 * emoji is. */
const prevChar = (text: string, i: number) => (i >= 2 && text.codePointAt(i - 2)! > 0xffff ? text.slice(i - 2, i) : text[i - 1]);
const nextChar = (text: string, i: number) => {
  const c = text.codePointAt(i);
  return c === undefined ? undefined : String.fromCodePoint(c);
};
const pad = (n: number) => String(n).padStart(2, "0");

/** `s`, a number in digits or as ZH_NUM has it. */
function num(s: string): number {
  if (/^\d/.test(s)) return Number(s);
  if (s === "两") return 2;
  const digit = (c: string | undefined) => (c ? "零一二三四五六七八九".indexOf(c) : 0);
  const [tens, ones] = s.includes("十") ? s.split("十") : [null, s];
  return (tens === null ? 0 : tens ? digit(tens) : 1) * 10 + digit(ones.at(-1));
}
const plus = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** The day of the week `wd` still to come, today the first; the following week's if `next`. */
export function weekday(today: Date, wd: number, next: boolean, weekStart: WeekStart) {
  if (!next) return plus(today, (wd - today.getDay() + 7) % 7);
  const first = weekStart === "sunday" ? 0 : 1;
  const following = plus(today, 7 - ((today.getDay() - first + 7) % 7));
  return plus(following, (wd - first + 7) % 7);
}

/** The first of `dates` there is, and is not over by `today`. */
const soonest = (today: Date, dates: [Date, number][]) => dates.find(([d, n]) => d.getDate() === n && d >= today)?.[0] ?? null;

/** A day written in a text, where it ends, and the part of the day it says, as 今晚 does, or the time, as
 * 5分钟后 does. */
interface Day {
  date: Date;
  to: number;
  period?: Period;
  time?: string;
}

/** How long is written at `i` in `text`, as 3天后 or in 5 minutes: its parts added up, written from days down
 * to minutes, as 1小时30分钟后; in days and minutes, and where it ends. A part written after one as long or
 * shorter is a while of its own: the 2天后 of 复习1小时 2天后. */
function durationAt(text: string, i: number): { days: number; minutes: number; to: number } | null {
  const prev = prevChar(text, i);
  // Not the 十 of 九十分钟后, the 234 of 1234分钟后, the 5 of 1.5小时后, nor the 一天 of 第一天 or 第 1 天.
  if ((prev && (/[\p{N}.．]/u.test(prev) || ZH_DIGIT.test(prev))) || text[writtenTo(text, i) - 1] === "第") return null;
  // How long each part is by the unit, which goes down part by part.
  let [days, minutes, j, unit] = [0, 0, i, Infinity];
  for (let part = at(ZH_PART, text, j); part; part = at(ZH_PART, text, j)) {
    const [, n, day, mins, half] = part[0];
    const each = day ? 1440 : mins ? 1 : 60;
    if (each >= unit) break;
    const count = n === undefined ? 0 : num(n);
    if (day) days += count;
    else minutes += n === undefined ? 30 : mins ? count : count * 60 + (half ? 30 : 0);
    [j, unit] = [part[1], each];
  }
  if (j > i) {
    const later = at(ZH_LATER, text, j);
    return later && (days || minutes) ? { days, minutes, to: later[1] } : null;
  }
  // Nor the in of check-in.
  const opening = apart(prev) && prev !== "-" && at(EN_IN, text, i);
  if (!opening) return null;
  j = opening[1];
  for (let part = at(EN_PART, text, j); part; part = at(EN_PART, text, at(EN_AND, text, j)![1])) {
    const [, n, day, mins, aDay, half] = part[0];
    const each = day || aDay ? 1440 : mins ? 1 : 60;
    if (each >= unit) break;
    const count = n === undefined ? 1 : Number(n);
    if (day || aDay) days += count;
    else minutes += half ? 30 : mins ? count : count * 60;
    [j, unit] = [part[1], each];
  }
  // Nor what is part of a word, as the in a day of a day-long workshop.
  const ends = apart(nextChar(text, j)) && text[j] !== "-" && !at(EN_ON, text, j);
  return j > opening[1] && ends && (days || minutes) ? { days, minutes, to: j } : null;
}

/** The day so long from `today` at `time` as is written at `i` in `text`, and the minute when it says minutes
 * or hours, which it can only at a `time`: so long after, past a change of the clocks too. */
function laterAt(text: string, i: number, today: Date, time: string | undefined): Day | null {
  const d = durationAt(text, i);
  if (!d) return null;
  const day = plus(today, d.days);
  if (!d.minutes) return { date: day, to: d.to };
  if (time === undefined) return null;
  const then = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutesOf(time));
  const moment = new Date(then.getTime() + d.minutes * 60_000);
  return { date: moment, to: d.to, time: isoTime(moment) };
}

/** The day written at `i` in `text`, where it ends, and the part of the day it says, as 今晚 does. */
function dayAt(text: string, i: number, today: Date, weekStart: WeekStart): Day | null {
  const prev = prevChar(text, i);
  const zh = at(ZH_DAY, text, i);
  if (zh) {
    const [n, period] = ZH_DAYS[zh[0][0]];
    return { date: plus(today, n), to: zh[1], period };
  }
  const week = at(ZH_WEEK, text, i);
  if (week) {
    // 每周五 repeats, 上周五 is gone.
    if (!week[0][1] && (prev === "每" || prev === "上")) return null;
    const wd = "日一二三四五六天".indexOf(week[0][2]) % 7;
    return { date: weekday(today, wd, week[0][1] === "下", weekStart), to: week[1] };
  }
  // Not part of a date of another kind, as 2025年12月25日, nor of one that is none, as 2月30号, nor of a
  // number in Chinese, as the 二月 of 十二月, nor 第五号.
  const last = text.slice(0, i).trimEnd().slice(-1);
  const inDate = /[\d/年月第]/.test(last) || ZH_DIGIT.test(last);
  const end = endAt(text, i, today, inDate, inDate || OF_ANOTHER.test(last));
  if (end) return end;
  const md = !inDate && at(MONTH_DAY, text, i);
  if (md) {
    const [m, d] = [num(md[0][1]) - 1, num(md[0][2] ?? md[0][3])];
    const date = soonest(today, [today.getFullYear(), today.getFullYear() + 1].map((y) => [new Date(y, m, d), d]));
    // Not 13月, which would be January.
    return date && date.getMonth() === m ? { date, to: md[1] } : null;
  }
  // Nor a size, 大一号.
  const of = !inDate && !/[大小]/.test(last) && at(DAY_OF, text, i);
  if (of) {
    const d = num(of[0][1]);
    const date = soonest(today, [0, 1].map((n) => [new Date(today.getFullYear(), today.getMonth() + n, d), d]));
    return date && { date, to: of[1] };
  }
  if (!apart(prev)) return null;
  const en = at(EN_DAY, text, i);
  if (!en || !apart(nextChar(text, en[1]))) return null;
  const [, word, next, wd] = en[0].map((s) => s?.toLowerCase());
  return { date: word ? plus(today, word === "today" ? 0 : 1) : weekday(today, EN_WEEK[wd], next !== undefined, weekStart), to: en[1] };
}

/** The end of a month or a year written at `i` in `text`, or the first day of the next, and where it ends; not
 * where it is part of a date written before, `inDate`, nor a bare 月底 or 年底 that is `another`'s. */
function endAt(text: string, i: number, today: Date, inDate: boolean, another: boolean): Day | null {
  const [y, m] = [today.getFullYear(), today.getMonth()];
  const month = at(ZH_MONTH_END, text, i);
  if (month) {
    const [, n, which, start] = month[0];
    const next = which?.startsWith("下") ?? false;
    if ((n === undefined ? which === undefined && another : inDate) || (start && !next)) return null;
    if (start) return { date: new Date(y, m + 1, 1), to: month[1] };
    if (n === undefined) return { date: new Date(y, m + (next ? 2 : 1), 0), to: month[1] };
    const of = num(n) - 1;
    if (of < 0 || of > 11) return null;
    // This year's, or next year's when it is gone.
    const ends = new Date(y, of + 1, 0);
    return { date: ends >= today ? ends : new Date(y + 1, of + 1, 0), to: month[1] };
  }
  const year = at(ZH_YEAR_END, text, i);
  if (year) {
    const [, which, start] = year[0];
    if ((which === undefined && another) || (start && which !== "明")) return null;
    return { date: start ? new Date(y + 1, 0, 1) : new Date(which === "明" ? y + 1 : y, 11, 31), to: year[1] };
  }
  if (!apart(prevChar(text, i))) return null;
  const en = at(EN_END, text, i);
  if (!en || !apart(nextChar(text, en[1]))) return null;
  const next = en[0][1] !== undefined;
  return { date: en[0][2].toLowerCase() === "month" ? new Date(y, m + (next ? 2 : 1), 0) : new Date(next ? y + 1 : y, 11, 31), to: en[1] };
}

/** `h:m`, in the part of the day `period`, as `HH:MM`; none if it is no time of it. */
function clock(h: number, m: number, period?: Period): string | null {
  if (period === "pm" && h >= 1 && h <= 11) h += 12;
  else if (period === "noon" && h === 1) h = 13;
  else if (period === "noon" && h !== 11 && h !== 12) return null;
  else if (period === "am" && h > 12) return null;
  return h <= 23 && m <= 59 ? `${pad(h)}:${pad(m)}` : null;
}

/** Where what is written before `j` in `text` ends, past the spaces: only so far back, the text being as long
 * as a whole document copied. */
function writtenTo(text: string, j: number) {
  let k = j;
  while (k > 0 && /\s/.test(text[k - 1])) k--;
  return k;
}

/** The time written at `i` in `text`, after a day if `dated`, in the part of the day `implied` if it does not
 * say, and where it ends, and the part of the day it is in; a whole hour in Chinese, as 三点, only after a day
 * or a part of it, or `spanning`, in a span. */
function timeAt(text: string, i: number, dated: boolean, implied?: Period, spanning = false): { time: string; to: number; period?: Period } | null {
  const p = at(PERIOD, text, i);
  const period = p ? PERIODS[p[0][1]] : implied;
  const j = p ? p[1] : i;
  // Not the 3 of 13 点 or 十三点, nor of 中午3点, which is no time, nor 第3点, which is a point made. The 五 of
  // 周五 before it is the day's.
  const prev = text[j - 1] ?? "";
  const k = writtenTo(text, j);
  if (/[\p{N}A-Za-z]/u.test(prev) || (!dated && ZH_DIGIT.test(prev)) || (!p && text.slice(Math.max(0, k - 2), k) in PERIODS) || text[k - 1] === "第") return null;
  const en = at(EN_TIME, text, j);
  if (en && apart(nextChar(text, en[1]))) {
    const h = Number(en[0][1]);
    if (h < 1 || h > 12) return null;
    const time = clock((h % 12) + (en[0][3].toLowerCase() === "p" ? 12 : 0), Number(en[0][2] ?? 0));
    return time === null ? null : { time, to: en[1] };
  }
  const zh = at(ZH_TIME, text, j);
  if (!zh || /[\d:：]/.test(text[zh[1]] ?? "") || ZH_DIGIT.test(text[zh[1]] ?? "")) return null;
  const [, h, colon, oclock, quarter, mins, mm] = zh[0];
  // 三点 alone is more often 三点建议, 一点 有一点: a whole hour in Chinese is a time after a day or a part
  // of it, and not 一点点 or 一点儿 even then.
  const whole = !/\d/.test(h) && !colon && !oclock && !quarter && !mins && !mm;
  if (whole && ((!p && !dated && !spanning) || /[点儿]/.test(text[zh[1]] ?? ""))) return null;
  const time = clock(num(h), quarter ? QUARTERS[quarter] : num(colon ?? mins ?? mm ?? "0"), period);
  return time === null ? null : { time, to: zh[1], period };
}

/** The span written at `i` in `text`, as timeAt reads its times, the second in the part of the day the first
 * says, as 下午3点到4点 is: where it ends, and the times it starts and ends at, none if it ends no later than it
 * starts, crossing midnight perhaps, which is read as nothing at all. */
function spanAt(text: string, i: number, dated: boolean, implied?: Period): { to: number; times: [string, string] } | { to: number; times: null } | null {
  const a = timeAt(text, i, dated, implied, true);
  const until = a && at(UNTIL, text, a.to);
  const b = until && timeAt(text, until[1], dated, a.period, true);
  if (!b) return null;
  return { to: b.to, times: b.time > a.time ? [a.time, b.time] : null };
}

/** The first due written in `text` `now`, but those written as one of `plain`, which are left as words, and
 * those in what is `taken`: tags and folders written there. */
export function findDue(text: string, now: Now, weekStart: WeekStart, plain: readonly string[] = [], taken: readonly Span[] = []): Written | null {
  const today = day(now.today);
  for (let i = 0; i < text.length; i++) {
    // Nothing written starts with a space; looked past at once, as runs of them, a table's empty cells,
    // would each be looked back over.
    if (/\s/.test(text[i]) || taken.some((s) => i >= s.from && i < s.to)) continue;
    const d = laterAt(text, i, today, now.time) ?? dayAt(text, i, today, weekStart);
    const j = d ? at(JOIN, text, d.to)![1] : i;
    // None follows one to the minute.
    const span = d?.time ? null : spanAt(text, j, d !== null, d?.period);
    if (span && !span.times) {
      i = span.to - 1;
      continue;
    }
    const starts = span?.times[0];
    const t = span ? { time: span.times[1], to: span.to } : d?.time ? null : timeAt(text, j, d !== null, d?.period);
    const time = t?.time ?? d?.time;
    const w: Written | null = d
      ? { from: i, to: t?.to ?? d.to, date: isoDate(d.date), ...(time && { time }), ...(starts && { starts }) }
      : t && { from: i, to: t.to, date: isoDate(before(now, now.today, starts ?? t.time) ? today : plus(today, 1)), time: t.time, ...(starts && { starts }) };
    if (!w || taken.some((s) => w.from < s.to && s.from < w.to)) continue;
    if (!plain.includes(text.slice(w.from, w.to))) return w;
    i = w.to - 1;
  }
  return null;
}
