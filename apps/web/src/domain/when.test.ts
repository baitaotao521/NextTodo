import { describe, expect, onTestFinished, test, vi } from "vitest";
import { without } from "./text";
import { findDue } from "./when";

// Tuesday 8 December 2026, 10:00.
const now = { today: "2026-12-08", time: "10:00" };
const read = (text: string, weekStart: "monday" | "sunday" = "monday") => {
  const w = findDue(text, now, weekStart);
  return w && { written: text.slice(w.from, w.to), date: w.date, time: w.time, rest: without(text, w).trim() };
};

describe("a due written in a title", () => {
  test.each([
    ["明天下午 3 点交报告", "明天下午 3 点", "2026-12-09", "15:00", "交报告"],
    ["交报告 后天", "后天", "2026-12-10", undefined, "交报告"],
    ["大后天上午10点体检", "大后天上午10点", "2026-12-11", "10:00", "体检"],
    ["今晚8点看球", "今晚8点", "2026-12-08", "20:00", "看球"],
    ["明早 7:30 跑步", "明早 7:30", "2026-12-09", "07:30", "跑步"],
    ["明晚聚餐", "明晚", "2026-12-09", undefined, "聚餐"],
    ["中午1点吃饭", "中午1点", "2026-12-08", "13:00", "吃饭"],
    ["周五开会", "周五", "2026-12-11", undefined, "开会"],
    ["星期二交", "星期二", "2026-12-08", undefined, "交"],
    ["礼拜一 15:00 例会", "礼拜一 15:00", "2026-12-14", "15:00", "例会"],
    ["周日打扫", "周日", "2026-12-13", undefined, "打扫"],
    ["下周五复盘", "下周五", "2026-12-18", undefined, "复盘"],
    ["12月25日聚会", "12月25日", "2026-12-25", undefined, "聚会"],
    ["12/1 续费", "12/1", "2027-12-01", undefined, "续费"],
    ["12月8号晚上9点半", "12月8号晚上9点半", "2026-12-08", "21:30", ""],
    ["12 月 25 日 聚会", "12 月 25 日", "2026-12-25", undefined, "聚会"],
    ["25号还信用卡", "25号", "2026-12-25", undefined, "还信用卡"],
    ["5号交房租", "5号", "2027-01-05", undefined, "交房租"],
    ["15:00 面试", "15:00", "2026-12-08", "15:00", "面试"],
    ["9点30分 站会", "9点30分", "2026-12-09", "09:30", "站会"],
    ["10:00 站会", "10:00", "2026-12-09", "10:00", "站会"],
    ["11点15 取快递", "11点15", "2026-12-08", "11:15", "取快递"],
    ["Call Bob tomorrow 3pm", "tomorrow 3pm", "2026-12-09", "15:00", "Call Bob"],
    ["Report today", "today", "2026-12-08", undefined, "Report"],
    ["Pay rent next Friday at 9:30am", "next Friday at 9:30am", "2026-12-18", "09:30", "Pay rent"],
    ["Gym fri", "fri", "2026-12-11", undefined, "Gym"],
    ["Lunch 12pm", "12pm", "2026-12-08", "12:00", "Lunch"],
    ["Flight 12am", "12am", "2026-12-09", "00:00", "Flight"],
    ["Call team 2 tomorrow 3pm", "tomorrow 3pm", "2026-12-09", "15:00", "Call team 2"],
    ["Release v2 friday 3pm", "friday 3pm", "2026-12-11", "15:00", "Release v2"],
    ["下午三点开会", "下午三点", "2026-12-08", "15:00", "开会"],
    ["明天下午两点半交报告", "明天下午两点半", "2026-12-09", "14:30", "交报告"],
    ["晚上十点十五分 复盘", "晚上十点十五分", "2026-12-08", "22:15", "复盘"],
    ["周五十点例会", "周五十点", "2026-12-11", "10:00", "例会"],
    ["八点零五 站会", "八点零五", "2026-12-09", "08:05", "站会"],
    ["十一点三刻 取快递", "十一点三刻", "2026-12-08", "11:45", "取快递"],
    ["十点钟开会", "十点钟", "2026-12-09", "10:00", "开会"],
    ["3点一刻 打电话", "3点一刻", "2026-12-09", "03:15", "打电话"],
    ["明天十三点开会", "明天十三点", "2026-12-09", "13:00", "开会"],
    ["十二月二十五日聚会", "十二月二十五日", "2026-12-25", undefined, "聚会"],
    ["二十五号还信用卡", "二十五号", "2026-12-25", undefined, "还信用卡"],
    ["5分钟以后，提醒我测试", "5分钟以后", "2026-12-08", "10:05", "提醒我测试"],
    ["十五分钟后 回电话", "十五分钟后", "2026-12-08", "10:15", "回电话"],
    ["半小时后开会", "半小时后", "2026-12-08", "10:30", "开会"],
    ["半个钟头之后出门", "半个钟头之后", "2026-12-08", "10:30", "出门"],
    ["两个小时之后交报告", "两个小时之后", "2026-12-08", "12:00", "交报告"],
    ["一个半小时后出发", "一个半小时后", "2026-12-08", "11:30", "出发"],
    ["3 天后交报告", "3 天后", "2026-12-11", undefined, "交报告"],
    ["三天后下午3点复诊", "三天后下午3点", "2026-12-11", "15:00", "复诊"],
    ["交报告，明天", "明天", "2026-12-09", undefined, "交报告"],
    ["开会，明天，带电脑", "明天", "2026-12-09", undefined, "开会，带电脑"],
    ["Call mom, in 2 hours, not tonight", "in 2 hours", "2026-12-08", "12:00", "Call mom, not tonight"],
    ["Buy milk, tomorrow then cook", "tomorrow", "2026-12-09", undefined, "Buy milk, then cook"],
    ["两小时后面试", "两小时后", "2026-12-08", "12:00", "面试"],
    ["设闹钟5分钟后叫我", "5分钟后", "2026-12-08", "10:05", "设闹钟叫我"],
    ["倒计时5分钟后提醒我", "5分钟后", "2026-12-08", "10:05", "倒计时提醒我"],
    ["Call mom in 3 days 3pm", "in 3 days 3pm", "2026-12-11", "15:00", "Call mom"],
    ["1小时30分钟后吃药", "1小时30分钟后", "2026-12-08", "11:30", "吃药"],
    ["1 小时 30 分钟后吃药", "1 小时 30 分钟后", "2026-12-08", "11:30", "吃药"],
    ["一个小时三十分钟后吃药", "一个小时三十分钟后", "2026-12-08", "11:30", "吃药"],
    ["2天3小时后", "2天3小时后", "2026-12-10", "13:00", ""],
    ["订蛋糕一个 2天后下午3点取", "2天后下午3点", "2026-12-10", "15:00", "订蛋糕一个取"],
    ["面包2个 15分钟后取", "15分钟后", "2026-12-08", "10:15", "面包2个取"],
    ["Nap in 2 hours 30 minutes", "in 2 hours 30 minutes", "2026-12-08", "12:30", "Nap"],
    ["Call mom in 1 day and an hour", "in 1 day and an hour", "2026-12-09", "11:00", "Call mom"],
    ["复习1小时 2天后下午3点开始", "2天后下午3点", "2026-12-10", "15:00", "复习1小时开始"],
    ["学英语30分钟 15分钟后开始", "15分钟后", "2026-12-08", "10:15", "学英语30分钟开始"],
    ["培训第一天 30分钟后开场", "30分钟后", "2026-12-08", "10:30", "培训第一天开场"],
    ["培训第 1 天 30 分钟后开场", "30 分钟后", "2026-12-08", "10:30", "培训第 1 天开场"],
    ["1 天 0 小时 30 分钟后开抢", "1 天 0 小时 30 分钟后", "2026-12-09", "10:30", "开抢"],
    ["Call mom in 5 minutes", "in 5 minutes", "2026-12-08", "10:05", "Call mom"],
    ["Check in 2 hrs", "in 2 hrs", "2026-12-08", "12:00", "Check"],
    ["Leave in an hour", "in an hour", "2026-12-08", "11:00", "Leave"],
    ["Stretch in half an hour", "in half an hour", "2026-12-08", "10:30", "Stretch"],
    ["Renew in 3 days at 9am", "in 3 days at 9am", "2026-12-11", "09:00", "Renew"],
    ["月底交报告", "月底", "2026-12-31", undefined, "交报告"],
    ["这个月底下午3点结账", "这个月底下午3点", "2026-12-31", "15:00", "结账"],
    ["下个月底续费", "下个月底", "2027-01-31", undefined, "续费"],
    ["3月底体检", "3月底", "2027-03-31", undefined, "体检"],
    ["十二月末盘点", "十二月末", "2026-12-31", undefined, "盘点"],
    ["下月初交房租", "下月初", "2027-01-01", undefined, "交房租"],
    ["年底述职", "年底", "2026-12-31", undefined, "述职"],
    ["明年年底买房", "明年年底", "2027-12-31", undefined, "买房"],
    ["明年初出发", "明年初", "2027-01-01", undefined, "出发"],
    ["一年底薪 明天下午三点讨论", "明天下午三点", "2026-12-09", "15:00", "一年底薪讨论"],
    ["Pay rent end of the month", "end of the month", "2026-12-31", undefined, "Pay rent"],
    ["Review end of next month", "end of next month", "2027-01-31", undefined, "Review"],
    ["Plan the trip end of year", "end of year", "2026-12-31", undefined, "Plan the trip"],
  ])("%s", (text, written, date, time, rest) => {
    expect(read(text)).toEqual({ written, date, time, rest });
  });

  test("next week's day is of the week as the calendar starts it", () => {
    expect(read("下周日")?.date).toBe("2026-12-20");
    expect(read("下周日", "sunday")?.date).toBe("2026-12-13");
  });

  test.each([
    "每周五开会",
    "上周五的会",
    "去 3 号楼开会",
    "坐2号线",
    "today's report",
    "Thus it goes",
    "sat on it",
    "Buy sun cream",
    "2月30日",
    "13月1日",
    "2025年12月25日",
    "3点5",
    "版本 1.2.3",
    "中午3点",
    "2025年12月25号的发票",
    "复查2月30号的记录",
    "检查第3点建议",
    "检查第 3 点建议",
    "检查第三点建议",
    "三点建议",
    "有一点累",
    "下午八点五",
    "十三月一日",
    "买五号电池",
    "第五号选手",
    "这两号人",
    "买大一号的鞋",
    "把字体调小一号",
    "下午一点点",
    "九十分钟后",
    "1234分钟后",
    "0分钟后",
    "半分钟后",
    "半天后再说",
    "5分钟前",
    "Done within 5 minutes",
    "1.5小时后开会",
    "计划2小时后端开发",
    "2小时后台维护",
    "Call mom in an hour and a half",
    "Call mom in 1 day and 1.5 hours",
    "Participate in a day-long workshop",
    "Sit in an hour-long meeting",
    "Check in 2 hours before departure",
    "Check-in 2 hours before departure",
    "每月底对账",
    "上个月底的账",
    "3个月底",
    "去年底的账",
    "2025年底的发票",
    "2026年12月底",
    "2025年十二月末的票",
    "2026 年 12 月底盘点",
    "2025 年底总结",
    "１２月底还款",
    "２０２５年底的票",
    "今年底薪上调",
    "13月底",
    "这个月初",
    "年初计划",
    "Write the end of monthly report",
  ])("not in %s", (text) => {
    expect(findDue(text, now, "monday")).toBeNull();
  });

  test("一点点 after a day is no time: the day alone", () => {
    expect(read("周五一点点整理")).toEqual({ written: "周五", date: "2026-12-11", time: undefined, rest: "一点点整理" });
  });

  test("only the first counts, and one left as words is passed over, all of it", () => {
    expect(read("明天 周五")?.written).toBe("明天");
    const w = findDue("明天下午3点 周五", now, "monday", ["明天下午3点"]);
    expect(w).toMatchObject({ from: 7, date: "2026-12-11" });
  });

  test("an emoji beside it is a character apart, whole", () => {
    expect(read("😀tomorrow 3pm report")).toMatchObject({ written: "tomorrow 3pm", date: "2026-12-09", time: "15:00" });
  });

  test("a while in what is taken is no part of one after it", () => {
    expect(findDue("#每日一小时 2天后下午3点练琴", now, "monday", [], [{ from: 0, to: 6 }])).toMatchObject({ date: "2026-12-10", time: "15:00" });
  });

  test("none is read in what is taken, as a tag", () => {
    const text = "任务 #周五 明天";
    expect(findDue(text, now, "monday", [], [{ from: 3, to: 6 }])).toMatchObject({ from: 7, date: "2026-12-09" });
  });

  test("one so many minutes from now is that minute, past midnight too, and none without the time now", () => {
    expect(findDue("20分钟后", { today: now.today, time: "23:50" }, "monday")).toMatchObject({ date: "2026-12-09", time: "00:10" });
    expect(findDue("20分钟后", { today: now.today }, "monday")).toBeNull();
    expect(findDue("3天后", { today: now.today }, "monday")).toMatchObject({ date: "2026-12-11" });
  });

  test("so many hours from now are as many as the clocks go by, changed or not", () => {
    vi.stubEnv("TZ", "America/New_York");
    onTestFinished(() => void vi.unstubAllEnvs());
    // The clocks go forward an hour at 2:00 on 8 March 2026, and back on 1 November.
    expect(findDue("3小时后起床", { today: "2026-03-08", time: "00:30" }, "monday")).toMatchObject({ date: "2026-03-08", time: "04:30" });
    expect(findDue("3小时后起床", { today: "2026-11-01", time: "00:30" }, "monday")).toMatchObject({ date: "2026-11-01", time: "02:30" });
  });

  test("a time without a day is today's while still to come", () => {
    expect(findDue("10:01", now, "monday")?.date).toBe("2026-12-08");
    expect(findDue("10:01", { today: now.today }, "monday")?.date).toBe("2026-12-09");
  });
});

describe("a span written in a title", () => {
  const span = (text: string) => {
    const w = findDue(text, now, "monday");
    return w && { written: text.slice(w.from, w.to), date: w.date, starts: w.starts, time: w.time };
  };

  test.each([
    ["14:00-15:00 开会", "14:00-15:00", "2026-12-08", "14:00", "15:00"],
    ["评审 14:00–15:00", "14:00–15:00", "2026-12-08", "14:00", "15:00"],
    ["14:00 ~ 15:00 面试", "14:00 ~ 15:00", "2026-12-08", "14:00", "15:00"],
    ["下午3点到4点开会", "下午3点到4点", "2026-12-08", "15:00", "16:00"],
    ["上午11点到下午1点 午餐", "上午11点到下午1点", "2026-12-08", "11:00", "13:00"],
    ["今晚8点到10点看球", "今晚8点到10点", "2026-12-08", "20:00", "22:00"],
    // Started already today, tomorrow's, as a time alone.
    ["3点到4点半 打球", "3点到4点半", "2026-12-09", "03:00", "04:30"],
    ["两点到三点 午休", "两点到三点", "2026-12-09", "02:00", "03:00"],
    ["周五 14:00–15:30 例会", "周五 14:00–15:30", "2026-12-11", "14:00", "15:30"],
    ["明天下午3点到5点培训", "明天下午3点到5点", "2026-12-09", "15:00", "17:00"],
    ["Meeting 3pm-4pm", "3pm-4pm", "2026-12-08", "15:00", "16:00"],
    ["Call 3pm to 4pm", "3pm to 4pm", "2026-12-08", "15:00", "16:00"],
  ])("%s", (text, written, date, starts, time) => {
    expect(span(text)).toEqual({ written, date, starts, time });
  });

  test("one ending no later than it starts, or the next day, is read as nothing, not even its start", () => {
    expect(span("15:00-14:00 开会")).toBeNull();
    expect(span("晚上10点到2点 夜车")).toBeNull();
  });

  test("a time followed by 到 and no other time is a time alone", () => {
    expect(span("3点到公司")).toEqual({ written: "3点", date: "2026-12-09", starts: undefined, time: "03:00" });
    expect(span("三点到四楼")).toBeNull();
  });
});
