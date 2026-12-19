// Writing lists in a description's Markdown (docs/ui.md#其他): the buttons below the box, Enter going
// on with the list a line is in, items moved in and out a level, and an undo of the box's own.

import { ListIndentDecrease, ListIndentIncrease, ListOrdered, type LucideIcon, SquareCheck } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Tip } from "./feedback";
import { BulletList, Icon, Undo2 } from "./icons";
import { tr } from "../i18n";

export type ListKind = "check" | "bullet" | "number";

/** What to put in place of `from`–`to`, and what to select after. */
export type Edit = { from: number; to: number; text: string; select: [number, number] };

/** A line's indent, its list marker with what follows it ("" in a line of no list), and the rest. As
 * GFM reads them: a checkbox after any marker, the space after either left out at the end of the line. */
const ITEM = /^([ \t]*)((?:[-*+]|\d{1,9}[.)])(?:[ \t]+(?:\[[ xX]\](?:[ \t]+|$))?|$)|)(.*)$/s;
/** A numbered item's number and the mark after it, at the start of its marker. */
const NUMBER = /^(\d{1,9})([.)])/;

const kindOf = (marker: string): ListKind | null => (!marker ? null : marker.includes("[") ? "check" : /\d/.test(marker) ? "number" : "bullet");

/** Where the line `at` is on starts, in a textarea's text, whose line breaks are all `\n`. */
const lineStart = (text: string, at: number) => (at === 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1);
const lineOf = (text: string, at: number) => text.slice(0, at).split("\n").length - 1;

/** The first and the last line `from`–`to` touch: whole lines selected end after the last one's line
 * break, not on the next line. */
const touched = (text: string, from: number, to: number) => [lineOf(text, from), lineOf(text, to > from && text[to - 1] === "\n" ? to - 1 : to)];

/** Whether each of `lines` is in a fenced code block: one opened above and not closed by a fence of the
 * same kind, at least as long, with only spaces after it. As CommonMark has them: no backtick after a
 * backtick fence, which is code in a line. */
function inCode(lines: string[]): boolean[] {
  let open = "";
  return lines.map((line) => {
    const was = open !== "";
    const fence = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})(.*)$/.exec(line);
    if (fence && !open) open = fence[1];
    else if (fence && fence[1][0] === open[0] && fence[1].length >= open.length && /^[ \t]*$/.test(fence[2])) open = "";
    return was;
  });
}

/** How many columns `space` takes from column `from`, a tab up to the next of every 4, as CommonMark
 * counts them. */
function columns(space: string, from = 0) {
  let n = from;
  for (const c of space) n = c === "\t" ? n + 4 - (n % 4) : n + 1;
  return n - from;
}

/** A line's indent in columns, and, for an item, the column its words start at: after its marker and
 * the spaces after that, or 1 space after the marker when there are none or more than 4. */
type Line = { indent: number; words: number | null };

function read(line: string, code: boolean): Line {
  const [, lead, marker] = ITEM.exec(line)!;
  const indent = columns(lead);
  if (code || !marker) return { indent, words: null };
  const [, bullet, gap] = /^([-*+]|\d{1,9}[.)])([ \t]*)/.exec(marker)!;
  const space = columns(gap, indent + bullet.length);
  return { indent, words: indent + bullet.length + (space === 0 || space > 4 ? 1 : space) };
}

/** A line starting a block that the paragraph before it doesn't go on into: a quote, heading, fence or
 * rule. */
const BLOCK = /^ {0,3}(>|#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|([-*_])(?:[ \t]*\2){2,}[ \t]*$)/;

/** Whether `s`, a line or an item's words, leaves a paragraph that the next line can go on with: text,
 * or a quote of it; not a heading, fence or rule. */
function paragraph(s: string) {
  const block = BLOCK.exec(s);
  return !!s.trim() && (!block || block[1] === ">");
}

/** Which list an item's marker puts it in, of the items in a row at a level: its bullet, or the mark
 * after its number. */
function listOf(line: string) {
  const marker = ITEM.exec(line)![2];
  return NUMBER.exec(marker)?.[2] ?? marker[0];
}

/** A text's lines, how each reads, and the item each is in, -1 for none, rewritten in place. */
type Lines = { lines: string[]; code: boolean[]; at: Line[]; owner: number[] };

function readLines(text: string): Lines {
  const lines = text.split("\n");
  const code = inCode(lines);
  const d: Lines = { lines, code, at: lines.map((l, i) => read(l, code[i])), owner: [] };
  relate(d);
  return d;
}

/** Finds the item each line is in, for an item the one it is under: the last one open whose words it
 * starts at or past. A line going on with the paragraph before it, however far out, stays in that. */
function relate(d: Lines) {
  const open: { i: number; words: number }[] = [];
  let afterParagraph = false;
  d.owner = d.lines.map((line, i) => {
    const { indent, words } = d.at[i];
    const lazy = afterParagraph && words === null && !!line.trim() && !d.code[i] && !BLOCK.test(line);
    if (line.trim() && !lazy) while (open.length && indent < open[open.length - 1].words) open.pop();
    const owner = open.length ? open[open.length - 1].i : -1;
    if (words !== null) open.push({ i, words });
    // A checkbox starts a paragraph, whatever follows it.
    const [, , marker, rest] = ITEM.exec(line)!;
    afterParagraph = !d.code[i] && (words === null ? paragraph(line) : marker.includes("[") || paragraph(rest));
    return owner;
  });
}

function put(d: Lines, i: number, line: string) {
  d.lines[i] = line;
  d.at[i] = read(line, d.code[i]);
}

/** The item before the item at `i` in its list, past what is in that one; null where the list starts
 * with it. */
function sibling({ lines, at, owner }: Lines, i: number): number | null {
  for (let j = i - 1; j >= 0; j--) {
    if (!lines[j].trim() || (owner[j] !== owner[i] && j !== owner[i])) continue;
    return owner[j] === owner[i] && at[j].words !== null ? j : null;
  }
  return null;
}

/** Whether line `j` is in the item at `i`, however far down. */
function inside({ owner }: Lines, j: number, i: number) {
  for (let k = owner[j]; k !== -1; k = owner[k]) if (k === i) return true;
  return false;
}

/** The lines in the item at `i` after it, blank ones among them. */
function under(d: Lines, i: number): number[] {
  const out: number[] = [];
  for (let j = i + 1; j < d.lines.length && (!d.lines[j].trim() || inside(d, j, i)); j++) out.push(j);
  return out;
}

/** Moves line `i` in `by` columns, or out, no further than the margin. */
function shift(d: Lines, i: number, by: number) {
  const line = d.lines[i];
  if (line.trim()) put(d, i, " ".repeat(Math.max(0, d.at[i].indent + by)) + line.replace(/^[ \t]*/, ""));
}

/** Gives line `i` the list marker `marker`, "" for none. What is in an item moves as far as its words do,
 * to stay in it, or to where they start once it is an item no more. */
function mark(d: Lines, i: number, marker: string) {
  const [, lead, , rest] = ITEM.exec(d.lines[i])!;
  const { words } = d.at[i];
  put(d, i, lead + marker + rest);
  const now = d.at[i].words ?? d.at[i].indent;
  if (words !== null && now !== words) for (const j of under(d, i)) shift(d, j, now - words);
}

/** The item after the one at `i` and what is in it, where that is the next in the same list. */
function following(d: Lines, i: number): number[] {
  const j = i + under(d, i).length + 1;
  return j < d.lines.length && d.at[j].words !== null && d.owner[j] === d.owner[i] && listOf(d.lines[j]) === listOf(d.lines[i]) ? [j] : [];
}

/** Numbers the numbered items at `starts`, and those after them in their lists, on from the item before
 * each at its level, or from 1; other lists keep their numbers. */
function renumber(d: Lines, starts: number[]) {
  const done = new Set<number>();
  for (let i = Math.min(...starts); i < d.lines.length; i++) {
    const marker = ITEM.exec(d.lines[i])![2];
    const number = d.at[i].words !== null && NUMBER.exec(marker);
    if (!number) continue;
    const before = sibling(d, i);
    const goesOn = before !== null && done.has(before) && listOf(d.lines[before]) === listOf(d.lines[i]);
    if (!starts.includes(i) && !goesOn) continue;
    const previous = before === null ? null : NUMBER.exec(ITEM.exec(d.lines[before])![2]);
    mark(d, i, (previous?.[2] === number[2] ? Number(previous[1]) + 1 : 1) + marker.slice(number[1].length));
    done.add(i);
  }
}

/** The edit making `text` the lines of `d`, the same before line `first`, then selecting `select`. */
function rewrite(text: string, d: Lines, first: number, select: [number, number]): Edit {
  const lines = text.split("\n");
  let end = lines.length - 1;
  while (end > first && lines[end] === d.lines[end]) end--;
  const from = lines.slice(0, first).reduce((n, l) => n + l.length + 1, 0);
  return { from, to: from + lines.slice(first, end + 1).join("\n").length, text: d.lines.slice(first, end + 1).join("\n"), select };
}

/** Where `offset` in `text` is in the lines of `d`, each changed only at its start: as far into the rest. */
function place(text: string, d: Lines, offset: number): number {
  const start = lineStart(text, offset);
  const i = lineOf(text, offset);
  const [was, now] = [text.slice(start).split("\n", 1)[0], d.lines[i]];
  let same = 0;
  while (same < Math.min(was.length, now.length) && was.at(-1 - same) === now.at(-1 - same)) same++;
  const into = offset - start;
  const [head, newHead] = [was.length - same, now.length - same];
  return d.lines.slice(0, i).reduce((n, l) => n + l.length + 1, 0) + (into < head ? Math.min(into, newHead) : into + newHead - head);
}

/** Moves the items `from`–`to` touch in or out a level, each with what is under it, all by as much as
 * the first of them moves: in, under the item before it at its level, where that one's words start; out,
 * to where the item it is under starts, or the margin. The numbered lists they join and leave number on
 * from the item before at its level, or from 1. Null where none is an item, or the first can't move: in,
 * with no item before it at its level; out, at the margin already. */
export function indentList(text: string, from: number, to: number, by: 1 | -1): Edit | null {
  const d = readLines(text);
  const [first, last] = touched(text, from, to);
  const items: number[] = [];
  for (let i = first; i <= last; i++) if (d.at[i].words !== null) items.push(i);
  if (!items.length) return null;
  const { indent } = d.at[items[0]];
  let target: number | null = null;
  if (by > 0) {
    const before = sibling(d, items[0]);
    if (before !== null) target = d.at[before].words;
  } else if (indent > 0) {
    const parent = d.owner[items[0]];
    target = parent === -1 ? 0 : d.at[parent].indent;
  }
  if (target === null) return null;
  // Each item with what is in it, items selected in it among that. The numbers go on from those items,
  // and from the next in each one's list.
  const moved = new Set<number>();
  const starts: number[] = [];
  for (const i of items) {
    if (moved.has(i)) continue;
    for (const j of [i, ...under(d, i)]) moved.add(j);
    starts.push(i, ...following(d, i));
  }
  for (const j of moved) shift(d, j, target - indent);
  relate(d);
  renumber(d, starts);
  return rewrite(text, d, items[0], [place(text, d, from), place(text, d, to)]);
}

/** Makes the lines `from`–`to` touch items of a `kind` list, or plain lines where they are all that
 * already, what is under them still under them. Items of it stay as they are, ticked or not; a few lines
 * at once leave the blank ones be. Numbers go on as `indentList` has them. */
export function toggleList(text: string, from: number, to: number, kind: ListKind): Edit {
  const d = readLines(text);
  const [first, last] = touched(text, from, to);
  const items: number[] = [];
  for (let i = first; i <= last; i++) if (first === last || d.lines[i].trim()) items.push(i);
  const was = items.map((i) => ITEM.exec(d.lines[i])![2]);
  const off = was.every((m) => kindOf(m) === kind);
  const starts: number[] = [];
  items.forEach((i, k) => {
    const marker = off ? "" : kindOf(was[k]) === kind ? was[k] : kind === "number" ? "1. " : kind === "check" ? "- [ ] " : "- ";
    // One that is so already joins and leaves no list.
    if (marker === was[k]) return;
    starts.push(i, ...following(d, i));
    mark(d, i, marker);
    relate(d);
  });
  renumber(d, starts);
  const start = lineStart(text, from);
  if (from !== to || last > first) return rewrite(text, d, first, [start, start + d.lines.slice(first, last + 1).join("\n").length]);
  // The caret stays where it was in the words, after the marker if it was in that.
  const [, lead, marker, rest] = ITEM.exec(text.slice(start).split("\n", 1)[0])!;
  const caret = start + d.lines[first].length - rest.length + Math.max(0, from - start - lead.length - marker.length);
  return rewrite(text, d, first, [caret, caret]);
}

/** What a line break at `at` does at the end of a list item: starts the next, or, where the item has
 * nothing in it, takes it out a level, or ends the list at the margin. Null elsewhere, where it is only a
 * line break, as in a fenced code block. */
export function continueList(text: string, at: number): Edit | null {
  const start = lineStart(text, at);
  const end = text.indexOf("\n", at) < 0 ? text.length : text.indexOf("\n", at);
  const [, indent, marker, rest] = ITEM.exec(text.slice(start, at))!;
  if (!marker || text.slice(at, end).trim() || inCode(text.slice(0, end).split("\n")).at(-1)) return null;
  // An empty one in another goes out a level first.
  if (!rest.trim()) return indent ? indentList(text, at, at, -1) : { from: start, to: at, text: "", select: [start, start] };
  const next = `\n${indent}${marker.replace(/\[[xX]\]/, "[ ]").replace(/\d+/, (d) => String(Number(d) + 1))}`;
  return { from: at, to: at, text: next, select: [at + next.length, at + next.length] };
}

/** Makes `e` in `area` through the browser, for React to hear it as it does typing. */
function apply(area: HTMLTextAreaElement, e: Edit) {
  area.focus();
  area.setSelectionRange(e.from, e.to);
  if (e.text) document.execCommand("insertText", false, e.text);
  else if (e.from < e.to) document.execCommand("delete");
  area.setSelectionRange(...e.select);
}

type Snapshot = { text: string; select: [number, number] };

/** Typing, which goes into one step of undo while it keeps on in one place without a pause. */
const TYPING = /^(insertText|deleteContentBackward|deleteContentForward)$/;
const PAUSE = 1000;

/** The buttons below the box, which leave the focus, and the keyboard, where they are; Enter going on
 * with a list; and undo and redo of the box's own, by the button and the keys: the document's would take
 * back what was typed in other boxes too, as the title. 完成, with `onDone`, ends the writing. */
export function ListButtons({ area, onDone }: { area: RefObject<HTMLTextAreaElement | null>; onDone?: () => void }) {
  const [undoable, setUndoable] = useState(false);
  const act = useRef<{ edit(e: Edit): void; undo(): void; sync(): void }>(null);
  useEffect(() => {
    const a = area.current!;
    const past: Snapshot[] = [];
    const future: Snapshot[] = [];
    const now = (): Snapshot => ({ text: a.value, select: [a.selectionStart, a.selectionEnd] });
    // The text as its last change here left it: one changed from elsewhere since, as an attachment's
    // reference put in, is a step too.
    let seen = now();
    // When typing last went into the step on top, and whether it put in or took out; -Infinity when
    // the next starts a step.
    let typed = -Infinity;
    let kind = "";
    // What it was before an input method began composing, while it does.
    let composed: Snapshot | null = null;
    // While it changes the text itself, which is no step of the user's.
    let quiet = false;
    const step = (s: Snapshot) => {
      past.push(s);
      future.length = 0;
      setUndoable(true);
    };
    // Ends what an input method composes, a step once it has put something in: as it finishes, or
    // before a button or undo changes the text under it.
    const settle = () => {
      if (composed && a.value !== composed.text && past.at(-1)?.text !== composed.text) step(composed);
      composed = null;
    };
    const sync = () => {
      if (a.value === seen.text) return;
      step(seen);
      seen = now();
      typed = -Infinity;
    };
    const record = () => {
      sync();
      if (past.at(-1)?.text !== a.value) step(now());
    };
    const edit = (e: Edit) => {
      settle();
      sync();
      if (a.value.slice(e.from, e.to) === e.text) return a.setSelectionRange(...e.select);
      record();
      quiet = true;
      apply(a, e);
      quiet = false;
      seen = now();
      typed = -Infinity;
    };
    const restore = (from: Snapshot[], to: Snapshot[]) => {
      settle();
      sync();
      const s = from.pop();
      if (!s) return;
      to.push(now());
      quiet = true;
      apply(a, { from: 0, to: a.value.length, text: s.text, select: s.select });
      quiet = false;
      seen = now();
      typed = -Infinity;
      setUndoable(past.length > 0);
    };
    const before = (e: InputEvent) => {
      if (quiet) return;
      // By the line break Enter would make, which Enter only confirming what an input method was
      // composing doesn't.
      if ((e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") && a.selectionStart === a.selectionEnd) {
        const next = continueList(a.value, a.selectionStart);
        if (next) {
          e.preventDefault();
          return edit(next);
        }
      }
      // What an input method composes is one step, from where it started.
      if (e.isComposing || e.inputType === "insertCompositionText") return;
      const typing = TYPING.test(e.inputType);
      const was = kind;
      kind = e.inputType.slice(0, 6);
      const moved = a.selectionStart !== seen.select[0] || a.selectionEnd !== seen.select[1];
      if (!typing || moved || e.timeStamp - typed > PAUSE || kind !== was) record();
      else sync();
      typed = typing ? e.timeStamp : -Infinity;
    };
    const composing = () => {
      sync();
      composed = now();
    };
    const composedDone = () => {
      settle();
      typed = -Infinity;
    };
    const changed = () => {
      seen = now();
    };
    const keys = (e: KeyboardEvent) => {
      // Tab moves items in a level, and with Shift out; elsewhere, and where they can't move, it moves
      // the focus, as it does: it never keeps it in the box.
      if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing) {
        const next = indentList(a.value, a.selectionStart, a.selectionEnd, e.shiftKey ? -1 : 1);
        if (!next) return;
        e.preventDefault();
        return edit(next);
      }
      const key = e.key.toLowerCase();
      const undo = (e.metaKey || e.ctrlKey) && !e.altKey && key === "z";
      if (!undo && !(e.ctrlKey && !e.metaKey && key === "y")) return;
      e.preventDefault();
      if (undo && !e.shiftKey) restore(past, future);
      else restore(future, past);
    };
    // The browser's own undo, from its menu, goes to whichever box was edited last: while this one has
    // the focus, it is this one's.
    const history = (e: InputEvent) => {
      if ((e.inputType !== "historyUndo" && e.inputType !== "historyRedo") || document.activeElement !== a) return;
      e.preventDefault();
      if (e.inputType === "historyUndo") restore(past, future);
      else restore(future, past);
    };
    act.current = { edit, undo: () => restore(past, future), sync };
    a.addEventListener("beforeinput", before);
    a.addEventListener("compositionstart", composing);
    a.addEventListener("compositionend", composedDone);
    a.addEventListener("input", changed);
    a.addEventListener("keydown", keys);
    document.addEventListener("beforeinput", history, true);
    return () => {
      a.removeEventListener("beforeinput", before);
      a.removeEventListener("compositionstart", composing);
      a.removeEventListener("compositionend", composedDone);
      a.removeEventListener("input", changed);
      a.removeEventListener("keydown", keys);
      document.removeEventListener("beforeinput", history, true);
    };
  }, [area]);
  // After whatever changed the text from elsewhere.
  useEffect(() => act.current!.sync());
  const list = (kind: ListKind) => {
    const a = area.current!;
    act.current!.edit(toggleList(a.value, a.selectionStart, a.selectionEnd, kind));
  };
  const indent = (by: 1 | -1) => {
    const a = area.current!;
    const next = indentList(a.value, a.selectionStart, a.selectionEnd, by);
    if (next) act.current!.edit(next);
  };
  const button = (label: string, icon: LucideIcon, onClick: () => void, disabled = false) => (
    <Tip label={label}>
      <button type="button" className="icon-btn" disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
        <Icon of={icon} />
      </button>
    </Tip>
  );
  return (
    <div className="md-tools">
      {button(tr("清单"), SquareCheck, () => list("check"))}
      {button(tr("列表"), BulletList, () => list("bullet"))}
      {button(tr("编号"), ListOrdered, () => list("number"))}
      {button(tr("减少缩进"), ListIndentDecrease, () => indent(-1))}
      {button(tr("增加缩进"), ListIndentIncrease, () => indent(1))}
      <span className="md-end">
        {button(tr("撤销"), Undo2, () => act.current!.undo(), !undoable)}
        {onDone && (
          <button type="button" className="text-btn" onMouseDown={(e) => e.preventDefault()} onClick={onDone}>
            {tr("完成")}
          </button>
        )}
      </span>
    </div>
  );
}
