import { expect, test } from "vitest";
import { type Edit, type ListKind, continueList, indentList, toggleList } from "./md-lists";

/** `text` with the caret, or the two ends of what is selected, at each `|`. */
const parse = (marked: string): [string, number, number] => {
  const [a, b = a] = [...marked.matchAll(/\|/g)].map((m, i) => m.index - i);
  return [marked.replaceAll("|", ""), a, b];
};
const show = (text: string, e: Edit) => {
  const out = text.slice(0, e.from) + e.text + text.slice(e.to);
  const [a, b] = e.select;
  return a === b ? out.slice(0, a) + "|" + out.slice(a) : out.slice(0, a) + "|" + out.slice(a, b) + "|" + out.slice(b);
};
const toggled = (marked: string, kind: ListKind) => {
  const [text, from, to] = parse(marked);
  return show(text, toggleList(text, from, to, kind));
};
const entered = (marked: string) => {
  const [text, at] = parse(marked);
  const e = continueList(text, at);
  return e && show(text, e);
};
const moved = (marked: string, by: 1 | -1) => {
  const [text, from, to] = parse(marked);
  const e = indentList(text, from, to, by);
  return e && show(text, e);
};

test("a list button makes the caret's line an item, keeping the caret in its words, and takes it back", () => {
  expect(toggled("|", "check")).toBe("- [ ] |");
  expect(toggled("买|菜", "check")).toBe("- [ ] 买|菜");
  expect(toggled("- [ ] 买|菜", "check")).toBe("买|菜");
  // Another kind is changed to this one; done or not goes with the checkbox.
  expect(toggled("- [x] 买|菜", "bullet")).toBe("- 买|菜");
  expect(toggled("- 买菜|", "number")).toBe("1. 买菜|");
  expect(toggled("  * 鸡蛋|", "check")).toBe("  - [ ] 鸡蛋|");
  // In the marker, the caret goes after it.
  expect(toggled("-| 买菜", "check")).toBe("- [ ] |买菜");
  // Only that line, the first one too when it is blank, and one holding a line separator.
  expect(toggled("早饭\n午|饭\n晚饭", "bullet")).toBe("早饭\n- 午|饭\n晚饭");
  expect(toggled("|\n买菜", "check")).toBe("- [ ] |\n买菜");
  expect(toggled("早\u2028饭|", "bullet")).toBe("- 早\u2028饭|");
  // Checklist items as GFM reads them.
  expect(toggled("-  [x] 买|菜", "check")).toBe("买|菜");
  expect(toggled("1. [x] 买菜|", "number")).toBe("1. 买菜|");
});

test("on lines selected, a list button makes items of them all, numbered, and leaves blank lines be", () => {
  expect(toggled("|一\n二\n\n三|", "number")).toBe("|1. 一\n2. 二\n\n3. 三|");
  expect(toggled("|1. 一\n2. 二|", "number")).toBe("|一\n二|");
  // Some items of it already: all of them are, those ticked still so.
  expect(toggled("一\n二|\n- [x] 三|", "check")).toBe("一\n|- [ ] 二\n- [x] 三|");
  // Whole lines, up to the next one's start, are just those.
  expect(toggled("|一\n二\n|三", "bullet")).toBe("|- 一\n- 二|\n三");
});

test("a list button keeps what is under an item under it, and numbers each level on its own", () => {
  expect(toggled("|- a\n  - b\n- c|", "number")).toBe("|1. a\n   1. b\n2. c|");
  expect(toggled("- a|\n  - b\n    - c", "number")).toBe("1. a|\n   - b\n     - c");
  expect(toggled("1. a|\n   - b", "bullet")).toBe("- a|\n  - b");
  // Its marker taken away, what was in it goes to where its words start.
  expect(toggled("10. a|\n\n    - b", "number")).toBe("a|\n\n- b");
  // The numbered list after it is another one now.
  expect(toggled("1. a\n2. b|\n3. c", "bullet")).toBe("1. a\n- b|\n1. c");
});

test("Enter at the end of an item starts the next, and on an empty one ends the list", () => {
  expect(entered("- [x] 买菜|")).toBe("- [x] 买菜\n- [ ] |");
  expect(entered("9. 买菜|")).toBe("9. 买菜\n10. |");
  expect(entered("早饭\n  * 鸡蛋|\n晚饭")).toBe("早饭\n  * 鸡蛋\n  * |\n晚饭");
  expect(entered("- 买菜\n- [ ] |")).toBe("- 买菜\n|");
  // In another item, it goes out a level first.
  expect(entered("- 买菜\n  - [ ] |")).toBe("- 买菜\n- [ ] |");
  expect(entered("- [ ]|")).toBe("|");
  expect(entered("买菜\n-|")).toBe("买菜\n|");
  expect(entered("1.|")).toBe("|");
  expect(entered("1. [x] 买菜|")).toBe("1. [x] 买菜\n2. [ ] |");
  // Elsewhere, only a line break.
  expect(entered("买菜|")).toBeNull();
  expect(entered("- 买|菜")).toBeNull();
  // In a fenced code block, only a line break; after one, the list goes on.
  expect(entered("```yaml\n- 参数|")).toBeNull();
  expect(entered("```\na\n```\n- 买菜|")).toBe("```\na\n```\n- 买菜\n- |");
  // Closed only by a fence of its kind, at least as long.
  expect(entered("````\n```\n- 参数|")).toBeNull();
  expect(entered("```\n~~~\n- 参数|")).toBeNull();
  expect(entered("~~~~\n~~~~~\n- 买菜|")).toBe("~~~~\n~~~~~\n- 买菜\n- |");
  // Code in a line is no fence; a closing one has only spaces after it.
  expect(entered("```npm install```\n\n- 改配置|")).toBe("```npm install```\n\n- 改配置\n- |");
  expect(entered("```\n```\u00a0\n- 参数|")).toBeNull();
});

test("moving an item in puts it under the item before it at its level, where that one's words start", () => {
  expect(moved("- 买菜\n- 番|茄", 1)).toBe("- 买菜\n  - 番|茄");
  expect(moved("- [ ] 买菜\n- [x] 番|茄", 1)).toBe("- [ ] 买菜\n  - [x] 番|茄");
  // Past the number of the one before, however long.
  expect(moved("1. 买菜\n2. 番|茄", 1)).toBe("1. 买菜\n   1. 番|茄");
  expect(moved("10. 买菜\n11. 番|茄", 1)).toBe("10. 买菜\n    1. 番|茄");
  // What is under it goes along; the one before is the last at its level, past what is under that.
  expect(moved("- a\n- |b\n  - b1\n- c", 1)).toBe("- a\n  - |b\n    - b1\n- c");
  expect(moved("- a\n  - a1\n- b|", 1)).toBe("- a\n  - a1\n  - b|");
  // Nothing for the first of a list, a line of no list, or one in code.
  expect(moved("- a|\n- b", 1)).toBeNull();
  expect(moved("- a\n  - a1|", 1)).toBeNull();
  expect(moved("前言\n- a|", 1)).toBeNull();
  expect(moved("- a\n买|菜", 1)).toBeNull();
  expect(moved("```\n- a\n- b|", 1)).toBeNull();
  // Lines selected go together, as far as the first of them, with what is in them, a line going on with
  // one's words too; lines of no list stay as they are.
  expect(moved("- a\n- |b\n备注\n- c|", 1)).toBe("- a\n  - |b\n  备注\n  - c|");
  expect(moved("- a\n- |b\n\n备注\n\n- c|", 1)).toBe("- a\n  - |b\n\n备注\n\n  - c|");
});

test("moving an item out puts it where the item it is under starts, and what was after it under it", () => {
  expect(moved("- a\n  - a|1", -1)).toBe("- a\n- a|1");
  expect(moved("- a\n  - a1|\n    - x\n  - a2", -1)).toBe("- a\n- a1|\n  - x\n  - a2");
  expect(moved("1. a\n   1. b|", -1)).toBe("1. a\n2. b|");
  // At the margin, nothing; spaces before one in no other are taken away; a tab is 4 columns.
  expect(moved("- a|", -1)).toBeNull();
  expect(moved("  - a|", -1)).toBe("- a|");
  expect(moved("- a\n\t- b|", -1)).toBe("- a\n- b|");
  // The caret in the spaces before the words stays within them.
  expect(moved("- a\n | - b", -1)).toBe("- a\n|- b");
});

test("the numbered lists items join and leave number on from the item before at its level, or from 1", () => {
  expect(moved("1. 买菜\n2. 番|茄\n3. 鸡蛋", 1)).toBe("1. 买菜\n   1. 番|茄\n2. 鸡蛋");
  expect(moved("1. a\n   1. a1\n2. b|\n\n3. c", 1)).toBe("1. a\n   1. a1\n   2. b|\n\n2. c");
  expect(moved("1. a\n   1. a|1\n   2. a2\n2. b", -1)).toBe("1. a\n2. a|1\n   1. a2\n3. b");
  expect(entered("1. a\n   1. a1\n   2. |")).toBe("1. a\n   1. a1\n2. |");
  // Other lists keep theirs, as one after a line of no list, or of another kind.
  expect(moved("- a\n- b|\n\n5. other", 1)).toBe("- a\n  - b|\n\n5. other");
  expect(toggled("- a|\n\n5. other", "check")).toBe("- [ ] a|\n\n5. other");
  expect(moved("1. a\n2. b|\n3. c\n\n5) other\n6) another", 1)).toBe("1. a\n   1. b|\n2. c\n\n5) other\n6) another");
  expect(moved("1. a\n2. b|\n\n说明\n\n5. e", 1)).toBe("1. a\n   1. b|\n\n说明\n\n5. e");
  // A number one digit shorter, what is under it stays as far from its words.
  expect(moved("1. a\n2. |b\n3. c\n4. d\n5. e\n6. f\n7. g\n8. h\n9. i\n10. j\n    - k", 1)).toBe(
    "1. a\n   1. |b\n2. c\n3. d\n4. e\n5. f\n6. g\n7. h\n8. i\n9. j\n   - k",
  );
});

test("what is in an item goes along with it, as the preview reads it", () => {
  // A line going on with its words, however far out, and the item under that.
  expect(moved("- a\n- b|\n续行\n  - b1\n- c", 1)).toBe("- a\n  - b|\n  续行\n    - b1\n- c");
  expect(moved("- a\n续行\n- b|", 1)).toBe("- a\n续行\n  - b|");
  // A tab after a marker goes on to the next of every 4 columns.
  expect(moved("1.\tparent\n    - first\n2. move|", 1)).toBe("1.\tparent\n    - first\n    1. move|");
  // A number a digit longer takes what is in its item along, moved or not.
  expect(moved("9. a\n   1. b|\n      - b1\n10. c", -1)).toBe("9. a\n10. b|\n    - b1\n11. c");
  expect(moved("8. a\n   1. b|\n9. c\n   - c1", -1)).toBe("8. a\n9. b|\n10. c\n    - c1");
  // A quote's paragraph goes on the same way; after a heading, nothing does.
  expect(moved("- a\n- b|\n  > quote\ncontinuation\n  - b1\n- c", 1)).toBe("- a\n  - b|\n    > quote\n  continuation\n    - b1\n- c");
  expect(moved("- a\n- # heading|\noutside\n- c", 1)).toBe("- a\n  - # heading|\noutside\n- c");
  expect(moved("- a\n- [ ] # heading|\ncontinuation\n  - b1\n- c", 1)).toBe("- a\n  - [ ] # heading|\n  continuation\n    - b1\n- c");
  // Items selected with the one they are in keep their numbers: their list stays where it was.
  expect(moved("- a\n|- b\n\n  5. child\n  6. child2|\n- c", 1)).toBe("- a\n  |- b\n\n    5. child\n    6. child2|\n- c");
});
