// The desktop app's reminder card (docs/desktop.md#弹窗提醒), in a window of its own at a corner of the
// screen: one reminder at a time, the others behind it, as on Android's card. The page has no copy of the
// data: what is on the card comes from the app, and what is done with each goes back to it, a task done
// by the main window's page.

import { AlarmClock, ArrowLeft, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DeviceReminder } from "../api/types/DeviceReminder";
import { type Reminder, ready, reminderCard, starts } from "../desktop";
import { REMIND_UNITS, hoursText, minutesText, startLabel, upperFirst } from "../domain/dates";
import { tr } from "../i18n";
import { Check, Seg, Stepper } from "../ui/controls";
import { Icon } from "../ui/icons";
import { LINGER_MS } from "./marks";

/** Which of a task's reminders it is, for what is on the card to tell them apart. */
const keyOf = (r: Reminder) => `${r.task} ${r.at}`;

/** What the card says under the title: what the notification says, and what the task waits for. */
function meta(r: Reminder, now: Date) {
  if (r.task === null) return r.body;
  const waits = r.waiting > 0 ? tr("等 {{count}} 项", { count: r.waiting }) : r.start !== null && starts(r, now) ? upperFirst(startLabel(r.start, r.start_time, now)) : "";
  return [r.body, waits].filter(Boolean).join(" · ");
}

/** How a reminder handled here goes: done, or put off so many minutes; `told`, once the app has been told. */
type Leaving = { r: DeviceReminder; minutes: number | null; told: boolean };

export function ReminderCard() {
  const [list, setList] = useState<Reminder[] | null>(null);
  // Done or put off here: it stays its moment, saying so, whatever comes meanwhile; then the app is told,
  // and it stays as it is until the app has taken it off, another coming in its place, or the card going.
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  // The first shown comes in with the window; the others after it, on the card.
  const [first, setFirst] = useState<string | null>(null);
  useEffect(() => {
    const read = () =>
      void reminderCard.list().then((l) => {
        setList(l);
        setFirst((f) => f ?? (l[0] ? keyOf(l[0]) : null));
      });
    read();
    const stop = reminderCard.onChange(read);
    return () => void stop.then((unlisten) => unlisten());
  }, []);
  useEffect(() => {
    if (!leaving || leaving.told) return;
    const timer = setTimeout(() => {
      setLeaving({ ...leaving, told: true });
      void (leaving.minutes === null ? reminderCard.complete(leaving.r) : reminderCard.snooze(leaving.r, leaving.minutes));
    }, LINGER_MS);
    return () => clearTimeout(timer);
  }, [leaving]);
  // Told, it is there until the app's list no longer has it.
  const staying = leaving && !(leaving.told && list && !list.some((r) => keyOf(r) === keyOf(leaving.r))) ? leaving : null;
  const shown = staying?.r ?? list?.[0] ?? null;
  // Made while what was on it was handled elsewhere, it has nothing to show.
  useEffect(() => {
    if (list?.length === 0 && !staying) void reminderCard.close();
  }, [list, staying]);
  if (!shown || !list) return null;
  const more = list.filter((r) => keyOf(r) !== keyOf(shown)).length;
  const key = keyOf(shown);
  return <Card key={key} r={shown} more={more} next={first !== null && first !== key} leaving={staying} list={list} onLeave={setLeaving} />;
}

/** The card for `r`, `more` behind it, sliding in if it is `next` after another; `leaving` while it stays
 * its moment, done or put off. Placed once drawn, and again as it changes or `list` does, which may bring
 * one to ring for. */
function Card({ r, more, next, leaving, list, onLeave }: { r: Reminder; more: number; next: boolean; leaving: Leaving | null; list: Reminder[]; onLeave(l: Leaving): void }) {
  // Whether the choices to put it off are shown, and whether that has changed since it came.
  const [snoozing, setSnoozing] = useState<boolean | null>(null);
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const drawn = card.current!;
    const place = () => void reminderCard.place(Math.ceil(drawn.getBoundingClientRect().height));
    // At once: the window is hidden until placed, and a hidden page may not be told of sizes.
    place();
    const sized = new ResizeObserver(place);
    sized.observe(drawn);
    return () => sized.disconnect();
  }, [list]);
  const now = new Date();
  const task = r.task === null ? null : r;
  const done = leaving?.minutes === null;
  const can = task !== null && ready(task, now) && !leaving;
  const complete = () => task && onLeave({ r: task, minutes: null, told: false });
  const said = meta(r, now);
  const swap = snoozing === null ? "" : " rc-swap";
  return (
    <article ref={card} className={`reminder-card${next ? " rc-next" : ""}`}>
      <div className="rc-head">
        {snoozing ? (
          <button className={`icon-btn${swap}`} aria-label={tr("返回")} disabled={leaving !== null} onClick={() => setSnoozing(false)}>
            <Icon of={ArrowLeft} />
          </button>
        ) : (
          task && (
            <span className={`rc-check${swap}`}>
              <Check status={done ? "done" : can ? "ready" : "waiting"} color={null} pop={done} onToggle={can ? complete : undefined} />
            </span>
          )
        )}
        <button className="rc-text" disabled={leaving !== null} onClick={() => void reminderCard.open(r)}>
          <span className={`rc-title${done ? " done" : ""}`}>{r.title}</span>
          {said && <span className="rc-meta">{said}</span>}
          {task?.note && <span className="rc-note">{task.note}</span>}
        </button>
        {more > 0 && <span className="rc-more">{tr("另有 {{count}} 项", { count: more })}</span>}
        {/* Not while it stays its moment: what was done or put off is told the app as it goes. */}
        <button className="icon-btn" aria-label={tr("关闭")} disabled={leaving !== null} onClick={() => void reminderCard.close()}>
          <Icon of={X} />
        </button>
      </div>
      {leaving && leaving.minutes !== null ? (
        <p className="rc-later rc-swap">
          <Icon of={AlarmClock} size={18} />
          {tr("{{time}}后再提醒", { time: leaving.minutes < 60 ? minutesText(leaving.minutes) : hoursText(leaving.minutes / 60) })}
        </p>
      ) : snoozing && task ? (
        <Snooze onSnooze={(minutes) => onLeave({ r: task, minutes, told: false })} />
      ) : (
        <div className={`rc-actions${swap}`}>
          <button className="text-btn" disabled={leaving !== null} onClick={() => void reminderCard.dismiss(r)}>
            {tr("知道了")}
          </button>
          <span className="rc-gap" />
          {task && (
            <button className="tonal-btn" disabled={leaving !== null} onClick={() => setSnoozing(true)}>
              {tr("稍后提醒")}
            </button>
          )}
          {can || done ? (
            <button className="filled-btn" disabled={leaving !== null} onClick={complete}>
              {tr("完成")}
            </button>
          ) : (
            <button className="filled-btn" onClick={() => void reminderCard.open(r)}>
              {tr("打开")}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

/** How long to put it off: the usual choices, or a number of minutes or hours, up to a day, as on Android
 * (docs/android/reminders.md#稍后提醒); the steppers' buttons only, as the card takes no typing. */
function Snooze({ onSnooze }: { onSnooze(minutes: number): void }) {
  const [custom, setCustom] = useState(false);
  const [unit, setUnit] = useState<"minute" | "hour">("minute");
  const [minutes, setMinutes] = useState(10);
  const [hours, setHours] = useState(2);
  if (!custom)
    return (
      <div key="choices" className="rc-snooze rc-swap">
        {[15, 30, 60, 180].map((m) => (
          <button key={m} className="tonal-btn" onClick={() => onSnooze(m)}>
            {m < 60 ? minutesText(m) : hoursText(m / 60)}
          </button>
        ))}
        <button className="tonal-btn" onClick={() => setCustom(true)}>
          {tr("自定义")}
        </button>
      </div>
    );
  return (
    <div key="custom" className="rc-custom rc-swap">
      <div className="rc-amount">
        {unit === "minute" ? (
          <Stepper label={tr("推迟多久")} value={minutes} min={5} max={55} step={5} onChange={setMinutes} />
        ) : (
          <Stepper label={tr("推迟多久")} value={hours} min={1} max={24} onChange={setHours} />
        )}
        <Seg<"minute" | "hour">
          label={tr("推迟的单位")}
          small
          items={[
            ["minute", REMIND_UNITS.minute.name(minutes)],
            ["hour", REMIND_UNITS.hour.name(hours)],
          ]}
          value={unit}
          onChange={setUnit}
        />
      </div>
      <div className="rc-actions">
        <span className="rc-gap" />
        <button className="filled-btn" onClick={() => onSnooze(unit === "minute" ? minutes : hours * 60)}>
          {tr("确定")}
        </button>
      </div>
    </div>
  );
}
