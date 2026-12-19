// The settings of reminders every device has (docs/ui/settings.md): the reminders a task gets as it is given
// a due date, and in the apps, which remind, whether reminders hide what they are of, the daily digest's
// time, and on a computer whether they show on the app's own card; the ways the server also sends them by,
// where it does.

import { digestTime } from "../builtins";
import { useBuiltIn, useSetPrefs, useView } from "../session";
import { type ReactNode, useEffect, useState } from "react";
import type { Remind } from "../api/types/Remind";
import { app } from "../api/http";
import { DAY_REMINDERS, MAX_REMINDERS, REMINDERS, fromRemindLabel, inOrder, remindLabel, remindersLabel, startRemindLabel } from "../domain/dates";
import {
  AGAIN_MINUTES,
  badgesHere,
  cardHere,
  setBadgeCounts,
  setCardShown,
  setCardsStacked,
  setDailyDigest,
  setHideReminders,
  setRemindAgain,
  setRemindNotes,
  defaultReminders,
  useBadgeCounts,
  useCardShown,
  useCardsAtOnce,
  useDailyDigest,
  useHideReminders,
  useRemindAgain,
  useRemindNotes,
} from "../remind-settings";
import { MultiSelect, Seg, Select, Switch } from "../ui/controls";
import { Modal, useFeedback } from "../ui/feedback";
import { ChannelRows } from "./Channels";
import { TimeRow } from "./due";
import { useRemindBefore, useRemindOn } from "./remind";
import { tr } from "../i18n";
import type { Counts } from "../domain/badge";
import { NextTodo } from "../native";

/** Whether Android's launcher takes a number on the icon, as Huawei's and Honor's do. */
function useLauncherBadge() {
  const [takes, setTakes] = useState(false);
  useEffect(() => {
    if (app === "android") void NextTodo.reminderSettings().then((s) => setTakes(s.badge === true));
  }, []);
  return takes;
}

/** What the defaults go by, as their menu groups and dialog name it, and the way a reminder by it is written. */
const KINDS = [
  { by: "due", group: tr("截止"), name: tr("截止时间"), label: remindLabel },
  { by: "from", group: tr("开始"), name: tr("开始"), label: fromRemindLabel },
  { by: "start", group: tr("可做时间"), name: tr("可做时间"), label: startRemindLabel },
] as const;
type By = (typeof KINDS)[number]["by"];

/** One row of the defaults: the menu of `presets` and those picked by each of `KINDS`, ordered as for one at
 * `time`; “自定义…” opens a dialog of which it goes by and the rows of `custom`, adding its reminder. */
function Pick<R extends Remind>(p: { label: string; presets: R[]; have: Record<By, R[]>; time: string | undefined; onChange(to: Record<By, R[]>): void; custom: [ReactNode, R] }) {
  const [adding, setAdding] = useState(false);
  const [by, setBy] = useState<By>("due");
  const { snack } = useFeedback();
  const key = (r: Remind) => JSON.stringify(r);
  // A task given a due date, a start or when it can be done from gets them all, and can't be saved with more.
  const set = (to: Record<By, R[]>) =>
    to.due.length + to.from.length + to.start.length > MAX_REMINDERS ? snack(tr("提醒最多 {{MAX_REMINDERS}} 个", { MAX_REMINDERS })) : p.onChange(to);
  const have = { due: inOrder(p.have.due, p.time), from: inOrder(p.have.from, p.time), start: inOrder(p.have.start, p.time) };
  // From the time back.
  const listed = (b: By) => inOrder([...p.presets, ...have[b]], p.time).reverse();
  const picked = (keys: string[], b: By) => listed(b).filter((r) => keys.includes(`${b} ${key(r)}`));
  return (
    <>
      <MultiSelect
        label={p.label}
        text={remindersLabel(KINDS.flatMap((k) => have[k.by].map(k.label)))}
        groups={KINDS.map((k) => ({ label: k.group, options: listed(k.by).map((r) => ({ value: `${k.by} ${key(r)}`, text: k.label(r) })) }))}
        value={KINDS.flatMap((k) => have[k.by].map((r) => `${k.by} ${key(r)}`))}
        onChange={(keys) => set({ due: picked(keys, "due"), from: picked(keys, "from"), start: picked(keys, "start") })}
        none={tr("不提醒")}
        more={[tr("自定义…"), () => setAdding(true)]}
      />
      {adding && (
        <Modal
          title={tr("自定义提醒")}
          onClose={() => setAdding(false)}
          footer={
            <>
              <button className="text-btn" onClick={() => setAdding(false)}>
                {tr("取消")}
              </button>
              <button className="filled-btn" onClick={() => (set({ ...have, [by]: inOrder([...have[by], p.custom[1]], p.time) }), setAdding(false))}>
                {tr("添加")}
              </button>
            </>
          }
        >
          <div className="due-mode">
            <Seg<By> label={tr("参照时间")} items={KINDS.map((k): [By, string] => [k.by, k.name])} value={by} onChange={setBy} />
          </div>
          <div className="group settings">{p.custom[0]}</div>
        </Modal>
      )}
    </>
  );
}

export function RemindSettings() {
  const { board } = useView();
  const defaults = defaultReminders(board);
  const setPrefs = useSetPrefs();
  const before = useRemindBefore();
  const on = useRemindOn();
  const hidden = useHideReminders();
  const notes = useRemindNotes();
  const digest = useDailyDigest();
  const again = useRemindAgain();
  const card = useCardShown();
  const atOnce = useCardsAtOnce();
  const badge = useBadgeCounts();
  const launcherBadge = useLauncherBadge();
  const pushed = useBuiltIn("push");
  return (
    <>
      <div className="group settings">
        {/* Only so far before the time: one by the day, 当天 09:00 say, would come after a task due
            earlier. Any time orders those alike. */}
        <Pick
          label={tr("有时间的事项")}
          presets={REMINDERS.map((before) => ({ before }))}
          have={{ due: defaults.timed, from: defaults.timed_from ?? [], start: defaults.timed_start ?? [] }}
          time="00:00"
          onChange={(to) => setPrefs({ reminders: { ...defaults, timed: to.due, timed_from: to.from, timed_start: to.start } })}
          custom={before}
        />
        <Pick
          label={tr("仅有日期的事项")}
          presets={DAY_REMINDERS}
          have={{ due: defaults.dated, from: defaults.dated_from ?? [], start: defaults.dated_start ?? [] }}
          time={undefined}
          onChange={(to) => setPrefs({ reminders: { ...defaults, dated: to.due, dated_from: to.from, dated_start: to.start } })}
          custom={on}
        />
      </div>
      {(badgesHere || launcherBadge) && (
        <div className="group settings">
          <Select<Counts | "off">
            look="row"
            label={tr("图标上的数字")}
            items={[
              ["off", tr("不显示")],
              ["overdue", tr("已逾期")],
              ["today", tr("今天截止和已逾期")],
              ["next", tr("接下来的全部")],
            ]}
            value={badge ?? "off"}
            onChange={(v) => setBadgeCounts(v === "off" ? null : v)}
          />
        </div>
      )}
      {app && (
        <>
          <div className="group settings">
            <Switch label={tr("显示描述")} sub={tr("通知中显示事项描述的第一行")} on={notes && !hidden} disabled={hidden} onChange={setRemindNotes} />
            <Switch label={tr("隐藏通知内容")} sub={tr("通知中不显示事项的标题和文件夹")} on={hidden} onChange={setHideReminders} />
          </div>
          {digestTime(board) && (
            <div className="group settings">
              <TimeRow label={tr("每日汇总时间")} value={digest.time} onChange={(time) => setDailyDigest({ ...digest, time })} />
            </div>
          )}
          <div className="group settings">
            <Select
              look="row"
              label={tr("未处理时再次提醒")}
              items={[["off", tr("关")], ...AGAIN_MINUTES.map((m): [string, string] => [String(m), tr("每 {{count}} 分钟", { count: m })])]}
              value={again === null ? "off" : String(again)}
              onChange={(v) => setRemindAgain(v === "off" ? null : Number(v))}
            />
          </div>
          {again !== null && (
            <p className="group-note">
              {/* The system calendar reminds on HarmonyOS, and doesn't tell the app the reminder was seen. */}
              {app === "harmony" ? tr("最多再提醒 3 次。完成后不再提醒。") : tr("最多再提醒 5 次。打开通知、完成或稍后提醒后不再提醒。")}
            </p>
          )}
          {cardHere && (
            <div className="group settings">
              <Switch label={tr("弹窗提醒")} sub={tr("到时在屏幕角落弹出卡片，直到手动关闭")} on={card} onChange={setCardShown} />
              {card && <Switch label={tr("叠放卡片")} sub={tr("同时有多条提醒时最多显示 3 张")} on={atOnce > 1} onChange={setCardsStacked} />}
            </div>
          )}
        </>
      )}
      {pushed && <ChannelRows />}
    </>
  );
}
