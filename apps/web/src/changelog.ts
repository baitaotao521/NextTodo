// What each release changed, from CHANGELOG.md, and which of those to tell of after an update
// (docs/design/updates.md#更新日志).

import { webLocal } from "./api/http";
import { language } from "./i18n";
import { newer } from "./updates";
import { signedInBefore } from "./session";

/** The kinds and areas each changelog has its changes under, in their order: the same in both, place by place. */
export const HEADINGS = {
  zh: {
    kinds: ["新功能", "改进", "修复"],
    areas: ["事项", "接下来", "日历", "文件夹和标签", "提醒", "小组件和小窗", "插件", "外观", "AI 和 agent", "账号和同步", "App", "服务器"],
  },
  en: {
    kinds: ["New features", "Improvements", "Fixes"],
    areas: ["Tasks", "Next", "Calendar", "Folders and tags", "Reminders", "Widgets and quick windows", "Plugins", "Appearance", "AI and agents", "Accounts and sync", "Apps", "Server"],
  },
};

// In Chinese and English only: languages added later read the English one
// (docs/design/languages.md#官网readme-和更新日志).
const source = (language === "zh" ? await import("../../../CHANGELOG.md?raw") : await import("../../../CHANGELOG.en.md?raw")).default;
const { kinds: KINDS, areas: AREAS } = HEADINGS[language === "zh" ? "zh" : "en"];

/** A release: its version, the day it came out, and what it changed. */
export type Release = { version: string; date: string; changes: Change[] };

/** One item of a release's notes: its kind, the heading it is under, such as 新功能, and its area, the one under that,
 * such as 提醒; none in releases before 1.0.822. */
export type Change = { kind: string; area: string; text: string; version: string };

/** All the releases of a changelog, the latest first, as it has them: each a section headed `## 0.1.212 · 2026-11-15`,
 * its items under `### 新功能` and the like, and those under `#### 提醒` and the like. */
export const parse = (changelog: string): Release[] =>
  changelog
    .split(/^## /m)
    .slice(1)
    .map((section) => {
    const [head, ...lines] = section.split("\n");
    const [version, date] = head.split(" · ");
    const changes: Change[] = [];
    let [kind, area] = ["", ""];
    for (const line of lines) {
      if (line.startsWith("### ")) [kind, area] = [line.slice(4).trim(), ""];
      else if (line.startsWith("#### ")) area = line.slice(5).trim();
      else if (line.startsWith("- ")) changes.push({ kind, area, text: line.slice(2).trim(), version });
    }
    return { version, date, changes };
  });

export const RELEASES = parse(source);

/** By its place in `order`; any other after them. */
const rank = (order: string[]) => (name: string) => {
  const i = order.indexOf(name);
  return i < 0 ? order.length : i;
};

/** `changes` by what `key` gives of them, in the order of `order`; each group's in the order of `changes`. */
function grouped(changes: Change[], key: "kind" | "area", order: (name: string) => number) {
  return [...new Set(changes.map((c) => c[key]))].sort((a, b) => order(a) - order(b)).map((name) => ({ name, changes: changes.filter((c) => c[key] === name) }));
}

/** The changes of `releases` together, by kind and in each by area, those of no area, from before areas, last; each
 * area's in the order of `releases`. A kind's `nth` is its place among new features, improvements and fixes, -1 for
 * another. */
export function byKind(releases: Release[]) {
  const areaRank = rank(AREAS);
  return grouped(
    releases.flatMap((r) => r.changes),
    "kind",
    rank(KINDS),
  ).map(({ name, changes }) => ({
    kind: name,
    nth: KINDS.indexOf(name),
    count: changes.length,
    areas: grouped(changes, "area", (a) => (a ? areaRank(a) : AREAS.length + 1)),
  }));
}

/** The latest version this device has run, which it tells of updates since. */
const SEEN = "nexttodo.seenVersion";

const current = import.meta.env.WEB_VERSION;

/** The last release that did not note the version it ran as. */
const UNNOTED = "0.1.201";

/** The releases since the version this device last ran, up to this one, the latest first, and that
 * version: none the first time, nor for a development build. */
export function unseen(): { since: string; releases: Release[] } | null {
  // With none noted, a device signed in to before ran 0.1.201 or an earlier version. The app page came
  // later, and signs in as it opens.
  const since = localStorage.getItem(SEEN) ?? (signedInBefore && !webLocal ? UNNOTED : null);
  if (import.meta.env.WEB_DEV || !since) return null;
  const releases = RELEASES.filter((r) => newer(r.version, since) && !newer(r.version, current));
  return releases.length ? { since, releases } : null;
}

/** Notes this version as run, unless a later one was: an older one may run again, the Android app
 * going back from a build that would not start say, and its updates are told of already. */
export function seeVersion() {
  const seen = localStorage.getItem(SEEN);
  if (!import.meta.env.WEB_DEV && (!seen || newer(current, seen))) localStorage.setItem(SEEN, current);
}
