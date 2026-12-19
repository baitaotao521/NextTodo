/** What a card page draws, all worked out by the app's process or the extension's (docs/harmonyos.md#实现):
 * the page only lays it out. Handed over as JSON, as `view`. */

/** A card's, of any kind: `next`, `agenda`, `week`, `timeline`, `month`. */
export interface CardView {
  kind: string;
  /** The colours as the system is light, and as it is dark: the card is drawn in both, each showing only in
   * its mode, as nothing may be running to draw it again when the system turns dark. A row has its own. */
  light: Tone;
  dark: Tone;
  /** The header's: the title, none when the look leaves it out, and the buttons. */
  title?: string;
  refresh: boolean;
  add: boolean;
  /** What the title, the note and the count of more tasks open: `nexttodo://home`. */
  opens: string;
  /** How much larger or smaller than standard the text is. */
  scale: number;
  /** Whether a task takes a line, its folder left out. */
  oneLine: boolean;
  /** Too narrow for anything right of the title. */
  narrow: boolean;
  /** In place of the list: signed out, or nothing to show. */
  note?: string;
  /** The “接下来” card's tasks. */
  rows?: TaskRow[];
  /** The “日程” card's days. */
  days?: DayGroup[];
  /** The “一周” card's. */
  week?: WeekView;
  /** The “时间轴” card's. */
  timeline?: TimelineView;
  /** The “月历” card's. */
  month?: MonthView;
  /** Past the tasks listed, `另有 3 项`. */
  more?: string;
  /** What went wrong, at the bottom until the card is drawn again: a completion turned down, a refresh that
   * failed. */
  told?: string;
}

export interface Tone {
  background: string;
  text: string;
  secondary: string;
  divider: string;
  /** A task's title ticked off. */
  done: string;
  overdue: string;
  primary: string;
  onPrimary: string;
  todayColumn: string;
}

export interface TaskRow {
  task: string;
  title: string;
  /** Ticked off, shown done while it is being completed. */
  ticked: boolean;
  /** Done for today, a repeating task waiting for its next time: its title fainter, as in the app. */
  doneToday: boolean;
  /** Its step along its dependencies, `2/5`. */
  step?: string;
  /** The folder, the due date and the like, `学习 · 明天`. */
  meta: string;
  /** `晚于后续`, in the colour of today. */
  late?: string;
  /** What completing it takes, as the app's `complete` call has it. */
  complete: string;
  badges: BadgeView[];
  light: RowTone;
  dark: RowTone;
}

/** A plugin's badge after a task's title (docs/design/plugins/runtime.md): its text, in its colours by day and by night. */
export interface BadgeView {
  text: string;
  light: BadgeTone;
  dark: BadgeTone;
}

export interface BadgeTone {
  text: string;
  ground: string;
}

export interface RowTone {
  /** The folder, the due date and the like. */
  meta: string;
  late: string;
  /** The circle, and the tick on it filled. */
  mark: string;
  onMark: string;
}

/** A day's tasks, under `今天`; what is overdue, under `已逾期`, in red. */
export interface DayGroup {
  title: string;
  overdue: boolean;
  rows: DueRow[];
}

/** A task due on its day: `之后的一次` should it be a later time of a repeating one; when, the time of day,
 * or the day for one overdue; its folder on a line of its own. On the “一周” card, with a circle. */
export interface DueRow {
  task: string;
  title: string;
  later?: string;
  time?: string;
  folder?: string;
  circle?: Circle;
  badges: BadgeView[];
  light: DueTone;
  dark: DueTone;
}

/** A task's circle on the “一周” card: one to do, `complete` taking it should it not be only to view, as
 * the “接下来” card's; dashed for one waiting, or a later time. */
export interface Circle {
  dashed: boolean;
  /** Ticked off, shown done while it is being completed. */
  ticked: boolean;
  complete?: string;
  light: Mark;
  dark: Mark;
}

/** A circle's colour, and the tick's on it filled. */
export interface Mark {
  mark: string;
  onMark: string;
}

/** The seven days, `today` among them, `2026-12-09`. */
export interface WeekView {
  days: WeekDay[];
  today: string;
}

/** A day over a column of the week: what day of the week, `三`, or `今`; its number; 休 or 班. */
export interface DayHead {
  date: string;
  weekday: string;
  number: string;
  holiday?: string;
  light: DayTone;
  dark: DayTone;
}

/** A day of the “一周” card, and what it lists when picked, or what it says with nothing to: as the “日程”
 * card's, but one line or two as its own tasks are. */
export interface WeekDay extends DayHead {
  groups: DayGroup[];
  oneLine: boolean;
  /** `周四 12月10日` over `这天无截止的事项`. */
  title: string;
  note?: string;
  more?: string;
}

/** The dots of up to three tasks due on a day, red for one overdue; the circle of 休 or 班 and its letter,
 * and the same on the day picked. */
export interface DayTone {
  dots: string[];
  holiday?: string[];
  picked?: string[];
}

/** Someone else's task fainter (docs/design/sharing.md); a time past in red. */
export interface DueTone {
  text: string;
  secondary: string;
  time: string;
}

/** The seven days of the “时间轴” card, `today` among them, and its rows: what is due on each day with no
 * time, should anything be, then the hours. */
export interface TimelineView {
  days: DayHead[];
  today: string;
  rows: TimeRow[];
}

/** An hour, `09:00`, its label `9:00` in the primary colour as it is `now`; or, with no hour, `全天`. Its
 * cells, one for each day, empty or with a block. */
export interface TimeRow {
  label: string;
  hour?: string;
  now: boolean;
  cells: (Block | null)[];
}

/** What is due in a cell: one task's title, `task` opening it, or `3 项`, `bold`, opening the day; as many
 * `lines` at most; an `outline` alone for a later time. */
export interface Block {
  text: string;
  bold: boolean;
  lines: number;
  task?: string;
  outline: boolean;
  light: BlockTone;
  dark: BlockTone;
}

export interface BlockTone {
  ground: string;
  text: string;
}

/** The months of the “月历” card, from last month to the month after next, `at` the index of this one; or
 * this one alone, should the look leave out the header that turns them. `today`, and what is overdue,
 * `逾期 3`, should anything be. */
export interface MonthView {
  months: MonthPage[];
  at: number;
  today: string;
  weekdays: string[];
  overdue?: string;
}

/** A month: `11月`, its first day, and its weeks, four to six; how high a day's number is, under which the lanes
 * of the tasks across days go, each `lane` high. */
export interface MonthPage {
  title: string;
  first: string;
  weeks: MonthWeek[];
  number: number;
  lane: number;
}

/** A week of the month: its days, and its tasks across days over them. */
export interface MonthWeek {
  days: MonthDay[];
  across: AcrossBar[];
}

/** A task across days in a week, in `lane`: from its day `a` there to `b`, 0 to 6, and whether it `starts` and
 * `ends` within the week, rounded and a margin in there; its title from the left. */
export interface AcrossBar {
  lane: number;
  a: number;
  b: number;
  starts: boolean;
  ends: boolean;
  bar: Bar;
}

/** A day of the month's weeks, `inMonth` or of the months beside it: its number, today's in a disc; what is
 * written with it, a tag marked or its festival, solar term or lunar day; 休 or 班; and what is due on it in
 * lines, under the `lanes` it keeps for the tasks across days, with how many `more`, `+2`, or else dots. */
export interface MonthDay {
  date: string;
  number: string;
  inMonth: boolean;
  text?: string;
  holiday?: string;
  lanes: number;
  bars: Bar[];
  more?: string;
  light: MonthTone;
  dark: MonthTone;
}

export interface MonthTone {
  number: string;
  text: string;
  holiday?: string[];
  dots: string[];
}

/** A title on a day, or `3 项`, on the ground of what it is, as the time grid's blocks; one done struck. */
export interface Bar {
  text: string;
  done: boolean;
  light: BlockTone;
  dark: BlockTone;
}
