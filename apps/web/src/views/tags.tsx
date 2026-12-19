// Tags as the views show them (docs/design/tags.md#显示), each in the colour the user chose for it, and
// which tags the user has.

import { Fragment, useMemo, useState } from "react";
import type { PluginBadge } from "../api/types/PluginBadge";
import type { PluginMark } from "../api/types/PluginMark";
import { BadgeTag, usePluginMarks } from "./badges";
import type { Tag } from "../api/types/Tag";
import type { TagGroup } from "../api/types/TagGroup";
import type { Task } from "../api/types/Task";
import { markedBetween } from "../domain/calendar";
import type { Hex } from "../domain/color";
import { hexOfColor } from "../domain/folder-color";
import { useFolderPalette } from "../theme";
import { type TagUse, grouped, markedTags, tagsOf } from "../domain/tags";
import { checkTag } from "../domain/text";
import { useCalendarShows } from "../next-filter";
import { usePrefs, useView } from "../session";
import { Box } from "../ui/controls";
import { Modal } from "../ui/feedback";
import { Icon, Plus, Search } from "../ui/icons";
import { tint } from "../ui/tint";
import { tr } from "../i18n";

/** The colour the user shows each tag in. */
export function useTagColor(): (name: Tag) => Hex | null {
  const styles = usePrefs().tag_styles;
  const palette = useFolderPalette();
  const colors = useMemo(() => new Map((styles ?? []).map((s) => [s.name, s.color ? hexOfColor(s.color, palette) : null])), [styles, palette]);
  return (name) => colors.get(name) ?? null;
}

/** The user's tags, the most used first. */
export function useTags(): TagUse[] {
  const { board } = useView();
  const styles = usePrefs().tag_styles;
  return useMemo(() => tagsOf(board.snapshot.tasks, styles ?? []), [board, styles]);
}

/** What a calendar writes under a day a task with a tag marked is due: the tag's name, in its colour, or
 * the theme's for none. */
/** What a day is marked with: a tag a task due then is marked for, or else a plugin's mark. */
export type Mark = { tag: Tag; hex: Hex | null } | PluginMark;

/** The mark of each day from `from` to `to` that has one (docs/design/tags.md#颜色和日历标记). */
export function useMarked(from: string, to: string): Map<string, Mark> {
  const { board } = useView();
  const styles = usePrefs().tag_styles;
  const shows = useCalendarShows(board);
  const color = useTagColor();
  const plugins = usePluginMarks(from, to);
  const marked = markedTags(styles ?? []);
  if (!marked.length) return plugins;
  const days = markedBetween(board, from, to, marked, shows);
  return new Map<string, Mark>([...plugins, ...[...days].map(([day, { tag }]) => [day, { tag, hex: color(tag) }] as const)]);
}

/** A task's tags, last in its row's details: each a small block in its colour; then plugins' `badges`. */
export function TagsMeta({ tags, badges }: { tags: Tag[]; badges: PluginBadge[] }) {
  const color = useTagColor();
  return (
    <span className="m-tags">
      {tags.map((name) => (
        <span key={name} {...tint("m-tag", color(name))}>
          {name}
        </span>
      ))}
      {badges.map((b) => (
        <BadgeTag key={b.plugin} badge={b} />
      ))}
    </span>
  );
}

/** A tag's colour as a dot, a ring for none. */
export const TagDot = ({ hex }: { hex: Hex | null }) => <span {...tint("tag-dot", hex)} />;

/** Tags as the details show a task's: each in a chip, its colour's dot before its name, which `onClick`
 * takes where they are chosen. */
export function TagChips({ tags, onClick }: { tags: Tag[]; onClick?: () => void }) {
  const color = useTagColor();
  return tags.map((name) => {
    const hex = color(name);
    const inner = (
      <>
        {hex && <TagDot hex={hex} />}
        <span>{name}</span>
      </>
    );
    return onClick ? (
      <button key={name} type="button" className="tag-chip" onClick={onClick}>
        {inner}
      </button>
    ) : (
      <span key={name} className="tag-chip">
        {inner}
      </span>
    );
  });
}

/** Chooses the tags of `tasks` (docs/design/tags.md#加标签), listed by group as the filter has them: one
 * all of them have is ticked, one only some have half; each tap counts at once, `onTag` putting the tag
 * on them all or taking it off, and saying whether it did. */
export function TagPicker({ tasks, onTag, onClose }: { tasks: Task[]; onTag(name: Tag, on: boolean): boolean; onClose(): void }) {
  const tags = useTags();
  const styles = usePrefs().tag_styles;
  const color = useTagColor();
  const [query, setQuery] = useState("");
  // As they were when it opened, those made in it first: a row doesn't move away from under the finger.
  const [groups] = useState(() => grouped(tags, styles ?? []).map(([g, list]): [TagGroup | null, Tag[]] => [g, list.map((u) => u.name)]));
  const [made, setMade] = useState<Tag[]>([]);
  const all = [...made, ...groups.flatMap(([, names]) => names)];
  const state = (name: Tag) => {
    const n = tasks.filter((t) => t.tags?.includes(name)).length;
    return n === 0 ? false : n === tasks.length ? true : "mixed";
  };
  const typed = query.trim().replace(/^#/, "").trim();
  const shown = all.filter((name) => name.toLowerCase().includes(typed.toLowerCase()));
  const named = checkTag(query);
  const fresh = typed !== "" && !all.includes(named.ok ? named.value : typed);
  const make = () => {
    if (!named.ok || !onTag(named.value, true)) return;
    setMade([named.value, ...made]);
    setQuery("");
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (fresh) make();
    else if (named.ok && state(named.value) !== true && onTag(named.value, true)) setQuery("");
  };
  const row = (name: Tag) => {
    const on = state(name);
    return (
      <button key={name} className="row" role="checkbox" aria-checked={on} onClick={() => onTag(name, on !== true)}>
        <div className="row-inner">
          <TagDot hex={color(name)} />
          <span className="folder-main">
            <span>#{name}</span>
          </span>
          <Box checked={on} />
        </div>
      </button>
    );
  };
  return (
    <Modal title={tr("标签")} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="search">
          <Icon of={Search} size={18} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("搜索或新建标签")} autoComplete="off" enterKeyHint="done" />
        </label>
      </form>
      {(fresh || shown.length > 0) && (
        <div className="group tag-rows">
          {fresh && (
            <button className="row add-row" disabled={!named.ok} onClick={make}>
              <div className="row-inner">
                <Icon of={Plus} />
                <span className="folder-main">
                  <span>{tr("新建“{{typed}}”", { typed })}</span>
                  {!named.ok && <span className="folder-sub">{named.error}</span>}
                </span>
              </div>
            </button>
          )}
          {typed ? (
            shown.map(row)
          ) : (
            <>
              {made.map(row)}
              {groups.map(
                ([group, names]) =>
                  names.length > 0 && (
                    <Fragment key={group ?? ""}>
                      {groups.length > 1 && (
                        <div className="row tag-group-row">
                          <div className="row-inner">{group ?? tr("未分组")}</div>
                        </div>
                      )}
                      {names.map(row)}
                    </Fragment>
                  ),
              )}
            </>
          )}
        </div>
      )}
      {!typed && !all.length && <p className="empty">{tr("暂无标签，可在上方输入名称新建。")}</p>}
    </Modal>
  );
}
